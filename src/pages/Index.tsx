import Header from "@/components/Header";
import Hero from "@/components/Hero";
import LandingSections from "@/components/LandingSections";
import Footer from "@/components/Footer";
import { Helmet } from "react-helmet-async";

const Index = () => {
  const softwareJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "BookScanIQ",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    description:
      "BookScanIQ, Automate your bookkeeping. AI-powered invoice processing with Google Drive, Xero, and QuickBooks integration.",
    url: "https://bookscaniq.com/",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  };

  return (
    <div className="min-h-screen">
      <Helmet>
        <title>BookScanIQ - Automated Bookkeeping & AI Invoice Processing</title>
        <meta
          name="description"
          content="BookScanIQ, Automate your bookkeeping. AI-powered invoice processing with Google Drive, Xero, and QuickBooks integration."
        />
        <meta
          name="keywords"
          content="automated bookkeeping, invoice automation, AI invoice processing, Google Workspace, Xero, QuickBooks"
        />
        <link rel="canonical" href="https://bookscaniq.com/" />
        <script type="application/ld+json">
          {JSON.stringify(softwareJsonLd)}
        </script>
      </Helmet>
      <Header />
      <main>
        <Hero />
        <LandingSections />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
