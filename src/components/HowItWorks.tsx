import { Badge } from "@/components/ui/badge";

const steps = [
  {
    title: "Connect your email",
    description: "Link your email with BookScanIQ and it will look for the receipts in your inbox.",
  },
  {
    title: "Add paper receipts",
    description: "Upload a photo or scan of anything that didn't arrive by email.",
  },
  {
    title: "The data is extracted",
    description: "Vendor details, amounts, dates and line items are read from each document and structured for you.",
  },
  {
    title: "Weekly review",
    description: "Quick weekly prompts help clarify unclear expenses, so they can be categorized.",
    comingSoon: true,
  },
  {
    title: "Export to Xero or QuickBooks",
    description: "Verified invoice data is sent to your accounting software.",
  },
];

const HowItWorks = () => (
  <section id="how-it-works" className="container mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
    <div className="grid gap-10 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-20">
      <div>
        <h2 className="text-3xl font-semibold leading-[1.1] sm:text-[2.75rem]">From inbox to accounts</h2>
        <p className="mt-4 text-lg text-muted-foreground">Five steps, from collection to export.</p>
      </div>
      <ol className="divide-y border-y">
        {steps.map((s, i) => (
          <li key={s.title} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-4 py-6 sm:grid-cols-[3rem_minmax(0,1fr)]">
            <span className="text-xl font-semibold leading-snug tabular-nums text-primary" aria-hidden="true">
              {i + 1}
            </span>
            <div>
              <h3 className="flex flex-wrap items-center gap-3 text-xl leading-snug">
                {s.title}
                {s.comingSoon && <Badge variant="secondary">Coming soon</Badge>}
              </h3>
              <p className="mt-1.5 max-w-[38em] text-muted-foreground">{s.description}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
    <p className="mt-12 max-w-[44em] text-muted-foreground lg:ml-[25rem]">
      Integrated with <strong className="font-semibold text-foreground">Google Workspace</strong> for document
      management. Works with online banking platforms including{" "}
      <strong className="font-semibold text-foreground">Tide</strong> and{" "}
      <strong className="font-semibold text-foreground">Revolut</strong>.
    </p>
  </section>
);

export default HowItWorks;
