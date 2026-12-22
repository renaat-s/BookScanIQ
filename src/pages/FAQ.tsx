import { Link } from "react-router-dom";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageHeader from "@/components/PageHeader";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Helmet } from "react-helmet-async";

// Move FAQ data outside component to prevent recreation on each render
const faqs = [
  {
    question: "Do I need a technical team to use this?",
    answer: "Not at all! BookScanIQ is designed for non-technical users. Simply create your account, link your Email and our AI will handle the rest. No coding, no complex setup, just straightforward automation that works out of the box."
  },
  {
    question: "What happens if the BookScanIQ can't identify my invoice's expenditure type?",
    answer: "If our AI can't identify the expenditure type of your invoice, you'll receive a notification on your dashboard. You can then manually review and categorize the invoice. Our smart algorithms learn from your corrections to improve future categorization accuracy."
  },
  {
    question: "How secure is my data?",
    answer: "Your financial data security is our top priority. We use bank-level encryption for all data in transit and at rest. Your invoice data is never sold or shared with third parties. We're GDPR compliant and host all data on secure EU/UK servers."
  },
  {
    question: "Can I integrate BookScanIQ with my accounting software?",
    answer: "Yes! BookScanIQ supports exports to popular accounting software platforms including Xero and QuickBooks. Our AI automation exports your resolved invoice data to Xero once it has successfully processed and verified it."
  },
  {
    question: "What file formats can I upload?",
    answer: "BookScanIQ accepts PDF and scanned documents. Our AI OCR technology can extract data from even poor-quality scans, mobile phone photos and embedded email data."
  },
  {
    question: "How does the AI extraction work?",
    answer: "Our AI Agent extracts key information from your invoices (vendor name, amount, date, reference numbers) and structures it automatically. It considers multiple factors including vendor variations and line items to produce clean, categorized data ready for export to your accounting software."
  },
  {
    question: "What happens to my data if I cancel?",
    answer: "You can export all your data at any time before canceling. After cancellation, your data is retained for 30 days (in case you change your mind), then permanently deleted from our servers. You maintain full ownership of your data throughout."
  }
];

const FAQ = () => {
  return (
    <div className="min-h-screen">
      <Helmet>
        <title>FAQ - BookScanIQ Frequently Asked Questions</title>
        <meta name="description" content="Find answers to common questions about BookScanIQ invoice automation. Learn about integrations, security, pricing, AI accuracy, and more." />
        <meta name="keywords" content="BookScanIQ FAQ, invoice automation questions, integrations, security questions, pricing" />
        <link rel="canonical" href="https://bookscaniq.com/faq" />
      </Helmet>
      <Header />
      <main>
        <PageHeader title="Frequently asked questions" />
        <section className="container mx-auto grid max-w-6xl gap-12 px-4 pb-20 sm:px-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-20 lg:pb-28">
          <Accordion type="single" collapsible className="border-t">
            {faqs.map((faq, index) => (
              <AccordionItem key={index} value={`item-${index}`}>
                <AccordionTrigger className="gap-6 py-5 text-left text-lg font-semibold leading-snug hover:text-primary hover:no-underline">
                  {faq.question}
                </AccordionTrigger>
                <AccordionContent className="max-w-[42em] pb-6 text-base text-muted-foreground">
                  {faq.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
          <aside>
            <h2 className="text-xl">Still have questions?</h2>
            <p className="mt-2 text-muted-foreground">
              Can't find the answer you're looking for? Reach out to our support team.
            </p>
            <Link to="/support" className="mt-4 inline-block font-medium text-primary underline-offset-4 hover:underline">
              Contact support
            </Link>
          </aside>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default FAQ;
