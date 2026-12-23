import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { useToast } from '@/hooks/use-toast';
import { AlertCircle, CheckCircle, ChevronRight, Loader2, Hourglass } from 'lucide-react';
import { format } from 'date-fns';
import { Calendar } from '@/components/ui/calendar';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

import { InvoiceResultsCard } from '@/components/InvoiceResultsCard';
import { useDirectoryGuard } from '@/hooks/useDirectoryGuard';
import SetupGuardCard from '@/components/SetupGuardCard';
import { useScanUsage } from '@/hooks/useScanUsage';

const MIN_SCAN_DATE = new Date(2025, 2, 26); // March 26, 2025
const formatDDMMYYYY = (d: Date) => format(d, 'dd/MM/yyyy');

type ScanType = 'forward' | 'backfill';
type BacklogDuration = 4 | 8 | 12;

/** Parse n8n error responses into user-friendly messages */
const parseErrorMessage = (error: unknown): string => {
  if (error && typeof error === 'object') {
    const err = error as Record<string, unknown>;
    // Future structured error codes from n8n Error Trigger node
    if (err.error === 'AUTH_FAILURE') {
      return 'Your email connection has expired. Please re-authenticate with Google and try again.';
    }
    if (err.error === 'RATE_LIMIT') {
      return 'Too many requests. Please wait a few minutes and try again.';
    }
    if (typeof err.message === 'string') return err.message;
    if (typeof err.error === 'string') return err.error;
  }
  return 'Unable to start the scan. Please try again.';
};

