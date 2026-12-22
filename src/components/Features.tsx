import { Badge } from "@/components/ui/badge";

const features = [
  {
    title: "Automated email collection",
    description:
      "BookScanIQ collects receipts from your email inbox, extracts the data and sends it into the main workflow.",
  },
  {
    title: "Automatic parsing and categorization",
    description:
      "AI extracts and categorizes the invoice data: vendor details, amounts, dates and line items.",
  },
  {
    title: "Photo upload and conversion",
    description: "Upload a photo of a receipt and BookScanIQ converts it to structured invoice data.",
  },
  {
    title: "Xero and QuickBooks integration",
    description: "Verified receipt data is sent to Xero and QuickBooks for final verification.",
  },
  {
    title: "Weekly clarification",
    description:
      "At the end of the week, BookScanIQ asks you about receipts whose category couldn't be determined, then resolves them.",
    comingSoon: true,
  },
];

const Features = () => (
  <section id="features" className="border-y bg-card">
    <div className="container mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-20 lg:py-24">
      <h2 className="text-3xl font-semibold leading-[1.1] sm:text-[2.75rem]">What it does</h2>
      <dl className="divide-y border-y">
        {features.map((f) => (
          <div key={f.title} className="py-6">
            <dt className="flex flex-wrap items-center gap-3 text-xl font-semibold leading-snug">
              {f.title}
              {f.comingSoon && <Badge variant="secondary">Coming soon</Badge>}
            </dt>
            <dd className="mt-1.5 max-w-[38em] text-muted-foreground">{f.description}</dd>
          </div>
        ))}
      </dl>
    </div>
  </section>
);

export default Features;
