import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

interface Job {
  id: string;
  status: string;
  invoices_found: number | null;
  uncategorized_found: number | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

const MINUTE = 60_000;
const STALLED_AFTER = 45 * MINUTE;
const SHOW_FINISHED_FOR = 60 * MINUTE;

/** Says whether the latest inbox scan is still running, and when it has finished. */
const ScanStatus = ({ userId, onFinished }: { userId: string; onFinished: () => void }) => {
  const [job, setJob] = useState<Job | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const wasActive = useRef(false);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const { data, error } = await supabase
        .from("scan_jobs")
        .select("id, status, invoices_found, uncategorized_found, error_message, created_at, completed_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (stopped) return;
      const time = Date.now();
      setNow(time);
      let active = wasActive.current;
      if (!error) {
        const latest = data as Job | null;
        setJob(latest);
        active =
          !!latest &&
          (latest.status === "pending" || latest.status === "running") &&
          time - new Date(latest.created_at).getTime() < STALLED_AFTER;
        if (wasActive.current && !active) finished.current();
        wasActive.current = active;
      }
      timer = setTimeout(check, active ? 10_000 : MINUTE);
    };
    check();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [userId]);

  if (!job) return null;
  const age = now - new Date(job.created_at).getTime();
  const open = job.status === "pending" || job.status === "running";

  let icon = <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden="true" />;
  let title: string;
  let detail: string;

  if (open && age < STALLED_AFTER) {
    const minutes = Math.floor(age / MINUTE);
    title = "Your scan is running";
    detail = `Started ${minutes < 1 ? "just now" : `${minutes} minute${minutes === 1 ? "" : "s"} ago`}. You can leave this page; this message changes when it finishes.`;
  } else if (open && age < STALLED_AFTER + SHOW_FINISHED_FOR) {
    icon = <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />;
    title = "Your scan stopped before finishing";
    detail = "Run it again to pick up the rest. Documents already filed won't be filed twice.";
  } else if (job.completed_at && now - new Date(job.completed_at).getTime() < SHOW_FINISHED_FOR) {
    const failed = job.status === "failed";
    const count = job.invoices_found ?? 0;
    const setAside = job.uncategorized_found ?? 0;
    icon = failed ? (
      <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
    ) : (
      <CheckCircle2 className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
    );
    title = failed ? "Your scan failed" : "Your scan has finished";
    detail =
      job.error_message ||
      (failed
        ? "Please try again."
        : count === 0
          ? "No invoices or receipts were found."
          : `${count} document${count === 1 ? "" : "s"} found: ${count - setAside} processed${setAside ? `, ${setAside} set aside as Uncategorized` : ""}. Any you already had were not filed again.`);
  } else {
    return null;
  }

  return (
    <div role="status" className="flex items-start gap-3 rounded-lg border bg-card p-4 shadow-card">
      {icon}
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
};

export default ScanStatus;
