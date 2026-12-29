import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageHeader from "@/components/PageHeader";
import { Helmet } from "react-helmet-async";

const sections = [
  {
    title: "Encryption",
    intro: "Your browser's connection to BookScanIQ is encrypted, and so is our database.",
    points: [
      "Encrypted connections (TLS) to Google, Xero, QuickBooks, OpenAI, Anthropic and Stripe",
      "AES-256 encryption at rest for our database",
      "Card payments are taken by Stripe, so we never receive your full card number",
    ],
  },
  {
    title: "Access",
    intro: "Each account can only read its own records, and this is enforced in the database itself.",
    points: [
      "You sign in with Google, so we never hold a password for you",
      "Two-step verification on your Google account protects BookScanIQ too",
      "Connection keys for Google, Xero and QuickBooks are never sent to your browser",
    ],
  },
  {
    title: "Your data rights",
    intro: "We handle personal data under UK and EU data protection law, and you stay in control of it.",
    points: [
      "Ask for a copy of your data, or have it corrected",
      "Delete your account and data yourself, in Settings",
      "Your documents stay in your own Google Drive, and your ledger in your own Google Sheet",
      "We never sell your data or use it for advertising",
    ],
  },
  {
    title: "Hosting and providers",
    intro: "Our database is in Ireland and our document-processing server is in London.",
    points: [
      "Document text, and any photo you upload, is read by OpenAI, which may process it in the United States",
      "If you turn on AgentAssist, Anthropic also reads the document text and any photo you upload, as a second check",
      "Our AI assistants use Google Gemini",
      "The Privacy Policy lists every provider and what each one receives",
    ],
  },
  {
    title: "Keeping and deleting data",
    intro: "We keep your data until you delete your account. Cancelling a subscription does not delete it.",
    points: [
      "Deleting your account removes your records from our live database straight away",
      "Backup copies are deleted within 90 days",
      "Deleting your account also cancels your subscription",
    ],
  },
];

const Compliance = () => {
  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Security & Compliance - BookScanIQ Data Protection</title>
        <meta name="description" content="How BookScanIQ protects your financial documents: encryption, access, hosting, AI providers and deletion." />
        <meta name="keywords" content="invoice security, GDPR compliance, data encryption, financial data protection, secure invoice processing" />
        <link rel="canonical" href="https://bookscaniq.com/compliance" />
      </Helmet>
      <Header />
      <main>
        <PageHeader title="Security and data protection" />
        <section className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6 lg:pb-28">
          <div className="border-t">
            {sections.map(({ title, intro, points }) => (
              <article key={title} className="grid gap-4 border-b py-10 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-20">
                <h2 className="text-2xl leading-tight">{title}</h2>
                <div className="max-w-[42em]">
                  <p className="text-lg">{intro}</p>
                  <ul className="mt-5 list-disc space-y-2 pl-5 text-muted-foreground marker:text-primary">
                    {points.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
          <div className="mt-12 max-w-[42em] lg:ml-[25rem]">
            <h2 className="text-xl">Questions about our security?</h2>
            <p className="mt-2 text-muted-foreground">
              Ask us anything about how your data is handled.
            </p>
            <a
              href="mailto:info@bookscaniq.com"
              className="mt-4 inline-block font-medium text-primary underline-offset-4 hover:underline"
            >
              Email info@bookscaniq.com
            </a>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Compliance;
