/**
 * Canonical document file types BookScanIQ can process end-to-end.
 * The ledger stores the lowercase key; the UI renders the label.
 */
export type DocFileType = "pdf" | "jpeg" | "png" | "heic" | "html";

const LABELS: Record<DocFileType, string> = {
  pdf: "PDF",
  jpeg: "JPEG/JPG",
  png: "PNG",
  heic: "HEIC/HEIF",
  html: "HTML",
};

/** Normalises any stored/document hint into one of the supported keys. */
export function normalizeFileType(value: unknown): DocFileType | null {
  const s = String(value ?? "").toLowerCase();
  if (!s) return null;
  if (s.includes("pdf")) return "pdf";
  if (s.includes("jpeg") || s.includes("jpg")) return "jpeg";
  if (s.includes("png")) return "png";
  if (s.includes("heic") || s.includes("heif")) return "heic";
  if (s.includes("html") || s.includes("htm")) return "html";
  return null;
}

/** Display label for a ledger entry's document_type, or null when unknown. */
export function fileTypeLabel(value: unknown): string | null {
  const key = normalizeFileType(value);
  return key ? LABELS[key] : null;
}

/** File type is a label, not a status, so every type shares one neutral badge. */
export function fileTypeBadgeClass(_value: unknown): string {
  return "border-border bg-muted text-muted-foreground";
}
