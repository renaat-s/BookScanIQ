import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Helmet } from "react-helmet-async";
import PageHeader from "@/components/PageHeader";
import { COMPANY, companyDetails, TERMS_DATE } from "@/lib/company";

const Terms = () => {
  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Terms of Service - BookScanIQ</title>
        <meta name="description" content="BookScanIQ Terms of Service: User agreements, subscription terms, AI accuracy disclaimers, and legal terms for using our invoice automation service." />
        <meta name="keywords" content="terms of service, user agreement, subscription terms, legal terms" />
        <link rel="canonical" href="https://bookscaniq.com/terms" />
      </Helmet>
      <Header />
      <main>
        <PageHeader title="Terms of Service">
          <p>Last updated: {TERMS_DATE}</p>
        </PageHeader>
        <div className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6 lg:pb-28">
              <article className="legal border-t pt-2">
                <h2>1. Agreement to Terms</h2>
                <p>
                  By accessing or using BookScanIQ ("Service"), you agree to be bound by these Terms of Service ("Terms"). If you do not agree to these Terms, please do not use the Service.
                </p>
                <p>
                  {COMPANY.statement} {companyDetails && `${companyDetails}. `}These Terms are an agreement between you and {COMPANY.legalName}
                </p>

                <h2>2. Service Description</h2>
                <p>
                  BookScanIQ is an automated invoice processing service that uses AI to find invoices and receipts, read their details, file them in your Google Drive and Sheets, and send entries to Xero or QuickBooks if you connect them.
                </p>

                <h2>3. User Accounts</h2>
                <h3>3.1 Account Creation</h3>
                <ul>
                  <li>You must provide accurate and complete information during registration</li>
                  <li>You are responsible for maintaining the confidentiality of your account credentials</li>
                  <li>You must be at least 18 years old to create an account</li>
                  <li>One person or business per account</li>
                </ul>

                <h3>3.2 Account Security</h3>
                <ul>
                  <li>You are responsible for all activities under your account</li>
                  <li>Notify us immediately of any unauthorized access</li>
                  <li>We are not liable for losses due to stolen or compromised credentials</li>
                </ul>

                <h2>4. Subscription and Payment</h2>
                <h3>4.1 Pricing and Billing</h3>
                <ul>
                  <li>Subscription fees are billed monthly or annually as selected</li>
                  <li>All fees are in US dollars. Any tax due is shown before you pay</li>
                  <li>We will give you at least 30 days' notice of a price change, and you can cancel before it applies</li>
                  <li><strong>Your plan renews automatically</strong> each month or year, at the price shown when you subscribed, and we charge your payment method until you cancel</li>
                </ul>

                <h3>4.2 Refunds</h3>
                <ul>
                  <li>If you are a consumer, you may have a legal right to cancel within 14 days of subscribing and get a refund, less the value of what you have used</li>
                  <li>Otherwise, unused subscription time is not refundable</li>
                  <li>Nothing here limits a refund the law gives you</li>
                </ul>

                <h3>4.3 Cancellation</h3>
                <ul>
                  <li>You may cancel at any time in Settings, under "Manage or cancel subscription"</li>
                  <li>You keep access until the end of the period you have paid for, and you are not charged again</li>
                  <li>Cancelling does not delete your data. Delete your account in Settings to remove it</li>
                  <li>Deleting your account cancels your subscription straight away</li>
                </ul>

                <h2>5. Acceptable Use</h2>
                <h3>5.1 You agree NOT to:</h3>
                <ul>
                  <li>Upload invoices or data you don't have rights to process</li>
                  <li>Use the Service for illegal activities or fraud</li>
                  <li>Attempt to reverse engineer, hack, or breach our security</li>
                  <li>Upload malware, viruses, or malicious code</li>
                  <li>Abuse, harass, or threaten our staff or other users</li>
                  <li>Scrape, crawl, or automatically collect data from the Service</li>
                  <li>Resell or redistribute access to the Service</li>
                </ul>

                <h3>5.2 Content Restrictions</h3>
                <ul>
                  <li>Do not upload invoices containing illegal content</li>
                  <li>We reserve the right to remove content that violates our policies</li>
                  <li>Repeated violations may result in account termination</li>
                </ul>

                <h2>6. Data and Intellectual Property</h2>
                <h3>6.1 Your Data</h3>
                <ul>
                  <li>You retain all rights to your invoice data and documents</li>
                  <li>You grant us a license to process your data to provide the Service</li>
                  <li>We do not claim ownership of your uploaded content</li>
                </ul>

                <h3>6.2 Our Intellectual Property</h3>
                <ul>
                  <li>BookScanIQ owns all rights to the Service, software, and algorithms</li>
                  <li>You may not copy, modify, or distribute our software</li>
                  <li>Our brand name, logo, and content are protected by intellectual property laws</li>
                </ul>

                <h2>7. Service Limitations and Disclaimer</h2>
                <h3>7.1 AI Accuracy Disclaimer</h3>
                <p>
                  <strong>IMPORTANT:</strong> While our AI strives for high accuracy, automated invoice processing may occasionally produce errors. This includes replies from our AI assistants, including AgentAssist, which cannot change these Terms, our prices or our policies.
                </p>
                <ul>
                  <li><strong>No Guarantee of Accuracy:</strong> We do not guarantee 100% accurate data extraction or categorization</li>
                  <li><strong>User Responsibility:</strong> You are responsible for reviewing and verifying all extracted data before making financial decisions</li>
                  <li><strong>Human Oversight Required:</strong> The Service is a tool to assist, not replace, human financial oversight</li>
                </ul>

                <h3>7.2 Service Availability</h3>
                <ul>
                  <li>We work to keep the Service available but cannot guarantee uninterrupted service</li>
                  <li>Scheduled maintenance will be announced in advance when possible</li>
                  <li>We are not liable for losses due to service downtime</li>
                </ul>

                <h3>7.3 Data Loss</h3>
                <ul>
                  <li>We keep backups for recovering from faults, but cannot promise that every record can be restored</li>
                  <li>You should maintain your own backups of critical data</li>
                  <li>We recommend exporting important data regularly</li>
                </ul>

                <h2>8. Limitation of Liability</h2>
                <p>
                  Nothing in these Terms limits liability that cannot be limited by law, including for death or personal injury caused by negligence, for fraud, or your rights as a consumer. <strong>Beyond that, to the maximum extent permitted by law:</strong>
                </p>
                <ul>
                  <li>We are not liable for any indirect, incidental, or consequential damages</li>
                  <li>Our total liability is limited to the amount you paid in the last 12 months</li>
                  <li>We are not responsible for errors in invoice data extraction or categorization</li>
                  <li>We are not liable for financial losses due to incorrect invoice processing</li>
                  <li>We are not responsible for late payments or missed payment deadlines</li>
                </ul>

                <h2>9. Third-Party Integrations</h2>
                <p>
                  The Service integrates with third-party platforms (Google Workspace, accounting software). We are not responsible for:
                </p>
                <ul>
                  <li>Third-party service downtime or changes</li>
                  <li>Data security on third-party platforms</li>
                  <li>Accuracy of data imported from third parties</li>
                </ul>

                <h2>10. Termination</h2>
                <h3>10.1 By You</h3>
                <ul>
                  <li>You may delete your account at any time in Settings</li>
                  <li>Your data is then handled as our <a href="/privacy">Privacy Policy</a> describes</li>
                </ul>

                <h3>10.2 By Us</h3>
                <p>We may suspend or terminate your account if:</p>
                <ul>
                  <li>You violate these Terms</li>
                  <li>Your payment fails and is not resolved within 7 days</li>
                  <li>You engage in fraudulent or illegal activity</li>
                  <li>We discontinue the Service (with 60 days' notice)</li>
                </ul>

                <h2>11. Indemnification</h2>
                <p>
                  You agree to indemnify and hold BookScanIQ harmless from any claims, losses, or damages arising from:
                </p>
                <ul>
                  <li>Your violation of these Terms</li>
                  <li>Your uploaded content or data</li>
                  <li>Your use of the Service in violation of applicable laws</li>
                  <li>Financial decisions made based on Service output</li>
                </ul>

                <h2>12. Changes to Terms</h2>
                <ul>
                  <li>We may update these Terms at any time</li>
                  <li>Material changes will be communicated via email or in-app notification</li>
                  <li>Continued use after changes constitutes acceptance</li>
                  <li>If you don't agree to new Terms, you must stop using the Service</li>
                </ul>

                <h2>13. Governing Law</h2>
                <p>
                  These Terms are governed by the laws of England and Wales. Disputes will be resolved in the courts of England and Wales. If you are a consumer living elsewhere, you keep the protection of your local law and may use your local courts.
                </p>

                <h2>14. Dispute Resolution</h2>
                <ul>
                  <li>Before legal action, we encourage informal resolution by contacting support</li>
                </ul>

                <h2>15. Severability</h2>
                <p>
                  If any provision of these Terms is found to be unenforceable, the remaining provisions will remain in full effect.
                </p>

                <h2>16. Entire Agreement</h2>
                <p>
                  These Terms, together with our Privacy Policy, constitute the entire agreement between you and BookScanIQ.
                </p>

                <h2>17. Contact Information</h2>
                <p>For questions about these Terms:</p>
                <ul>
                  <li><strong>Email:</strong> info@bookscaniq.com</li>
                  <li><strong>Support:</strong> info@bookscaniq.com</li>
                </ul>
              </article>
              <p className="mt-12 max-w-[44rem] rounded-lg border bg-card p-6 font-medium">
                By using BookScanIQ, you acknowledge that you have read, understood, and agree to be bound by these Terms of Service.
              </p>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Terms;
