import { Link } from "react-router-dom";
import logoImage from "@/assets/InvoiceIQ_Logo.png";
import nanocloneLogo from "@/assets/nanoclone-logo.png";
import { COMPANY, companyDetails } from "@/lib/company";

const groups = [
  {
    title: "Product",
    links: [
      { to: "/about-invoiceiq", label: "The solution" },
      { to: "/pricing", label: "Pricing" },
      { to: "/faq", label: "FAQ" },
    ],
  },
  {
    title: "Company",
    links: [
      { to: "/about", label: "About" },
      { to: "/support", label: "Support" },
      { to: "/compliance", label: "Security" },
    ],
  },
  {
    title: "Legal",
    links: [
      { to: "/privacy", label: "Privacy policy" },
      { to: "/terms", label: "Terms of service" },
      { to: "/eula", label: "EULA" },
    ],
  },
];

const Footer = () => (
  <footer className="border-t bg-background">
    <div className="container mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_auto] md:gap-20">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5">
            <img src={logoImage} alt="" className="h-8 w-8 rounded-md" />
            <span className="text-lg font-semibold tracking-tight">BookScanIQ</span>
          </Link>
          <p className="mt-4">
            <a href="mailto:info@bookscaniq.com" className="text-primary underline-offset-4 hover:underline">
              info@bookscaniq.com
            </a>
          </p>
        </div>
        <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-8 sm:grid-cols-3 sm:gap-x-16">
          {groups.map((g) => (
            <div key={g.title}>
              <p className="text-sm text-muted-foreground">{g.title}</p>
              <ul className="mt-2">
                {g.links.map((l) => (
                  <li key={l.to}>
                    <Link to={l.to} className="inline-block py-1.5 underline-offset-4 hover:underline">{l.label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <div className="mt-10 flex flex-col gap-4 border-t pt-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p>© {new Date().getFullYear()} BookScanIQ. All rights reserved.</p>
          <p>{COMPANY.statement}</p>
          {companyDetails && <p>{companyDetails}</p>}
        </div>
        <p className="flex items-center gap-3">
          Developed by
          <img src={nanocloneLogo} alt="NANOCLONE Systems" className="h-9 w-auto rounded-sm bg-[hsl(236_38%_14%)] object-contain px-2 py-1" />
        </p>
      </div>
    </div>
  </footer>
);

export default Footer;
