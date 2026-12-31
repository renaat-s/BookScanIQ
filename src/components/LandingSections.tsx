import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { PLANS } from "@/lib/stripe-plans";
import { toast } from "sonner";
import AgentAssistSection from "@/components/AgentAssistSection";

const copies = [
  {
    paper: "",
    place: "Google Drive",
    title: "The original",
    body: "The file itself, saved to a BookScanIQ folder in your own Drive.",
  },
  {
    paper: "paper-canary",
    place: "Google Sheets",
    title: "The ledger entry",
    body: "Vendor, date, category, tax and total, added as a row in your bookkeeping sheet.",
  },
  {
    paper: "paper-pink",
    place: "Xero or QuickBooks",
    title: "The accounts copy",
    body: "Sent to your accounting software with the document attached. Included from the Solo plan.",
  },
];

const steps = [
  {
    title: "Sign in with Google",
    body: "BookScanIQ sets up a folder and a bookkeeping sheet in your account. You own both, and they stay with you if you leave.",
  },
  {
    title: "Choose how far back to look",
    body: "Scan the last 4, 8 or 12 weeks of email, then set a daily or weekly scan. Paper receipts can be photographed or uploaded.",
  },
  {
    title: "Check what it found",
    body: "Open the original beside the details. If something can't be read, it's marked Uncategorized so you can find it and fix it.",
  },
  {
    title: "Send it to your accounts",
    body: "Approved entries go to Xero or QuickBooks. You can also export everything as a spreadsheet.",
  },
];

const access = [
  {
    service: "Gmail",
    can: "Read messages to find invoices and receipts",
    limit: "Can't send, change or delete email",
  },
  {
    service: "Google Drive and Sheets",
    can: "Create and update its own files and folders",
    limit: "Can't see anything else in your Drive",
  },
  {
    service: "Xero and QuickBooks",
    can: "Add your invoices and receipts to your accounts",
    limit: "Only if you connect them. Disconnect in Settings",
  },
];

const wrap = "container mx-auto max-w-6xl px-4 sm:px-6";
const h2 = "text-3xl font-semibold leading-[1.1] sm:text-[2.75rem]";

