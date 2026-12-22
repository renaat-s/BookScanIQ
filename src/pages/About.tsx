import { ArrowUpRight } from "lucide-react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageHeader from "@/components/PageHeader";
import { Helmet } from "react-helmet-async";
import nanocloneImage from "@/assets/nanoclone-systems.png";

const About = () => (
  <div className="min-h-screen">
    <Helmet>
      <title>About BookScanIQ - Our Story & Mission</title>
      <meta name="description" content="Learn about BookScanIQ - built by an indie developer to solve real small business invoice management challenges. Discover our mission and values." />
      <meta name="keywords" content="about BookScanIQ, invoice automation story, small business solutions, indie developer" />
      <link rel="canonical" href="https://bookscaniq.com/about" />
    </Helmet>
    <Header />
    <main>
      <PageHeader title="About us" />
      <section className="container mx-auto grid max-w-6xl items-start gap-12 px-4 pb-20 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-16 lg:pb-28">
        <div className="space-y-5 text-lg">
          <p>
            Nanoclone Systems builds AI automation tools for real business workflows. Our flagship product, BookScanIQ,
            automates invoice and receipt processing from email through to Xero and QuickBooks, turning a manual weekly
            chore into an automated pipeline.
          </p>
          <p className="text-muted-foreground">
            We focus on practical, secure integrations that deliver measurable time savings, not abstract promises.
          </p>
        </div>
        <a
          href="https://nanoclone.systems"
          target="_blank"
          rel="noopener noreferrer"
          className="group block rounded-lg"
        >
          <img
            src={nanocloneImage}
            alt="The NANOCLONE Systems website"
            width={1880}
            height={906}
            className="h-auto w-full rounded-lg border"
          />
          <span className="mt-4 inline-flex items-center gap-1.5 font-medium text-primary underline-offset-4 group-hover:underline">
            Visit nanoclone.systems <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </a>
      </section>
    </main>
    <Footer />
  </div>
);

export default About;
