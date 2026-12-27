import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

const CHECK_EVERY_MS = 3000;
const GIVE_UP_MS = 10 * 60_000;

/** Follows one uploaded file from "received" to what was read from it. */
const UploadResult = ({ uploadId, onReset }: { uploadId: string; onReset: () => void }) => {
  const [upload, setUpload] = useState<Tables<"document_uploads"> | null>(null);
  const [late, setLate] = useState(false);

  useEffect(() => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const check = async () => {
      // A failed check is simply tried again: the file itself is already with us.
      const { data } = await supabase.from("document_uploads").select("*").eq("id", uploadId).maybeSingle();
      if (stopped) return;
      if (data && data.status !== "reading") return setUpload(data);
      if (Date.now() - started > GIVE_UP_MS) return setLate(true);
      timer = setTimeout(check, CHECK_EVERY_MS);
    };
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [uploadId]);

  const uncategorized = upload?.category === "Uncategorized";
  const details: [string, string | null | undefined][] = [
    ["Vendor", upload?.vendor],
    ["Total", upload?.total],
    ["Date", upload?.invoice_date],
    ["Category", upload?.category],
  ];

  return (
    <div role="status" className="space-y-4">
      {late ? (
        <>
          <Title icon={<AlertCircle className="h-6 w-6 shrink-0 text-destructive" />}>This is taking longer than it should</Title>
          <p>We received your file but have no result yet. Check your Google Drive before uploading it again, in case it was filed.</p>
        </>
      ) : !upload ? (
        <>
          <Title icon={<Loader2 className="h-6 w-6 shrink-0 animate-spin" />}>Received. We're reading it now</Title>
          <p>Photos usually take less time than scanned PDFs. You can leave this page: your file will still be read and filed.</p>
        </>
      ) : upload.status === "done" ? (
        <>
          <Title icon={<CheckCircle2 className="h-6 w-6 shrink-0 text-success" />}>
            {upload.already_filed ? "You already had this one" : "Read and filed"}
          </Title>
          <p>
            {upload.already_filed
              ? "It's already in your Google Sheet, so we didn't add it again."
              : uncategorized
                ? "We couldn't be sure of the date, so it's under Uncategorized in your Drive and Sheet for you to check."
                : "It's in your Google Drive and Sheet. Please check the details below."}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 rounded-lg border p-4">
            {details.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="font-medium">{label}</dt>
                <dd className="min-w-0 break-words">{value || "Not found"}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <>
          <Title icon={<AlertCircle className="h-6 w-6 shrink-0 text-destructive" />}>We couldn't read this one</Title>
          <p>
            {upload.web_view_link
              ? "The file is safe in your Uncategorized folder, but nothing was added to your Sheet. A sharper, well-lit photo usually helps."
              : "Nothing was filed. Please try again."}
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="hero" onClick={onReset}>Upload another</Button>
        {upload?.web_view_link?.startsWith("https://") && (
          <Button variant="outline" asChild>
            <a href={upload.web_view_link} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" />
              Open in Google Drive
            </a>
          </Button>
        )}
      </div>
    </div>
  );
};

const Title = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
  <h2 className="flex items-center gap-3 text-xl font-semibold">
    {icon}
    {children}
  </h2>
);

export default UploadResult;