/** Mock of one item in the review queue. Decorative, so not focusable. */
const ReviewExample = () => (
  <figure className="rounded-lg border bg-card p-5 shadow-elegant sm:p-7">
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-lg font-semibold">Larkfield Print Co.</p>
        <p className="text-sm text-muted-foreground">Invoice LP-2087, 4 Dec 2026</p>
      </div>
      <p className="text-lg font-semibold tabular-nums">£184.80</p>
    </div>
    <dl className="mt-5 divide-y border-y text-sm">
      {[["Category", "Marketing"], ["Tax", "£30.80"], ["Type", "Expense"]].map(([k, v]) => (
        <div key={k} className="flex justify-between py-2.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="font-medium tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
    <div className="mt-5 flex gap-3 text-sm font-medium" aria-hidden="true">
      <span className="rounded-md bg-primary px-4 py-2 text-primary-foreground">Approve</span>
      <span className="rounded-md border border-input px-4 py-2">Reject</span>
    </div>
    <figcaption className="sr-only">Example of an invoice waiting for approval in the review queue</figcaption>
  </figure>
);

const LandingSections = () => {
  const { user, signInWithGoogle } = useAuth();

  const handleSignIn = async () => {
    const { error } = await signInWithGoogle();
    if (error) toast.error("Sign in failed. Please try again.");
  };

  return (
    <>
      <section className={`${wrap} py-20 lg:py-28`}>
        <h2 className={h2}>One invoice, three copies.</h2>
        <p className="mt-4 max-w-[38em] text-lg text-muted-foreground">
          Like the paper pads with white, yellow and pink sheets, each document goes everywhere it needs to be.
        </p>
        <ol className="mt-12 grid gap-3 md:grid-cols-3 md:gap-0 md:pb-16">
          {copies.map((c, i) => (
            <li
              key={c.place}
              className={`paper ${c.paper} relative flex min-h-[15rem] flex-col rounded-sm border border-[hsl(var(--paper-ink)/0.12)] p-6 shadow-card sm:p-7 ${
                ["md:z-30", "md:z-20 md:-ml-2 md:translate-y-8", "md:z-10 md:-ml-2 md:translate-y-16"][i]
              }`}
            >
              <p className="text-2xl font-semibold leading-tight tracking-tight">{c.place}</p>
              <p className="mt-6 font-semibold">{c.title}</p>
              <p className="paper-soft mb-6 mt-1 max-w-[28em]">{c.body}</p>
              <p className="paper-soft mt-auto border-t border-dashed border-[hsl(var(--paper-ink)/0.35)] pt-3 text-sm">
                Copy {i + 1} of 3
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section id="how-it-works" className="border-y bg-card">
        <div className={`${wrap} grid gap-10 py-20 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-20 lg:py-28`}>
          <div>
            <h2 className={h2}>How it works</h2>
            <p className="mt-4 text-lg text-muted-foreground">No software to install and no code to write.</p>
          </div>
          <ol className="divide-y border-y">
            {steps.map((s, i) => (
              <li key={s.title} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 py-6 sm:grid-cols-[3rem_minmax(0,1fr)]">
                <span className="text-xl font-semibold leading-snug text-primary tabular-nums" aria-hidden="true">{i + 1}</span>
                <div>
                  <h3 className="text-xl leading-snug">{s.title}</h3>
                  <p className="mt-1.5 max-w-[38em] text-muted-foreground">{s.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <AgentAssistSection />

      <section className="border-y bg-card">
        <div className={`${wrap} grid items-center gap-12 py-20 lg:grid-cols-2 lg:gap-20 lg:py-28`}>
          <div>
            <h2 className={h2}>You have the last word.</h2>
            <p className="mt-5 max-w-[34em] text-lg text-muted-foreground">
              Turn on the review queue and new documents wait for you. Correct the category, approve or reject,
              and only what you approve goes to your accounting software.
            </p>
            <p className="mt-4 max-w-[34em] text-lg text-muted-foreground">
              The audit log keeps a record of activity, so you can look back later.
            </p>
          </div>
          <ReviewExample />
        </div>
      </section>

      <section>
        <div className={`${wrap} py-20 lg:py-28`}>
          <h2 className={h2}>What BookScanIQ can access</h2>
          <p className="mt-4 max-w-[38em] text-lg text-muted-foreground">
            You're connecting your email and your accounts, so here is exactly what that allows.
          </p>
          <div className="mt-10 border-t">
            {access.map((a) => (
              <div key={a.service} className="grid gap-1.5 border-b py-5 md:grid-cols-[16rem_1fr_1fr] md:gap-8">
                <h3 className="text-lg leading-snug tracking-normal">{a.service}</h3>
                <p>{a.can}</p>
                <p className="text-muted-foreground">{a.limit}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 font-medium">
            <Link to="/privacy" className="text-primary underline-offset-4 hover:underline">Privacy policy</Link>
            <Link to="/compliance" className="text-primary underline-offset-4 hover:underline">Security</Link>
          </p>
        </div>
      </section>

      <section className="border-t bg-card">
        <div className={`${wrap} grid gap-10 py-20 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-20 lg:py-28`}>
          <div>
            <h2 className={h2}>Priced by how much you scan</h2>
            <p className="mt-4 text-lg text-muted-foreground">No setup fees. Cancel anytime.</p>
            <Link
              to="/pricing"
              className="mt-6 inline-flex items-center gap-2 font-medium text-primary underline-offset-4 hover:underline"
            >
              Compare plans <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
          <ul className="divide-y border-y">
            {PLANS.map((p) => (
              <li key={p.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-6 py-5 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                <h3 className="text-xl">{p.name}</h3>
                <p className="order-3 col-span-2 text-muted-foreground sm:order-none sm:col-span-1">
                  {p.maxScans ? `Up to ${p.maxScans} scans a month` : "Unlimited scans"}
                  {p.hasAccountingIntegrations ? ", with Xero and QuickBooks" : ""}
                </p>
                <p className="tabular-nums"><span className="text-xl font-semibold">{p.monthlyPrice}</span> a month</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="paper paper-canary">
        <div className={`${wrap} flex flex-col items-start gap-8 py-16 lg:flex-row lg:items-center lg:justify-between lg:py-20`}>
          <div>
            <h2 className={h2}>Start with the last four weeks.</h2>
            <p className="paper-soft mt-3 max-w-[34em] text-lg">
              Sign in, pick a plan and see which invoices are sitting in your inbox.
            </p>
          </div>
          {user ? (
            <Button asChild size="lg" className="paper-button">
              <Link to="/dashboard">Open your dashboard</Link>
            </Button>
          ) : (
            <Button size="lg" className="paper-button" onClick={handleSignIn}>Sign in with Google</Button>
          )}
        </div>
      </section>
    </>
  );
};

export default LandingSections;
