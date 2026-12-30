// Fetches uploaded photos from the user's own Drive for AgentAssist's second reading. Nothing is kept.
import { Buffer } from "node:buffer";

export type PhotoType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";
export interface Photo { type: PhotoType; data: string }
/** `mark` changes when the photo does, so the same photo is never read twice. `load` fetches it only when it is needed. */
export interface PhotoFile { mark: string; load: () => Promise<Photo> }
/** `not_photo`: a file without text that isn't a photo, such as a scanned PDF. `too_large` and `failed` say why it can't be read. */
export type PhotoResult = PhotoFile | "not_photo" | "too_large" | "failed";

/** Claude takes 10 MB once encoded, which adds a third. The app sends photos far smaller than this. */
const MAX_SIZE = 7 * 1024 * 1024;

/** What the file really is, whatever it is called. */
export function photoType(b: Uint8Array): PhotoType | null {
  const has = (at: number, ...v: number[]) => v.every((x, i) => b[at + i] === x);
  if (has(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (has(0, 0x89, 0x50, 0x4e, 0x47)) return "image/png";
  if (has(0, 0x47, 0x49, 0x46, 0x38)) return "image/gif";
  return has(0, 0x52, 0x49, 0x46, 0x46) && has(8, 0x57, 0x45, 0x42, 0x50) ? "image/webp" : null;
}

export async function accessToken(refreshToken: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ client_id: Deno.env.get("GOOGLE_CLIENT_ID") ?? "", client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "", refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  const token = res.ok ? (await res.json()).access_token : null;
  if (!token) throw new Error("no access");
  return token;
}

/** Looks up each file. A problem here never stops the scan: it only means the photo isn't checked this time. */
export async function findPhotos(ids: string[], refreshToken: string | null | undefined): Promise<Map<string, PhotoResult>> {
  const found = new Map<string, PhotoResult>(ids.map((id) => [id, "failed"]));
  if (!ids.length || !refreshToken) return found;
  let token: string;
  try { token = await accessToken(refreshToken); } catch { console.error("second reading: no access to Drive"); return found; }
  const ask = async (id: string, query: string, wait: number) => {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?${query}&supportsAllDrives=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(wait) });
    if (!res.ok) throw new Error(`Drive ${res.status}`);
    return res;
  };
  const queue = [...ids], until = Date.now() + 10000;
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
    for (let id: string | undefined; Date.now() < until && (id = queue.shift()); ) {
      const file = id;
      try {
        const about = await (await ask(file, "fields=mimeType,size,md5Checksum", 8000)).json();
        if (!String(about.mimeType).startsWith("image/")) found.set(file, "not_photo");
        else if (Number(about.size) > MAX_SIZE) found.set(file, "too_large");
        else if (about.md5Checksum) {
          found.set(file, {
            mark: about.md5Checksum,
            load: async () => {
              const bytes = new Uint8Array(await (await ask(file, "alt=media", 15000)).arrayBuffer()), type = photoType(bytes);
              if (!type || bytes.length > MAX_SIZE) throw new Error("not a photo Claude can read");
              return { type, data: Buffer.from(bytes).toString("base64") };
            },
          });
        }
      } catch { /* stays "failed": the next scan tries again */ }
    }
  }));
  return found;
}