const DetectInvoices = () => {
  const { user, loading, subscription, signInWithGoogle, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const guard = useDirectoryGuard();
  const usage = useScanUsage();
  const [step, setStep] = useState<'auth' | 'confirm' | 'select-scan' | 'select-backlog-duration' | 'select-scan-date' | 'connecting' | 'scanning' | 'results' | 'connected' | 'failed'>('auth');

  // Auto-redirect to Dashboard once the scan finishes so users land on their results
  // without an extra click. 4s gives them time to read the success state.
  useEffect(() => {
    if (step === 'results' || step === 'connected') {
      const t = setTimeout(() => navigate('/dashboard'), 4000);
      return () => clearTimeout(t);
    }
  }, [step, navigate]);
  const [selectedScanType, setSelectedScanType] = useState<ScanType | null>(null);
  const [backlogDuration, setBacklogDuration] = useState<BacklogDuration | null>(null);
  const [customScanDate, setCustomScanDate] = useState<Date | undefined>(undefined);
  const [dateDialogOpen, setDateDialogOpen] = useState(false);
  const [pendingScanDate, setPendingScanDate] = useState<Date | undefined>(undefined);
  const [hasInitialized, setHasInitialized] = useState(false);
  const [currentJobId, setCurrentJobId] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !hasInitialized) {
      if (user) {
        // Skip the redundant email confirmation, the signed-in Google email
        // is inherently the inbox that will be scanned.
        setStep('select-scan');
      } else {
        setStep('auth');
      }
      setHasInitialized(true);
    }
  }, [user, loading, hasInitialized]);

  const handleGoogleSignIn = async () => {
    const { error } = await signInWithGoogle();
    if (error) {
      toast({
        title: 'Authentication Error',
        description: error.message,
        variant: 'destructive',
      });
    }
  };

  const handleConfirmEmail = () => {
    setStep('select-scan');
  };

  const handleSelectScanType = (scanType: ScanType) => {
    setSelectedScanType(scanType);
    if (scanType === 'backfill') {
      setStep('select-backlog-duration');
    } else {
      // Forward scan is deactivated
      handleStartScan(scanType);
    }
  };

  const handleStartScan = async (scanType: ScanType, duration?: BacklogDuration, scanFromDate?: Date) => {
    if (!user?.email) return;

    // Subscription gate: only paid tiers (or developers) can start scans.
    if (!subscription.loading && !subscription.subscribed && !subscription.isDeveloper) {
      toast({
        title: 'Subscription required',
        description: 'Choose a plan to start scanning your inbox for invoices.',
      });
      navigate('/pricing');
      return;
    }

    // Monthly scan cap: hard block at 100% for finite caps.
    if (usage.atCap) {
      toast({
        title: 'Monthly scan limit reached',
        description: `You've used all ${usage.cap} scans this month. Upgrade for more capacity.`,
        variant: 'destructive',
      });
      navigate('/pricing');
      return;
    }

    // Soft warn at 80%.
    if (usage.nearCap && usage.cap) {
      toast({
        title: 'Approaching your monthly limit',
        description: `You've used ${usage.used} of ${usage.cap} scans this month.`,
      });
    }

    const fromDate = scanFromDate ?? new Date();
    const scanFromDateStr = formatDDMMYYYY(fromDate);

    setStep('connecting');
    let startedJobId: string | null = null;

    try {
      const { data: jobData, error: jobError } = await supabase
        .from('scan_jobs')
        .insert({
          user_id: user.id,
          email: user.email,
          scan_type: scanType,
          status: 'pending',
        })
        .select()
        .single();

      if (jobError) throw jobError;

      const jobId = jobData.id;
      startedJobId = jobId;
      setCurrentJobId(jobId);
      setBacklogDuration(duration || null);

      if (scanType === 'backfill') {
        // Show the comforting pop-up after 30 seconds
        const popupTimer = setTimeout(() => {
          setStep('scanning');
          // After 2 minutes on the popup, auto-transition to results (done)
          const doneTimer = setTimeout(() => {
            setStep('results');
            toast({
              title: 'Your scan is running',
              description: 'New invoices will appear here as they are filed.',
            });
          }, 120_000);
          // Store doneTimer so it can be cleared if edge function resolves first
          (window as Window & { __invoiceIqDoneTimer?: ReturnType<typeof setTimeout> }).__invoiceIqDoneTimer = doneTimer;
        }, 30_000);

        // Fire the edge function in the background
        supabase.functions.invoke('connect-email-detector', {
          body: {
            email: user.email,
            scanType,
            jobId,
            userId: user.id,
            scanFromDate: scanFromDateStr,
            ...(duration && { backlogWeeks: duration }),
          },
        }).then(async ({ data, error }) => {
          clearTimeout(popupTimer);
          const w = window as Window & { __invoiceIqDoneTimer?: ReturnType<typeof setTimeout> };
          if (w.__invoiceIqDoneTimer) {
            clearTimeout(w.__invoiceIqDoneTimer);
          }

          if (error) throw error;

          await supabase
            .from('profiles')
            .update({ n8n_webhook_connected: true })
            .eq('user_id', user.id);

          setStep('results');
          toast({
            title: 'Your inbox has been read',
            description: 'New invoices will appear here as they are filed.',
          });
        }).catch((err) => {
          clearTimeout(popupTimer);
          const w = window as Window & { __invoiceIqDoneTimer?: ReturnType<typeof setTimeout> };
          if (w.__invoiceIqDoneTimer) {
            clearTimeout(w.__invoiceIqDoneTimer);
          }
          console.error('Connection error:', err);
          markJobFailed(jobId);
          setStep('failed');
          toast({
            title: 'Connection Failed',
            description: parseErrorMessage(err),
            variant: 'destructive',
          });
        });
      } else {
        // Forward scan, keep original synchronous flow
        const { data, error } = await supabase.functions.invoke('connect-email-detector', {
          body: {
            email: user.email,
            scanType,
            jobId,
            userId: user.id,
            scanFromDate: scanFromDateStr,
          },
        });

        if (error) throw error;

        await supabase
          .from('profiles')
          .update({ n8n_webhook_connected: true })
          .eq('user_id', user.id);

        setStep('connected');
        toast({
          title: 'Forward Scan Started!',
          description: 'Your inbox is now linked and will detect new invoices.',
        });
      }
    } catch (error) {
      console.error('Connection error:', error);
      markJobFailed(startedJobId);
      setStep('failed');
      toast({
        title: 'Connection Failed',
        description: parseErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  /** A scan that never started must not show as running. If it did start, the workflow marks it completed later. */
  const markJobFailed = async (jobId: string | null) => {
    if (!jobId) return;
    await supabase
      .from('scan_jobs')
      .update({ status: 'failed', error_message: 'The scan could not be started. Please try again.', completed_at: new Date().toISOString() })
      .eq('id', jobId)
      .eq('status', 'pending');
  };

  const handleScanComplete = () => {
    // Show invoice results instead of generic completion
    setStep('results');
  };

  const handleUseDifferentEmail = async () => {
    await signOut();
    setStep('auth');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Detect Invoices - BookScanIQ Email Receipt Detector</title>
        <meta name="description" content="Connect your email inbox to automatically detect and process invoices with AI." />
      </Helmet>
      <Header />
      
      <main className="container mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <div className="mx-auto max-w-xl">
          <h1 className="sr-only">Detect invoices</h1>
          {/* Directory setup guard, blocks all feature steps until ready */}
          {user && guard.status !== 'ready' && guard.status !== 'loading' && (
            <SetupGuardCard
              status={guard.status}
              spreadsheetId={guard.spreadsheetId}
              onTriggerSetup={guard.triggerSetup}
            />
          )}

          {(!user || guard.status === 'ready') && step === 'auth' && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <CardTitle className="text-2xl">Create your account</CardTitle>
                <CardDescription className="text-base">
                  Sign in with Google to connect your email inbox to the Invoice Detector AI.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Button 
                  onClick={handleGoogleSignIn} 
                  className="w-full" 
                  size="lg"
                  variant="hero"
                >
                  <svg className="w-5 h-5 mr-2" viewBox="0 0 24 24">
                    <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                    <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                    <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                    <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                  </svg>
                  Continue with Google
                </Button>
                <p className="text-sm text-muted-foreground">
                  We'll use your Google email to detect invoices in your inbox.
                </p>
              </CardContent>
            </Card>
          )}

          {guard.status === 'ready' && step === 'confirm' && user && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <CardTitle className="text-2xl">Confirm your email</CardTitle>
                <CardDescription className="text-base">
                  Is this the email inbox you want to connect to the Invoice Detector AI?
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="rounded-md bg-muted p-4 break-all">
                  <p className="text-lg font-medium">{user.email}</p>
                </div>
                <div className="space-y-3">
                  <Button 
                    onClick={handleConfirmEmail} 
                    className="w-full" 
                    size="lg"
                    variant="hero"
                  >
                    Yes, connect this email
                  </Button>
                  <Button 
                    onClick={handleUseDifferentEmail} 
                    variant="outline" 
                    className="w-full" 
                    size="lg"
                  >
                    Use a different email
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {guard.status === 'ready' && step === 'select-scan' && user && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <CardTitle className="text-2xl">Choose a scan type</CardTitle>
                <CardDescription className="text-base">
                  How would you like to detect invoices in <span className="font-medium">{user.email}</span>?
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Button 
                  onClick={() => handleSelectScanType('backfill')} 
                  className="w-full h-auto whitespace-normal py-4 flex flex-col items-start gap-1 text-left" 
                  size="lg"
                  variant="hero"
                >
                  <span className="text-lg font-semibold">Backlog scan</span>
                  <span className="text-sm opacity-90 font-normal">Scan existing emails for past invoices</span>
                </Button>

                {/* Forward Scan, temporarily deactivated */}
                <div className="relative">
                  <Button 
                    disabled
                    className="w-full h-auto whitespace-normal py-4 flex flex-col items-start gap-1 text-left" 
                    size="lg"
                    variant="outline"
                  >
                    <span className="text-lg font-semibold">Forward scan</span>
                    <span className="text-sm opacity-80 font-normal">Detect new invoices as they arrive</span>
                  </Button>
                  <Badge 
                    variant="secondary" 
                    className="absolute right-4 top-4"
                  >
                    Coming soon
                  </Badge>
                </div>
                <Button 
                  onClick={handleUseDifferentEmail} 
                  variant="ghost" 
                  className="w-full" 
                  size="sm"
                >
                  Use a different email
                </Button>
              </CardContent>
            </Card>
          )}

          {guard.status === 'ready' && step === 'select-backlog-duration' && user && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <CardTitle className="text-2xl">How far back?</CardTitle>
                <CardDescription className="text-base">
                  Choose how many weeks of past emails to scan for invoices.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {([4, 8, 12] as BacklogDuration[]).map((weeks) => (
                  <Button 
                    key={weeks}
                    onClick={() => { setBacklogDuration(weeks); setStep('select-scan-date'); }} 
                    className="w-full h-auto whitespace-normal py-4 flex flex-col items-start gap-1 text-left" 
                    size="lg"
                    variant="outline"
                  >
                    <span className="text-lg font-semibold">{weeks} weeks</span>
                    <span className="text-sm text-muted-foreground font-normal">
                      Scan emails from the past {weeks} weeks
                    </span>
                  </Button>
                ))}
                <Button 
                  onClick={() => setStep('select-scan')} 
                  variant="ghost" 
                  className="w-full" 
                  size="sm"
                >
                  Go back
                </Button>
              </CardContent>
            </Card>
          )}

          {guard.status === 'ready' && step === 'select-scan-date' && user && backlogDuration && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <CardTitle className="text-2xl">Scan from which date?</CardTitle>
                <CardDescription className="text-base">
                  Your {backlogDuration}-week backlog scan will go back from the date you choose.
                  Pick any date between March 26, 2025 and today.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Button
                  onClick={() => handleStartScan('backfill', backlogDuration, new Date())}
                  className="w-full h-auto whitespace-normal py-4 flex flex-col items-start gap-1 text-left"
                  size="lg"
                  variant="hero"
                >
                  <span className="text-lg font-semibold">From today</span>
                  <span className="text-sm opacity-80 font-normal">
                    Scan the past {backlogDuration} weeks ending today
                  </span>
                </Button>

                <Button
                  variant="outline"
                  className={cn(
                    'w-full h-auto whitespace-normal py-4 flex flex-col items-start gap-1 text-left',
                    !customScanDate && 'text-muted-foreground'
                  )}
                  size="lg"
                  onClick={() => {
                    setPendingScanDate(customScanDate);
                    setDateDialogOpen(true);
                  }}
                >
                  <span className="text-lg font-semibold">
                    {customScanDate ? `From ${formatDDMMYYYY(customScanDate)}` : 'Choose a date'}
                  </span>
                  <span className="text-sm text-muted-foreground font-normal">
                    Pick a custom end date for the {backlogDuration}-week window
                  </span>
                </Button>

                <Dialog open={dateDialogOpen} onOpenChange={setDateDialogOpen}>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                      <DialogTitle>Select a scan date</DialogTitle>
                      <DialogDescription>
                        Pick any date between March 26, 2025 and today.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="flex justify-center">
                      <Calendar
                        mode="single"
                        selected={pendingScanDate}
                        onSelect={setPendingScanDate}
                        disabled={(date) => date > new Date() || date < MIN_SCAN_DATE}
                        defaultMonth={pendingScanDate ?? customScanDate ?? new Date()}
                        initialFocus
                        className={cn('p-3 pointer-events-auto scale-110')}
                      />
                    </div>
                    <DialogFooter className="gap-2 sm:gap-2">
                      <Button variant="outline" onClick={() => setDateDialogOpen(false)}>
                        Cancel
                      </Button>
                      <Button
                        variant="hero"
                        disabled={!pendingScanDate}
                        onClick={() => {
                          if (pendingScanDate) {
                            setCustomScanDate(pendingScanDate);
                            setDateDialogOpen(false);
                          }
                        }}
                      >
                        Confirm date
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>

                {customScanDate && (
                  <Button
                    onClick={() => handleStartScan('backfill', backlogDuration, customScanDate)}
                    className="w-full"
                    size="lg"
                    variant="hero"
                  >
                    Start scan from {formatDDMMYYYY(customScanDate)}
                  </Button>
                )}

                <Button
                  onClick={() => setStep('select-backlog-duration')}
                  variant="ghost"
                  className="w-full"
                  size="sm"
                >
                  Go back
                </Button>
              </CardContent>
            </Card>
          )}
          {step === 'connecting' && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <div>
                  <Loader2 className="w-8 h-8 text-primary animate-spin" />
                </div>
                <CardTitle className="text-2xl">
                  {selectedScanType === 'forward' ? 'Starting forward scan…' : 'Starting backlog scan…'}
                </CardTitle>
                <CardDescription className="text-base">
                  Please wait while we set up the Invoice Detector AI for your email.
                </CardDescription>
              </CardHeader>
            </Card>
          )}

          {(step === 'scanning' || (step === 'results' && selectedScanType === 'backfill')) && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <div>
                  {step === 'results' ? (
                    <CheckCircle className="w-8 h-8 text-primary" />
                  ) : (
                    <Loader2 className="w-8 h-8 text-primary animate-spin" />
                  )}
                </div>
                <CardTitle className="text-2xl">
                  {step === 'results' ? 'Your documents are being filed' : 'Processing your data'}
                </CardTitle>
                <CardDescription className="text-base leading-relaxed">
                  {step === 'results'
                    ? 'Your invoices and receipts are being filed and sent to your connected platforms. A long backlog can take several minutes.'
                    : 'Your invoice & receipt email data is being extracted, organized, and sent to your connected platforms. This may take a few minutes.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6 pt-2">
                {/* Where each document goes */}
                <ol className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {[
                    ['Drive', ''],
                    ['Sheets', 'paper-canary'],
                    ['Xero', 'paper-pink'],
                    ['QuickBooks', 'paper-pink'],
                  ].map(([name, tint], i) => (
                    <li key={name} className="flex items-center gap-2">
                      {i > 0 && <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
                      <span className={`paper ${tint} rounded-sm border border-[hsl(var(--paper-ink)/0.15)] px-3 py-1.5`}>{name}</span>
                    </li>
                  ))}
                </ol>

                {/* Pulsing status bar */}
                <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden">
                  <div className={`h-full rounded-full bg-primary ${step === 'results' ? 'w-full' : 'w-2/3 animate-pulse'}`} />
                </div>

                <p className="text-sm text-muted-foreground">
                  {step === 'results'
                    ? 'You can leave this page. Your dashboard tells you when the scan has finished.'
                    : "Please don't close this page while processing is in progress."}
                </p>

                {step === 'results' && (
                  <>
                    <p className="text-sm text-muted-foreground">Taking you to your dashboard…</p>
                    <Button
                      onClick={() => navigate('/dashboard')}
                      className="w-full"
                      size="lg"
                    >
                      Go to dashboard
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {step === 'results' && currentJobId && selectedScanType !== 'backfill' && (
            <InvoiceResultsCard
              jobId={currentJobId}
              onBack={() => setStep('select-scan')}
              onHome={() => navigate('/dashboard')}
            />
          )}

          {step === 'connected' && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <div>
                  <CheckCircle className="w-8 h-8 text-primary" />
                </div>
                <CardTitle className="text-2xl">
                  {selectedScanType === 'forward' ? 'Forward scan is active' : 'Backlog scan complete'}
                </CardTitle>
                <CardDescription className="text-base">
                {selectedScanType === 'forward' 
                    ? 'Your email inbox is now linked. We\'ll automatically detect new invoices from your emails.'
                    : 'Your backlog scan has completed successfully.'}
              </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">Taking you to your dashboard…</p>
                <Button
                  onClick={() => navigate('/dashboard')}
                  className="w-full"
                  size="lg"
                >
                  Go to dashboard
                </Button>
              </CardContent>
            </Card>
          )}

          {step === 'failed' && (
            <Card className="shadow-card">
              <CardHeader className="space-y-3">
                <div>
                  {selectedScanType === 'backfill' ? (
                    <Hourglass className="w-8 h-8 text-warning" />
                  ) : (
                    <AlertCircle className="w-8 h-8 text-destructive" />
                  )}
                </div>
                {selectedScanType === 'backfill' ? (
                  <div>
                    <CardTitle className="text-2xl text-warning">Still processing</CardTitle>
                    <CardDescription className="text-base">
                      Looks like you have a lot of Backlog, please allow time for the scan to complete.
                    </CardDescription>
                  </div>
                ) : (
                  <div>
                    <CardTitle className="text-2xl text-destructive">Scan failed</CardTitle>
                    <CardDescription className="text-base">
                      We couldn't start the {selectedScanType === 'forward' ? 'forward' : 'backlog'} scan. 
                      Would you like to try again?
                    </CardDescription>
                  </div>
                )}
              </CardHeader>
              <CardContent className="space-y-3">
                {selectedScanType === 'backfill' ? (
                  <Button 
                    onClick={() => setStep('select-scan')}
                    variant="outline" 
                    className="w-full" 
                    size="lg"
                  >
                    Check back later
                  </Button>
                ) : (
                  <Button 
                    onClick={() => {
                      if (selectedScanType === 'forward') {
                        handleStartScan('forward');
                      } else {
                        setStep('select-scan');
                      }
                    }} 
                    className="w-full" 
                    size="lg"
                    variant="hero"
                  >
                    Try again
                  </Button>
                )}
                <Button 
                  onClick={() => setStep('select-scan')} 
                  variant="outline" 
                  className="w-full" 
                  size="lg"
                >
                  Choose a different scan type
                </Button>
                <Button 
                  onClick={() => navigate('/')} 
                  variant="ghost" 
                  className="w-full" 
                  size="sm"
                >
                  Return to home
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default DetectInvoices;
