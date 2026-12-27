import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { corsHeadersFor } from "../_shared/cors.ts";
import { getScanAllowance } from "../_shared/scan-allowance.ts";
interface RequestBody {
  scanType?: string;
  backlogWeeks?: number;
  jobId?: string;
  scanFromDate?: string; // DD/MM/YYYY
}

Deno.serve(async (req) => {
  
  const corsHeaders = corsHeadersFor(req);
// Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("No authorization header provided");
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
    if (authError || !user) {
      console.error("Authentication failed:", authError?.message);
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log("Authenticated user:", user.id);

    // The app checks the plan before calling; this stops the check being skipped.
    const allowance = await getScanAllowance(
      createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""),
      user.id,
    );
    if (allowance.atCap) {
      return new Response(
        JSON.stringify({ error: allowance.cap ? "Monthly scan limit reached" : "Subscription required" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = await req.json().catch(() => ({})) as RequestBody;
    // Always the signed-in account: the browser never says whose inbox to read.
    const email = user.email ?? '';
    const scanType = body.scanType === 'backfill' ? 'backfill' : 'forward';
    const backlogWeeks = [4, 8, 12].find((w) => w === Number(body.backlogWeeks));
    const scanFromDate = /^\d{2}\/\d{2}\/\d{4}$/.test(String(body.scanFromDate)) ? body.scanFromDate : undefined;
    const jobId = body.jobId;

    // Read as the signed-in user, so only their own scans are found.
    if (jobId) {
      const { data: job } = await supabaseClient.from('scan_jobs').select('id').eq('id', jobId).eq('user_id', user.id).maybeSingle();
      if (!job) {
        return new Response(
          JSON.stringify({ error: 'Scan not found' }),
          { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const requestId = crypto.randomUUID();

    console.log('Connecting email to n8n webhook:', {
      requestId,
      userId: user.id,
      scanType,
      backlogWeeks,
      jobId,
    });

    // Select webhook URL based on scan type
    const webhookUrl = scanType === 'backfill' 
      ? Deno.env.get('N8N_BACKFILL_WEBHOOK_URL')
      : Deno.env.get('N8N_WEBHOOK_URL');
    
    if (!webhookUrl) {
      console.error(`${scanType === 'backfill' ? 'N8N_BACKFILL_WEBHOOK_URL' : 'N8N_WEBHOOK_URL'} not configured`);
      return new Response(
        JSON.stringify({ error: 'Email detector service not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Validate webhook secret
    const n8nSecret = Deno.env.get('N8N_WEBHOOK_SECRET');
    if (!n8nSecret) {
      console.error('N8N_WEBHOOK_SECRET not configured');
      return new Response(
        JSON.stringify({ error: 'Webhook secret not configured' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Send the email connection request to n8n
    // Add a short timeout so the UI doesn't hang indefinitely.
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120_000);

    const n8nResponse = await fetch(webhookUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-workflow-secret': n8nSecret,
      },
      body: JSON.stringify({
        requestId,
        action: scanType === 'backfill' ? 'start_backfill' : 'connect_email',
        email,
        userId: user.id,
        scanType,
        jobId,
        ...(backlogWeeks && { backlogWeeks }),
        ...(scanFromDate && { scanFromDate }),
        timestamp: new Date().toISOString(),
        progressWebhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/update-scan-progress`,
      }),
      signal: controller.signal,
    }).catch((err) => {
      // A long backlog is still being read after 2 minutes. The workflow carries on by itself
      // and marks the job completed when the documents are filed, so this is not a failure.
      if (scanType === 'backfill' && controller.signal.aborted) return null;
      throw err;
    }).finally(() => clearTimeout(timeout));

    if (!n8nResponse) {
      if (jobId) {
        const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
        await admin.from('scan_jobs').update({ status: 'running' }).eq('id', jobId).eq('user_id', user.id).eq('status', 'pending');
      }
      return new Response(
        JSON.stringify({ success: true, requestId, message: 'Scan is still running', scanCompleted: false }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const contentType = n8nResponse.headers.get('content-type') ?? '';
    const responseText = await n8nResponse.text();
    const bodyPreview = responseText.slice(0, 500);

    console.log('n8n response summary:', {
      scanType,
      status: n8nResponse.status,
      contentType,
      bodyPreview,
      // Do NOT log the URL/path (it may contain secrets). Hostname is safe.
      host: (() => {
        try {
          return new URL(webhookUrl).hostname;
        } catch {
          return 'invalid-url';
        }
      })(),
    });

    // If we got HTML back, it's almost certainly not the intended webhook endpoint.
    const looksLikeHtml = contentType.includes('text/html') || /^\s*</.test(responseText);

    if (!n8nResponse.ok || looksLikeHtml) {
      console.error('n8n webhook failed:', {
        status: n8nResponse.status,
        contentType,
        bodyPreview,
        looksLikeHtml,
      });

      return new Response(
        JSON.stringify({
          error: 'Failed to connect to email detector service',
          requestId,
        }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log(`Successfully initiated ${scanType} scan for email`);

    // Parse n8n's synchronous response to extract scan metrics.
    // IMPORTANT: G5.25 "Success Response ✅" returns a 200 with an empty body.
    // Any 2xx from n8n means the workflow finished successfully, so we mark the
    // job completed even when there is no JSON payload to count items from.
    let emailsProcessed = 0;
    let invoicesFound = 0;
    const scanCompleted = n8nResponse.ok; // 2xx => completed by default

    const trimmed = responseText.trim();
    if (trimmed.length > 0) {
      try {
        const n8nData = JSON.parse(trimmed);
        if (Array.isArray(n8nData)) {
          emailsProcessed = n8nData.length;
          invoicesFound = n8nData.length;
          console.log(`n8n returned ${emailsProcessed} items for ${scanType} scan`);
        } else if (typeof n8nData === 'object' && n8nData !== null) {
          if (Array.isArray(n8nData.items)) {
            emailsProcessed = n8nData.items.length;
            invoicesFound = n8nData.items.length;
          } else if (typeof n8nData.count === 'number') {
            emailsProcessed = n8nData.count;
            invoicesFound = n8nData.count;
          }
          console.log(`n8n returned object response, parsed ${emailsProcessed} items`);
        }
      } catch {
        console.log('n8n response was not valid JSON; treating 2xx as completed with 0 metrics');
      }
    } else {
      console.log('n8n response body was empty; treating 2xx as completed with 0 metrics');
    }

    // If we got metrics, write them directly to the scan_jobs table
    if (scanCompleted && jobId) {
      const supabaseAdmin = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      );

      const { error: updateError } = await supabaseAdmin
        .from('scan_jobs')
        .update(scanType === 'backfill'
          // The workflow answers once the inbox is read; it marks the job completed itself after filing.
          ? { status: 'running', total_emails: emailsProcessed, processed_emails: emailsProcessed }
          : {
            status: 'completed',
            total_emails: emailsProcessed,
            processed_emails: emailsProcessed,
            invoices_found: invoicesFound,
            completed_at: new Date().toISOString(),
          })
        .eq('id', jobId)
        .eq('status', 'pending');

      if (updateError) {
        console.error('Failed to update scan_jobs with n8n results:', updateError.message);
      } else {
        console.log(`Updated scan_jobs ${jobId}: ${emailsProcessed} emails, ${invoicesFound} invoices`);
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        requestId,
        message: `${scanType} scan initiated successfully`,
        emailsProcessed,
        invoicesFound,
        scanCompleted,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in connect-email-detector:', error);
    return new Response(
      JSON.stringify({ error: 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
