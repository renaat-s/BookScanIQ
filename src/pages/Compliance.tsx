import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageHeader from "@/components/PageHeader";
import { Helmet } from "react-helmet-async";

const sections = [
  {
    title: "Encryption",
    intro:
      "All data is encrypted both in transit and at rest using industry-standard AES-256 encryption. Your invoice data, bank statements, and financial information are secured with the same level of encryption used by major financial institutions.",
    points: [
      "TLS 1.3 encryption for all data in transit",
      "AES-256 encryption for data at rest",
      "Encrypted database backups",
      "Secure API key management with n8n encryption",
    ],
  },
  {
    title: "GDPR Compliance",
    intro: "BookScanIQ is fully GDPR compliant. We respect your privacy and give you complete control over your data.",
    points: [
      "Right to access your data at any time",
      "Right to deletion, we permanently delete your data upon request",
      "Data portability, export all your data in standard formats",
      "Transparent data processing practices",
      "Data Processing Agreements available for enterprise customers",
    ],
  },
  {
    title: "Data Privacy",
    intro: "Your invoice data belongs to you, and only you.",
    points: [
      "No data selling: We will never sell or share your invoice data with third parties",
      "No advertising: Your data is not used for targeted advertising",
      "Minimal data collection: We only collect what's necessary to provide the service",
      "Anonymized analytics: Usage statistics are fully anonymized",
    ],
  },
  {
    title: "Infrastructure & Hosting",
    intro: "Your data is hosted on secure, GDPR-compliant servers located in the EU and UK.",
    points: [
      "Self-hosted Docker infrastructure: Complete control over data location",
      "EU/UK data centers: All data stored within GDPR jurisdiction",
      "Regular security audits: Infrastructure is regularly tested and updated",
      "Automated backups: Daily encrypted backups with 30-day retention",
    ],
  },
  {
    title: "Data Retention",
    intro: "We only keep your data as long as you need it.",
    points: [
      "Active data retained while your subscription is active",
      "30-day grace period after cancellation (in case you change your mind)",
      "Permanent deletion after 30 days of cancellation",
      "Immediate deletion available upon request",
    ],
  },
];

const Compliance = () => {
  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Security & Compliance - BookScanIQ Data Protection</title>
        <meta name="description" content="BookScanIQ security measures: AES-256 encryption, GDPR compliance, EU/UK data hosting, and enterprise-grade data protection for your financial information." />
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
              We're happy to provide additional security documentation or answer specific questions about our compliance measures.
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
