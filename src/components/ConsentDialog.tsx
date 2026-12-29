import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { toast } from "sonner";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { TERMS_VERSION } from "@/lib/company";

/** Readable without agreeing first. */
const OPEN_PAGES = ["/privacy", "/terms", "/eula", "/support"];

/** Asked once after sign-in, and again when the terms change: 18 or over, and agreement to the terms. */
const ConsentDialog = () => {
  const { user, signOut, deleteAccount } = useAuth();
  const { pathname } = useLocation();
  const userId = user?.id;
  const [needed, setNeeded] = useState(false);
  const [adult, setAdult] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [missing, setMissing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNeeded(false);
    setAdult(false);
    setAgreed(false);
    setConfirmDelete(false);
    if (!userId) return;
    let cancelled = false;
    supabase.from("profiles").select("terms_version").eq("user_id", userId).maybeSingle().then(({ data }) => {
      if (!cancelled && data) setNeeded(data.terms_version !== TERMS_VERSION);
    });
    return () => { cancelled = true; };
  }, [userId]);

  const accept = async () => {
    if (!adult || !agreed) return setMissing(true);
    setBusy(true);
    const { error } = await supabase.rpc("accept_terms", { version: TERMS_VERSION });
    setBusy(false);
    if (error) return void toast.error("We couldn't save your answer. Please try again.");
    setNeeded(false);
  };

  const remove = async () => {
    setBusy(true);
    const { error } = await deleteAccount();
    setBusy(false);
    if (error) toast.error(error.message);
    else toast.success("Your account has been deleted.");
  };

  return (
    <AlertDialog open={Boolean(userId) && needed && !OPEN_PAGES.includes(pathname)}>
      <AlertDialogContent className="max-h-[90vh] overflow-y-auto" onEscapeKeyDown={(e) => e.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Before you start</AlertDialogTitle>
          <AlertDialogDescription className="text-foreground">
            BookScanIQ reads your Gmail to find invoices and receipts, and uses AI services from OpenAI,
            Anthropic and Google to read them and answer questions. Nothing is scanned until you start a scan or turn on scheduled scans.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <Checkbox id="consent-adult" className="mt-1" checked={adult} onCheckedChange={(c) => setAdult(c === true)} />
            <Label htmlFor="consent-adult" className="text-base font-normal leading-normal">I am 18 or over.</Label>
          </div>
          <div className="flex items-start gap-3">
            <Checkbox id="consent-terms" className="mt-1" checked={agreed} onCheckedChange={(c) => setAgreed(c === true)} />
            <Label htmlFor="consent-terms" className="text-base font-normal leading-normal">
              I agree to the <Link to="/terms" target="_blank" className="text-primary underline">Terms of Service</Link> and
              have read the <Link to="/privacy" target="_blank" className="text-primary underline">Privacy Policy</Link>.
            </Label>
          </div>
          {missing && !(adult && agreed) && (
            <p role="alert" className="font-medium text-destructive">Please tick both boxes to continue.</p>
          )}
        </div>
        <Button size="lg" onClick={() => !busy && accept()}>Agree and continue</Button>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="outline" onClick={() => !busy && signOut()}>Sign out</Button>
          <Button variant="outline" onClick={() => setConfirmDelete(true)}>Delete my account</Button>
        </div>
        {confirmDelete && (
          <div className="space-y-3 rounded-md border border-destructive p-4">
            <p>
              This permanently deletes your account and data and cancels any subscription. Files in your own Google Drive
              stay. It can't be undone.
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              <Button variant="outline" onClick={() => setConfirmDelete(false)}>Keep my account</Button>
              <Button variant="destructive" onClick={() => !busy && remove()}>
                {busy ? "Deleting…" : "Yes, delete everything"}
              </Button>
            </div>
          </div>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default ConsentDialog;
