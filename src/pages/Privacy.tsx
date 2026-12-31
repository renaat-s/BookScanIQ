import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Helmet } from "react-helmet-async";
import PageHeader from "@/components/PageHeader";
import { COMPANY, companyDetails, TERMS_DATE } from "@/lib/company";

const Privacy = () => {
  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Privacy Policy - BookScanIQ</title>
        <meta name="description" content="BookScanIQ Privacy Policy: What we collect, how AI is used, who receives your data, and how to delete it." />
        <meta name="keywords" content="privacy policy, data protection, GDPR, invoice data privacy" />
        <link rel="canonical" href="https://bookscaniq.com/privacy" />
      </Helmet>
      <Header />
      <main>
        <PageHeader title="Privacy Policy">
          <p>Last updated: {TERMS_DATE}</p>
        </PageHeader>
        <div className="container mx-auto max-w-6xl px-4 pb-20 sm:px-6 lg:pb-28">
              <article className="legal border-t pt-2">
                <h2>1. Who we are</h2>
                <p>
                  {COMPANY.statement} {companyDetails && `${companyDetails}. `}In this policy, "we" and "us" mean {COMPANY.legalName}, which is
                  responsible for your personal data. Contact us at <a href="mailto:info@bookscaniq.com">info@bookscaniq.com</a>.
                </p>

                <h2>2. What we collect</h2>
                <ul>
                  <li><strong>Your account:</strong> your name, email address and profile picture from Google, your settings, and when you agreed to our terms and confirmed you are 18 or over.</li>
                  <li><strong>Connections:</strong> the access keys Google, Xero and QuickBooks give us when you connect them. We never see or store your passwords for those services.</li>
                  <li><strong>Documents:</strong> invoices and receipts found in your Gmail or uploaded by you, and what we read from them: vendor, dates, amounts, tax, invoice number and category.</li>
                  <li><strong>AgentAssist, if you turn it on:</strong> what was read from each document, short quotes showing where, the results of our checks, who sent it, the last four characters of any bank account it asks you to pay with a scrambled code for noticing changes, your answers to its questions, whether each entry we sent still matches what is in your Xero or QuickBooks, and the supplier, date and amount of spending there that has no receipt. When you ask us to find a receipt, we search your Gmail for that supplier and amount, and attach only the file you choose.</li>
                  <li><strong>Activity:</strong> your scans, exports, review decisions and an activity log.</li>
                  <li><strong>Subscription:</strong> your plan and its status. Stripe takes your payment, so we never receive your full card number.</li>
                  <li><strong>Messages:</strong> support requests, feedback, and what you type to our AI assistants. With feedback we also store the page you were on and your browser type.</li>
                  <li><strong>Technical data:</strong> IP address and request records, used to run the service, limit spam and keep it secure.</li>
                </ul>
                <p>We do not use analytics trackers, advertising trackers or session recording, and we do not collect face, fingerprint or voice data.</p>

                <h2>3. How we use it and our legal reasons</h2>
                <ul>
                  <li><strong>To provide the service you signed up for (contract):</strong> finding, reading and filing documents, sending entries to your accounting software, billing and support.</li>
                  <li><strong>Because we have a legitimate interest:</strong> keeping the service secure, preventing misuse, fixing faults and improving the product from your feedback.</li>
                  <li><strong>Because the law requires it:</strong> keeping payment and tax records.</li>
                  <li><strong>With your consent:</strong> access to your Gmail and Drive, which you can withdraw at any time, and any marketing email. Every marketing email has an unsubscribe link.</li>
                </ul>

                <h2>4. Google API Services & OAuth Scopes</h2>
                <p>
                  When you sign in with Google, BookScanIQ requests the following Google OAuth scopes. Each scope is used solely for the purpose described below, and BookScanIQ's use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.
                </p>
                <ul>
                  <li><strong>gmail.readonly</strong> (<code>https://www.googleapis.com/auth/gmail.readonly</code>), Used to scan your inbox for invoice and receipt emails during the scans you start and any scheduled scans you turn on. We only read messages to identify and extract invoice data; we never modify, delete, or send email on your behalf using this scope.</li>
                  <li><strong>drive.file</strong> (<code>https://www.googleapis.com/auth/drive.file</code>), Used to create and manage invoice files and folders that BookScanIQ creates in your Google Drive. BookScanIQ cannot access any other files in your Drive. BookScanIQ uses the same scope to create and write to your personal transaction ledger spreadsheet.</li>
                </ul>
                <p>
                  We do not use Google user data for advertising, do not sell it, and do not use it to train general AI models. We send it to an AI provider only to read the documents we find for you (see section 5). We do not allow humans to read it except (a) with your explicit consent, (b) for security investigations, or (c) to comply with applicable law. You may revoke BookScanIQ's access at any time from your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account permissions page</a> or by using the "Disconnect Google" option on your <a href="/settings">Settings page</a>.
                </p>

                <h2>5. How we use AI</h2>
                <ul>
                  <li><strong>Reading documents:</strong> the text of an invoice or receipt is sent to OpenAI, which picks out details such as the vendor, date, amount and category. When you upload a photo, the photo itself is sent.</li>
                  <li><strong>AgentAssist:</strong> if you turn it on, the text of each document, or the photo itself if you uploaded one, is also sent to Anthropic, whose AI reads it a second time so we can compare the two readings and ask you when they differ.</li>
                  <li><strong>AI assistants:</strong> what you type, and the entries or documents you ask about, are sent to Google Gemini to write a reply.</li>
                </ul>
                <p>
                  AI can make mistakes, so check entries before relying on them. We do not use your documents to train AI models. We do not make decisions
                  with legal or similarly serious effects about you using AI alone. Please do not type sensitive personal details, such as
                  health information, into an assistant.
                </p>

                <h2>6. Who receives your data</h2>
                <p>We do not sell or rent your data. We share only what each of these needs to do its job:</p>
                <ul>
                  <li><strong>Supabase:</strong> our database and sign-in, stored in Ireland</li>
                  <li><strong>Oracle Cloud:</strong> our document-processing server, in London</li>
                  <li><strong>Render:</strong> hosts this website</li>
                  <li><strong>OpenAI:</strong> reads the text of your documents, and the photos you upload</li>
                  <li><strong>Anthropic:</strong> reads the text of your documents, and the photos you upload, a second time, only if you turn on AgentAssist</li>
                  <li><strong>Google:</strong> sign-in, Gmail, Drive, Sheets, and Gemini for our AI assistants</li>
                  <li><strong>Stripe:</strong> payments and subscriptions</li>
                  <li><strong>Resend:</strong> delivers support and feedback messages to us</li>
                  <li><strong>Xero and QuickBooks (Intuit):</strong> receive your entries and attached documents, only if you connect them</li>
                </ul>
                <p>We may also share data when the law requires it, or with a buyer if the business is sold, in which case this policy continues to protect it.</p>

                <h2>7. Where your data goes</h2>
                <p>
                  Our database is in Ireland and our processing server is in the UK. Some providers above, including OpenAI, Anthropic, Google, Stripe, Render,
                  Resend and Intuit, may process data in the United States or other countries. Where the law requires it, those transfers rely on the
                  safeguards in our agreements with them, such as standard contractual clauses.
                </p>

                <h2>8. Security</h2>
                <ul>
                  <li>Your browser's connection to BookScanIQ is encrypted, as are our connections to our document-processing server, Google, Xero, QuickBooks, OpenAI, Anthropic and Stripe</li>
                  <li>Our database is encrypted at rest, and each account can only read its own records</li>
                  <li>Sign-in is through Google, so two-step verification on your Google account protects BookScanIQ too</li>
                </ul>
                <p>No system is perfectly secure. If a breach puts you at risk, we will tell you and the regulator as the law requires.</p>

                <h2>9. How long we keep it</h2>
                <ul>
                  <li><strong>Account data:</strong> until you delete your account. Cancelling a subscription does not delete your data.</li>
                  <li><strong>After you delete your account:</strong> it is removed from our live database straight away. Backup copies are deleted within 90 days.</li>
                  <li><strong>Processing records on our server:</strong> these can include document contents. We keep them for 3 days so we can trace faults, and then they are deleted automatically, whether or not you delete your account.</li>
                  <li><strong>Payment and tax records, and support emails:</strong> as long as the law requires or as long as needed to deal with your request.</li>
                </ul>

                <h2>10. Deleting your data</h2>
                <ul>
                  <li><strong>In the app:</strong> go to <a href="/settings">Settings</a> and choose "Delete my account and data". This also cancels your subscription and ends our access to Google, Xero and QuickBooks.</li>
                  <li><strong>Disconnect Google only:</strong> choose "Disconnect Google" in <a href="/settings">Settings</a>, or use your <a href="https://myaccount.google.com/permissions" target="_blank" rel="noopener noreferrer">Google Account permissions page</a>.</li>
                  <li><strong>By email:</strong> write to <a href="mailto:info@bookscaniq.com">info@bookscaniq.com</a> from your account email. We will act within one month.</li>
                </ul>
                <p>Files in your own Google Drive and Sheets, and entries already in Xero or QuickBooks, belong to you and are not deleted by us.</p>

                <h2>11. Your rights</h2>
                <p>
                  You can ask for a copy of your data, have it corrected, deleted or moved, limit or object to how we use it, and withdraw consent at any
                  time. Email <a href="mailto:info@bookscaniq.com">info@bookscaniq.com</a> and we will reply within one month, free of charge. In the UK you can also complain to
                  the <a href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noopener noreferrer">Information Commissioner's Office</a>, and in the EU to your local data protection authority.
                </p>

                <h2>12. Cookies and browser storage</h2>
                <p>
                  We use only storage the site needs: it keeps you signed in and remembers choices such as dark mode. There are no analytics or advertising
                  cookies, so there is no cookie banner. Stripe and Google use their own cookies on their pages.
                </p>

                <h2>13. Children</h2>
                <p>
                  BookScanIQ is only for people aged 18 or over, and we ask you to confirm this when you sign up. If you believe a child has
                  given us data, email us and we will delete it.
                </p>

                <h2>14. Changes to this policy</h2>
                <p>If we make an important change, we will tell you in the app or by email before it applies, and ask you to agree again where needed.</p>
              </article>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default Privacy;
