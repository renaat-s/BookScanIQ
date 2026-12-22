import Header from "@/components/Header";
import Footer from "@/components/Footer";
import Features from "@/components/Features";
import HowItWorks from "@/components/HowItWorks";
import PageHeader from "@/components/PageHeader";
import { Helmet } from "react-helmet-async";

const AboutBookScanIQ = () => (
  <div className="min-h-screen">
    <Helmet>
      <title>About BookScanIQ - What It Is & How It Works</title>
      <meta
        name="description"
        content="Learn what BookScanIQ is and how the platform automates invoice capture, parsing, and bookkeeping with AI."
      />
      <link rel="canonical" href="https://bookscaniq.com/about-invoiceiq" />
    </Helmet>
    <Header />
    <main>
      <PageHeader title="About BookScanIQ">
        <p>
          BookScanIQ finds the invoices and receipts in your email, reads them, and files them in your Google Drive,
          your bookkeeping sheet and your accounting software.
        </p>
      </PageHeader>
      <Features />
      <HowItWorks />
    </main>
    <Footer />
  </div>
);

export default AboutBookScanIQ;
