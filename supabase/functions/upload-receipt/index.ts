import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

import { corsHeadersFor } from "../_shared/cors.ts";
import { getScanAllowance } from "../_shared/scan-allowance.ts";
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
/** The workflow answers as soon as it has the file. */
const WAIT_FOR_RECEIPT_MS = 60_000;
/** After this long without a result, the same file may be uploaded again. */
const STILL_READING_MS = 10 * 60_000;
const ALLOWED_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"];

// Magic bytes for file detection
const IMAGE_SIGNATURES: { [key: string]: number[] } = {
  jpeg: [0xFF, 0xD8, 0xFF],
  png: [0x89, 0x50, 0x4E, 0x47],
  gif: [0x47, 0x49, 0x46],
  webp: [0x52, 0x49, 0x46, 0x46], // RIFF header for WebP
};

function isValidFileSignature(bytes: Uint8Array): boolean {
  for (const [, signature] of Object.entries(IMAGE_SIGNATURES)) {
    if (signature.every((byte, i) => bytes[i] === byte)) {
      return true;
    }
  }
  // PDF: starts with %PDF = 0x25 0x50 0x44 0x46
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return true;
  return false;
}

function sanitizeFilename(filename: string): string {
  return filename.replace(/[^a-zA-Z0-9._-]/g, "_");
}

Deno.serve(async (req) => {
  
  const corsHeaders = corsHeadersFor(req);
// Handle CORS preflight requests
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Authenticate user
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      console.error("No authorization header provided");
      return new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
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
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    console.log("Authenticated user:", user.id);

    // The app checks the plan before calling; this stops the check being skipped.
    const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    const allowance = await getScanAllowance(admin, user.id);
    if (allowance.atCap) {
      return new Response(
        JSON.stringify({ error: allowance.cap ? "Monthly scan limit reached" : "Subscription required" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const N8N_WEBHOOK_URL = Deno.env.get("N8N_UPLOAD_RECEIPT_WEBHOOK_URL");
    
    if (!N8N_WEBHOOK_URL) {
      console.error("N8N_UPLOAD_RECEIPT_WEBHOOK_URL is not configured");
      return new Response(
        JSON.stringify({ error: "Upload webhook not configured" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Get the form data from the request
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const filename = formData.get("filename") as string;
    const timestamp = formData.get("timestamp") as string;

    if (!file) {
      console.error("No file provided in request");
      return new Response(
        JSON.stringify({ error: "No file provided" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Server-side file size validation
    if (file.size > MAX_FILE_SIZE) {
      console.error("File too large:", file.size);
      return new Response(
        JSON.stringify({ error: "File too large. Maximum size is 10MB" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Server-side MIME type validation
    if (!ALLOWED_TYPES.includes(file.type)) {
      console.error("Invalid file type:", file.type);
      return new Response(
        JSON.stringify({ error: "Invalid file type. Please upload a PDF, JPG, PNG, WEBP or GIF" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Verify magic bytes to ensure file content matches MIME type
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer).slice(0, 12);
    
    if (!isValidFileSignature(bytes)) {
      console.error("File content does not match a valid file signature");
      return new Response(
        JSON.stringify({ error: "Invalid file content. File does not appear to be a valid PDF or image" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Sanitize filename to prevent path traversal
    const sanitizedFilename = sanitizeFilename(filename || file.name);

    console.log("Uploading receipt:", { 
      filename: sanitizedFilename, 
      timestamp, 
      fileSize: file.size, 
      fileType: file.type,
      userId: user.id 
    });

    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

    // The app sends the fingerprint of the original file, because photos are resized before they are sent.
    const sentHash = String(formData.get("fileHash") ?? "");
    const fileHash = /^[0-9a-f]{64}$/.test(sentHash)
      ? sentHash
      : [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))].map((b) => b.toString(16).padStart(2, "0")).join("");

    if (formData.get("force") !== "true") {
      const { data: earlier, error: earlierError } = await admin
        .from("document_uploads")
        .select("id, status, vendor, total, created_at")
        .eq("user_id", user.id)
        .eq("file_hash", fileHash)
        .in("status", ["reading", "done"])
        .order("created_at", { ascending: false })
        .limit(1);
      if (earlierError) throw earlierError;
      const same = earlier?.[0];
      // An upload that never finished must not stop the user trying again.
      if (same && (same.status === "done" || Date.now() - Date.parse(same.created_at) < STILL_READING_MS)) {
        return json({ duplicate: true, vendor: same.vendor, total: same.total, uploadedAt: same.created_at, reading: same.status === "reading" });
      }
    }

    const { data: upload, error: uploadError } = await admin
      .from("document_uploads")
      .insert({ user_id: user.id, file_hash: fileHash, filename: sanitizedFilename.slice(0, 200) })
      .select("id")
      .single();
    if (uploadError || !upload) throw uploadError ?? new Error("The upload could not be recorded");

    // Forward the file to n8n webhook - recreate the file from buffer
    const n8nFormData = new FormData();
    const newFile = new File([buffer], sanitizedFilename, { type: file.type });
    n8nFormData.append("file", newFile, sanitizedFilename);
    n8nFormData.append("filename", sanitizedFilename);
    n8nFormData.append("timestamp", timestamp);
    n8nFormData.append("userId", user.id);
    n8nFormData.append("uploadId", upload.id);

    const n8nSecret = Deno.env.get("N8N_WEBHOOK_SECRET") ?? "";
    let refused: string | null = null;
    try {
      const webhookResponse = await fetch(N8N_WEBHOOK_URL, {
        method: "POST",
        headers: n8nSecret ? { "x-workflow-secret": n8nSecret } : {},
        body: n8nFormData,
        signal: AbortSignal.timeout(WAIT_FOR_RECEIPT_MS),
      });
      if (!webhookResponse.ok) refused = `${webhookResponse.status} ${await webhookResponse.text()}`;
      else await webhookResponse.body?.cancel();
    } catch (err) {
      // No answer in time does not mean no delivery: the app keeps waiting for the result, and says so if none comes.
      if (!(err instanceof DOMException && err.name === "TimeoutError")) refused = String(err);
    }

    if (refused) {
      console.error("n8n webhook error:", refused);
      await admin.from("document_uploads").update({ status: "failed", finished_at: new Date().toISOString() }).eq("id", upload.id);
      return json({ error: "Your file didn't reach our document reader, so nothing was filed. Please try again." }, 502);
    }

    return json({ received: true, uploadId: upload.id });
  } catch (error) {
    console.error("Error in upload-receipt function:", error);
    return new Response(
      JSON.stringify({ error: "Your file couldn't be processed. Please try again." }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
