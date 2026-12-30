// Gives the signed-in user one of their own filed documents from their Google Drive, for the month-end download.
// Reads only. Nothing is stored or logged.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeadersFor } from "../_shared/cors.ts";
import { accessToken } from "../_shared/drive-photos.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";

const MAX_FILE = 25 * 1024 * 1024, DRIVE = "https://www.googleapis.com/drive/v3/files";
const must = <T>({ data, error }: { data: T; error: { message: string } | null }): T => { if (error) throw new Error(error.message); return data; };

Deno.serve(async (req) => {
  const headers = corsHeadersFor(req);
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...headers, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, authorization = req.headers.get("Authorization");
    if (!authorization) return json({ error: "Unauthorized" }, 401);
    const { data: { user } } = await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } } }).auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const fileId = String((await req.json().catch(() => ({})))?.fileId ?? "");
    if (!/^[\w-]{10,200}$/.test(fileId)) return json({ error: "Bad request" }, 400);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const [setting, creds, entry, document] = await Promise.all([
      admin.from("agent_settings").select("mode").eq("user_id", user.id).maybeSingle().then(must),
      admin.from("user_credentials").select("google_refresh_token").eq("user_id", user.id).maybeSingle().then(must),
      admin.from("ledger_entries").select("id").eq("user_id", user.id).eq("drive_file_id", fileId).limit(1).then(must),
      admin.from("documents").select("id").eq("user_id", user.id).eq("drive_file_id", fileId).limit(1).then(must),
    ]);
    if (setting?.mode !== "on") return json({ error: "AgentAssist is off." }, 403);
    // Only what BookScanIQ filed for this user.
    if (!entry?.length && !document?.length) return json({ error: "Not found" }, 404);
    if (!creds?.google_refresh_token) throw new UserError("Google isn't connected. Connect it again in Settings.");
    const token = await accessToken(creds.google_refresh_token).catch(() => { throw new UserError("Google couldn't be reached. If this keeps happening, connect it again in Settings."); });

    const ask = async (path: string, wait: number) => {
      const res = await fetch(`${DRIVE}/${encodeURIComponent(fileId)}${path}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(wait) });
      if (!res.ok) { console.error("month-file drive", res.status); throw new UserError("That file couldn't be fetched."); }
      return res;
    };
    const about = await (await ask("?fields=mimeType,size&supportsAllDrives=true", 10_000)).json();
    if (Number(about.size) > MAX_FILE) throw new UserError("That file is too large.");
    // Google's own documents have no file of their own, so they come as a PDF.
    const google = String(about.mimeType).startsWith("application/vnd.google-apps.");
    const file = await ask(google ? "/export?mimeType=application%2Fpdf" : "?alt=media&supportsAllDrives=true", 45_000);
    return new Response(file.body, { headers: { ...headers, "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("month-file error", e instanceof Error ? e.message : e);
    return json({ error: publicMessage(e) }, e instanceof UserError ? 409 : 500);
  }
});
