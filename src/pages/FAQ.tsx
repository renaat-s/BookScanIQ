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
    question: "What happens if BookScanIQ can't identify my invoice's expenditure type?",
    answer: "If our AI can't identify the expenditure type of your invoice, it's filed under Uncategorized in your Drive and Sheet, so nothing is lost. You can then review it and choose the category yourself."
  },
  {
    question: "How secure is my data?",
    answer: "Your connection to BookScanIQ is encrypted, our database is encrypted, and each account can only read its own records. Our database is in Ireland and our processing server is in London. We never sell your data. We do use other companies to run the service, including OpenAI and Anthropic to read documents, and our Privacy Policy lists them all."
  },
  {
    question: "Can I integrate BookScanIQ with my accounting software?",
    answer: "Yes! BookScanIQ supports exports to popular accounting software platforms including Xero and QuickBooks. Both are included in the Solo, Professional and Enterprise plans."
  },
  {
    question: "What file formats can I upload?",
    answer: "You can upload PDF, JPG, PNG and WEBP files. HEIC photos can be uploaded from an iPhone or in Safari. Scans also read invoices written in the body of an email. Clear scans and photos give the best results."
  },
  {
    question: "How does the AI extraction work?",
    answer: "Our AI Agent extracts key information from your invoices (vendor name, amount, date, reference numbers) and structures it automatically. AI can make mistakes, so check entries before you rely on them."
  },
  {
    question: "What happens to my data if I cancel?",
    answer: "You keep access until the end of the period you've paid for. Your data stays in your account until you delete it, which you can do in Settings at any time. Your documents and ledger are already in your own Google Drive and Sheets, so you keep them either way."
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
