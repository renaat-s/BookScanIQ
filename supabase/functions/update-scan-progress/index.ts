import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { getScanAllowance } from "../_shared/scan-allowance.ts";
import { corsHeadersFor } from "../_shared/cors.ts";

interface InvoiceData {
  'Invoice Vendor'?: string;
  'Invoice Total'?: string;
  'Invoice Date'?: string;
  'Invoice Number'?: string;
  'Invoice Category'?: string;
  'Invoice Type'?: string;
  year?: string;
  monthFolder?: string;
  webViewLink?: string;
  fileId?: string;
}

interface ProgressUpdate {
  /** Omitted for manual uploads, which send userId instead (workflow caller only). */
  jobId?: string;
  userId?: string;
  /** The document_uploads row to finish, for a file sent from the upload page. */
  uploadId?: string;
  /** The uploaded document was already in the user's sheet. */
  alreadyFiled?: boolean;
  status?: 'pending' | 'running' | 'completed' | 'failed';
  totalEmails?: number;
  processedEmails?: number;
  invoicesFound?: number;
  /** How many of invoicesFound were set aside as Uncategorized. */
  uncategorizedFound?: number;
  errorMessage?: string;
  invoices?: InvoiceData[];
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeadersFor(req) });
  }

  try {
    // Auth contract (enforced before any work): n8n sends x-workflow-secret;
    // the dashboard's ScanProgressCard sends the user's JWT. Anything else
    // gets 401 — the endpoint uses the service role, so it must never be open.
    const workflowSecret = Deno.env.get('N8N_WEBHOOK_SECRET');
    const providedSecret = req.headers.get('x-workflow-secret');
    const authHeader = req.headers.get('Authorization');
    const isWorkflowCaller = Boolean(
      workflowSecret && providedSecret && providedSecret === workflowSecret,
    );

    let callerUserId: string | null = null;
    if (!isWorkflowCaller && authHeader) {
      const userClient = createClient(
        Deno.env.get('SUPABASE_URL') ?? '',
        Deno.env.get('SUPABASE_ANON_KEY') ?? '',
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: userData, error: userError } = await userClient.auth.getUser();
      if (!userError && userData.user) callerUserId = userData.user.id;
    }

    if (!isWorkflowCaller && !callerUserId) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        { status: 401, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } },
      );
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const body = (await req.json().catch(() => null)) as ProgressUpdate | null;
    if (!body) {
      return new Response(
        JSON.stringify({ error: 'Invalid JSON body' }),
        { status: 400, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } },
      );
    }
    const { jobId, status, totalEmails, processedEmails, invoicesFound, uncategorizedFound, errorMessage, invoices } = body;
    // A manual upload has no scan job: the workflow names the user directly.
    const uploadUserId = !jobId && isWorkflowCaller && invoices?.length ? body.userId ?? null : null;

    if (!jobId && !uploadUserId) {
      console.error('Missing required jobId field');
      return new Response(
        JSON.stringify({ error: 'jobId is required' }),
        { status: 400, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } }
      );
    }

    console.log('Updating scan job progress:', { jobId, status, totalEmails, processedEmails, invoicesFound, invoiceCount: invoices?.length ?? 0 });

    // Update scan job
    const updateData: Record<string, unknown> = {};
    if (status !== undefined) updateData.status = status;
    if (totalEmails !== undefined) updateData.total_emails = totalEmails;
    if (processedEmails !== undefined) updateData.processed_emails = processedEmails;
    if (invoicesFound !== undefined) updateData.invoices_found = invoicesFound;
    if (uncategorizedFound !== undefined) updateData.uncategorized_found = uncategorizedFound;
    if (errorMessage !== undefined) updateData.error_message = errorMessage;
    else if (status === 'completed') updateData.error_message = null;
    if (status === 'completed' || status === 'failed') {
      updateData.completed_at = new Date().toISOString();
    }

    // A JWT caller may only touch their own job; the workflow secret may touch any.
    // Authorization check happens BEFORE any database write.
    if (!isWorkflowCaller) {
      const { data: owner } = await supabaseClient.from('scan_jobs').select('user_id').eq('id', jobId).maybeSingle();
      if (owner?.user_id !== callerUserId) return new Response(
        JSON.stringify({ error: 'Not authorized for this job' }),
        { status: 403, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } },
      );
    }

    const { data: jobData, error: jobError } = uploadUserId
      ? { data: { user_id: uploadUserId, email: null }, error: null }
      : Object.keys(updateData).length > 0
      ? await supabaseClient.from('scan_jobs').update(updateData).eq('id', jobId).select().single()
      : await supabaseClient.from('scan_jobs').select().eq('id', jobId).single();

    if (jobError) {
      console.error('Failed to update scan job:', jobError);
      return new Response(
        JSON.stringify({ error: 'Failed to update scan job' }),
        { status: 500, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } }
      );
    }

    // Store invoice data if provided, deducting from the monthly allowance as
    // documents are processed. If the allowance runs out mid-scan we insert
    // only what fits, then report completed vs blocked back to n8n.
    let limitReached = false;
    let acceptedCount = 0;
    let blockedCount = 0;
    let allowanceSnapshot: Record<string, unknown> | null = null;

    if (invoices && invoices.length > 0 && jobData) {
      const allowance = await getScanAllowance(supabaseClient, jobData.user_id);
      allowanceSnapshot = {
        tier: allowance.tier,
        cap: allowance.cap,
        used: allowance.used,
        remaining: allowance.remaining,
      };

      // Scans send every document they find; keep only those not recorded yet, so a rescan costs no allowance.
      const known = new Set<string>();
      const keysOf = (file?: string | null, number?: string | null, vendor?: string | null, total?: string | null, type?: string | null) => {
        const n = String(number ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
        return [
          ...(file ? [`file:${file}`] : []),
          ...(n.length > 2 && /\d/.test(n) ? [`doc:${[n, vendor, total, type].join('|').toLowerCase()}`] : []),
        ];
      };
      for (let from = 0; ; from += 1000) {
        const { data: page, error: knownError } = await supabaseClient
          .from('invoices')
          .select('file_id, invoice_number, invoice_vendor, invoice_total, invoice_type')
          .eq('user_id', jobData.user_id)
          .order('id')
          .range(from, from + 999);
        if (knownError) throw knownError;
        for (const r of page ?? []) {
          keysOf(r.file_id, r.invoice_number, r.invoice_vendor, r.invoice_total, r.invoice_type).forEach((k) => known.add(k));
        }
        if ((page ?? []).length < 1000) break;
      }
      const fresh = invoices.filter((inv) => {
        const keys = keysOf(inv.fileId, inv['Invoice Number'], inv['Invoice Vendor'], inv['Invoice Total'], inv['Invoice Type']);
        const isNew = !keys.some((k) => known.has(k));
        keys.forEach((k) => known.add(k));
        return isNew;
      });

      const capacity = allowance.remaining === null ? fresh.length : allowance.remaining;
      const accepted = fresh.slice(0, Math.max(0, capacity));
      acceptedCount = accepted.length;
      blockedCount = fresh.length - acceptedCount;
      limitReached = allowance.remaining !== null && blockedCount > 0;

      const invoiceRows = accepted.map((inv) => ({
        user_id: jobData.user_id,
        scan_job_id: jobId ?? null,
        invoice_vendor: inv['Invoice Vendor'] ?? null,
        invoice_total: inv['Invoice Total'] ?? null,
        invoice_date: inv['Invoice Date'] ?? null,
        invoice_number: inv['Invoice Number'] ?? null,
        invoice_category: inv['Invoice Category'] ?? null,
        invoice_type: inv['Invoice Type'] ?? null,
        year: inv.year ?? null,
        month_folder: inv.monthFolder ?? null,
        web_view_link: inv.webViewLink ?? null,
        file_id: inv.fileId ?? null,
      }));

      if (invoiceRows.length > 0) {
        const { error: insertError } = await supabaseClient
          .from('invoices')
          .insert(invoiceRows);

        if (insertError) {
          // Never report a finished scan whose documents are missing from the app. The workflow retries on a 500.
          console.error('Failed to insert invoices:', insertError);
          if (jobId) await supabaseClient
            .from('scan_jobs')
            .update({
              status: 'failed',
              error_message: "Your documents were filed, but we couldn't add them to your dashboard. Run the scan again to add them.",
            })
            .eq('id', jobId);
          return new Response(
            JSON.stringify({ error: 'Failed to store documents' }),
            { status: 500, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } },
          );
        }
        console.log(`Successfully stored ${invoiceRows.length} invoices for job ${jobId}`);
      }

      if (limitReached) {
        const message =
          `You've reached your plan's limit of ${allowance.cap} documents a month. ` +
          `${blockedCount} new document${blockedCount === 1 ? ' was' : 's were'} filed in your Google Drive ` +
          `but not added to your dashboard. Your allowance resets at the start of next month.`;
        console.log(`Allowance limit hit on job ${jobId}: ${message}`);

        if (jobId) await supabaseClient
          .from('scan_jobs')
          .update({
            status: 'completed',
            error_message: message,
            completed_at: new Date().toISOString(),
          })
          .eq('id', jobId);

        await supabaseClient.from('audit_events').insert({
          user_id: jobData.user_id,
          scan_job_id: jobId ?? null,
          event_type: 'scan_limit_reached',
          message: 'Monthly allowance reached: some documents were not added to the dashboard',
          reasoning: message,
          metadata: { ...allowanceSnapshot, filed: acceptedCount, blocked: blockedCount },
        });
      }
    }


    // Tell the upload page what was read. The user's id is part of the match, so a wrong id can't touch another account.
    if (uploadUserId && typeof body.uploadId === 'string' && invoices?.length) {
      const doc = invoices[0];
      const amount = Number(String(doc['Invoice Total'] ?? '').replace(/[^0-9.]/g, '')) || 0;
      const vendor = doc['Invoice Vendor'] === 'Unknown Vendor' ? null : doc['Invoice Vendor'] ?? null;
      const unread = !vendor && amount === 0;
      const { error: uploadError } = await supabaseClient
        .from('document_uploads')
        .update({
          status: unread ? 'unread' : 'done',
          already_filed: !unread && body.alreadyFiled === true,
          vendor,
          total: amount ? doc['Invoice Total'] ?? null : null,
          invoice_date: doc['Invoice Date'] ?? null,
          category: doc['Invoice Category'] ?? null,
          web_view_link: doc.fileId ? doc.webViewLink ?? null : null,
          finished_at: new Date().toISOString(),
        })
        .eq('id', body.uploadId)
        .eq('user_id', uploadUserId);
      if (uploadError) console.error('Failed to finish upload:', uploadError);
    }

    // Tells the workflow whether to send these documents on to be checked. If this can't be read, it doesn't.
    let recordForAgent = false;
    if (isWorkflowCaller && invoices?.length && jobData) {
      const { data: agent, error: agentError } = await supabaseClient
        .from('agent_settings').select('mode').eq('user_id', jobData.user_id).maybeSingle();
      if (agentError) console.error('Failed to read agent settings:', agentError.message);
      recordForAgent = agent?.mode === 'shadow' || agent?.mode === 'on';
    }

    console.log('Scan job updated successfully:', jobData);

    return new Response(
      JSON.stringify({
        success: true,
        job: jobData,
        // Guardrail signals for n8n: stop sending documents when limitReached.
        limitReached,
        filed: acceptedCount,
        blocked: blockedCount,
        allowance: allowanceSnapshot,
        recordForAgent,
      }),
      { status: 200, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } }
    );


  } catch (error) {
    console.error('Error in update-scan-progress:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeadersFor(req), 'Content-Type': 'application/json' } }
    );
  }
});
