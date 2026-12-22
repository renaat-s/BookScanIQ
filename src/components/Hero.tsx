import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { FolderSync, Loader2, CheckCircle, ExternalLink, LayoutDashboard } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { ExampleInvoice, ExampleLedger } from "./HeroDocument";

const Hero = () => {
  const { user, signInWithGoogle, refreshSession } = useAuth();
  const [directoryInstalled, setDirectoryInstalled] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [spreadsheetId, setSpreadsheetId] = useState<string | null>(null);
  const [setupComplete, setSetupComplete] = useState(false);

  // Check if directory is already installed and n8n setup is complete
  useEffect(() => {
    if (!user) {
      setDirectoryInstalled(false);
      setSetupComplete(false);
      setSpreadsheetId(null);
      return;
    }
    setCheckingStatus(true);

    // Check both profiles and user_credentials in parallel
    Promise.all([
      supabase
        .from("profiles")
        .select("directory_installed")
        .eq("user_id", user.id)
        .single(),
      supabase
        .from("user_credentials")
        .select("folder_mapping, user_spreadsheet_id, root_folder_id")
        .eq("user_id", user.id)
        .single(),
    ]).then(([profileRes, credRes]) => {
      setDirectoryInstalled(profileRes.data?.directory_installed ?? false);

      const cred = credRes.data;
      if (cred?.folder_mapping && cred?.user_spreadsheet_id && cred?.root_folder_id) {
        setSetupComplete(true);
        setSpreadsheetId(cred.user_spreadsheet_id);
      } else {
        setSetupComplete(false);
        setSpreadsheetId(null);
      }

      setCheckingStatus(false);
    });
  }, [user]);

  // Poll for setup completion after directory is installed but setup isn't complete
  useEffect(() => {
    if (!user || !directoryInstalled || setupComplete) return;

    const poll = setInterval(async () => {
      const { data } = await supabase
        .from("user_credentials")
        .select("folder_mapping, user_spreadsheet_id, root_folder_id")
        .eq("user_id", user.id)
        .single();

      if (data?.folder_mapping && data?.user_spreadsheet_id && data?.root_folder_id) {
        setSetupComplete(true);
        setSpreadsheetId(data.user_spreadsheet_id);
        clearInterval(poll);
      }
    }, 3000);

    return () => clearInterval(poll);
  }, [user, directoryInstalled, setupComplete]);

  const handleInstallDirectory = async () => {
    if (!user) {
      // Sign in first
      const { error } = await signInWithGoogle();
      if (error) {
        toast.error("Sign in failed. Please try again.");
      }
      return;
    }

    setInstalling(true);
    try {
      // Refresh the session before invoking the edge function so that
      // stale tokens (e.g. after account deletion/recreation) are replaced.
      const refreshed = await refreshSession();
      if (!refreshed) {
        throw new Error("Session expired. Please sign in again.");
      }

      const { data, error } = await supabase.functions.invoke("install-directory");

      if (error) {
        // Surface 401/unauthorized as a clear re-auth prompt
        const msg = (error as Error).message || "";
        if (msg.includes("401") || msg.includes("Invalid token") || msg.includes("unauthorized")) {
          throw new Error("Your session expired. Please sign in again, then try Sync My Workspace.");
        }
        throw new Error(error.message);
      }

      if (data?.success) {
        setDirectoryInstalled(true);
        toast.success("Workspace synced, you're all set!");
      } else {
        throw new Error(data?.error || "Sync failed");
      }
    } catch (err: unknown) {
      console.error("Workspace sync error:", err);
      toast.error(err instanceof Error ? err.message : "We couldn't sync your workspace. Please try again.");
    } finally {
      setInstalling(false);
    }
  };

  const showFeatureButtons = user && directoryInstalled;

  return (
    <section className="overflow-hidden border-b">
      <div className="container mx-auto max-w-6xl px-4 pb-14 pt-10 sm:px-6 sm:pt-14 lg:pb-20">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_25rem] lg:gap-16">
          <div className="lg:pb-16 lg:pt-6">
            <h1 className="max-w-[12em] text-[2.625rem] font-semibold leading-[1.04] sm:text-6xl lg:text-[4.25rem]">
              From your inbox to your books.
            </h1>
            <p className="mt-6 max-w-[34em] text-lg leading-relaxed text-muted-foreground">
              BookScanIQ finds the invoices and receipts in your Gmail, reads the vendor, date, tax and
              total, and records them in your own Google Drive and Sheets. When you approve, they go on to
              Xero or QuickBooks.
            </p>

            <div className="mt-8">
              {!showFeatureButtons ? (
                <>
                  <Button size="lg" onClick={handleInstallDirectory} disabled={installing || checkingStatus}>
                    {installing && <Loader2 className="animate-spin" />}
                    {user && !installing && <FolderSync />}
                    {!user
                      ? "Sign in with Google"
                      : installing
                        ? "Syncing your workspace…"
                        : checkingStatus
                          ? "Checking status…"
                          : "Sync my workspace"}
                  </Button>
                  <p className="mt-4 max-w-[34em] text-sm text-muted-foreground">
                    Gmail access is read-only. In Drive, BookScanIQ can only open files it created.
                  </p>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                    <Button asChild size="lg">
                      <Link to="/dashboard">
                        <LayoutDashboard />
                        Open your dashboard
                      </Link>
                    </Button>
                    {spreadsheetId && (
                      <a
                        href={`https://docs.google.com/spreadsheets/d/${spreadsheetId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 font-medium text-primary underline-offset-4 hover:underline"
                      >
                        Open your bookkeeping sheet
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    )}
                  </div>
                  <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                    {setupComplete
                      ? <CheckCircle className="h-4 w-4 shrink-0 text-success" />
                      : <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
                    {setupComplete
                      ? "Your workspace is synced and ready."
                      : "Workspace synced. Finalizing the connection…"}
                  </p>
                </>
              )}
            </div>
          </div>

          <ExampleInvoice className="mr-4 lg:-mb-8" />
        </div>

        <div className="relative z-10 -mt-6 lg:mt-0">
          <ExampleLedger />
        </div>
      </div>
    </section>
  );
};

export default Hero;
