import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Helmet } from "react-helmet-async";
import { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import PageHeader from "@/components/PageHeader";

const supportTopics = [
  { value: "general", label: "General Inquiry" },
  { value: "technical", label: "Technical Support" },
  { value: "billing", label: "Billing & Subscription" },
  { value: "integration", label: "Integration Help (Xero/QuickBooks)" },
  { value: "feature", label: "Feature Request" },
];

const Support = () => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    topic: "",
    subject: "",
    message: "",
    website: "", // hidden field: only bots fill it in
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!formData.name.trim() || !formData.email.trim() || !formData.topic || !formData.message.trim()) {
      toast.error("Please fill in all required fields");
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(formData.email)) {
      toast.error("Please enter a valid email address");
      return;
    }

    setIsSubmitting(true);
    try {
      const { data, error } = await supabase.functions.invoke("contact-support", { body: formData });
      if (error || !data?.ok) throw error ?? new Error("not sent");
      toast.success("Your message has been sent! We'll get back to you within 24 hours.");
      setFormData({ name: "", email: "", topic: "", subject: "", message: "", website: "" });
    } catch (err) {
      console.error("Support form error:", err);
      toast.error("Your message wasn't sent. Please email info@bookscaniq.com instead.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <Helmet>
        <title>Support & Contact - BookScanIQ</title>
        <meta name="description" content="Get help with BookScanIQ. Contact our support team for technical assistance, billing questions, or integration support." />
        <meta name="keywords" content="BookScanIQ support, contact, help, technical support, customer service" />
        <link rel="canonical" href="https://bookscaniq.com/support" />
      </Helmet>
      <Header />
      <main>
        <PageHeader title="How can we help?">
          <p>Fill out the form below and we'll get back to you within 24 hours.</p>
        </PageHeader>
        <section className="container mx-auto grid max-w-6xl gap-12 px-4 pb-20 sm:px-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-20 lg:pb-28">
          <div className="rounded-lg border bg-card p-6 shadow-card sm:p-8">
                    <form onSubmit={handleSubmit} className="space-y-6">
                      <input
                        type="text"
                        name="website"
                        className="hidden"
                        tabIndex={-1}
                        autoComplete="off"
                        aria-hidden="true"
                        value={formData.website}
                        onChange={(e) => setFormData({ ...formData, website: e.target.value })}
                      />
                      <div className="grid md:grid-cols-2 gap-6">
                        <div className="space-y-2">
                          <Label htmlFor="name">Full Name *</Label>
                          <Input
                            id="name"
                            value={formData.name}
                            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                                        required
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="email">Email Address *</Label>
                          <Input
                            id="email"
                            type="email"
                            value={formData.email}
                            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            placeholder="you@company.com"
                            required
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="topic">Topic *</Label>
                        <Select
                          value={formData.topic}
                          onValueChange={(value) => setFormData({ ...formData, topic: value })}
                        >
                          <SelectTrigger id="topic">
                            <SelectValue placeholder="Select a topic" />
                          </SelectTrigger>
                          <SelectContent>
                            {supportTopics.map((topic) => (
                              <SelectItem key={topic.value} value={topic.value}>
                                {topic.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="subject">Subject</Label>
                        <Input
                          id="subject"
                          value={formData.subject}
                          onChange={(e) => setFormData({ ...formData, subject: e.target.value })}
                          placeholder="Brief description of your inquiry"
                        />
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="message">Message *</Label>
                        <Textarea
                          id="message"
                          value={formData.message}
                          onChange={(e) => setFormData({ ...formData, message: e.target.value })}
                          placeholder="Please describe your issue or question in detail..."
                          rows={6}
                          required
                        />
                      </div>

                      <Button
                        type="submit"
                        className="w-full sm:w-auto"
                        size="lg"
                        disabled={isSubmitting}
                      >
                        {isSubmitting ? "Sending..." : "Send message"}
                      </Button>

                      <p className="text-sm text-muted-foreground">
                        By submitting this form, you agree to our{" "}
                        <a href="/privacy" className="underline hover:text-primary">Privacy Policy</a>
                        {" "}and{" "}
                        <a href="/terms" className="underline hover:text-primary">Terms of Service</a>.
                      </p>
                    </form>
          </div>
          <aside className="divide-y border-y lg:self-start">
            <div className="py-6">
              <h2 className="text-lg">Email us</h2>
              <p className="mt-1 text-muted-foreground">For general inquiries and support</p>
              <a href="mailto:info@bookscaniq.com" className="mt-2 inline-block font-medium text-primary underline-offset-4 hover:underline">
                info@bookscaniq.com
              </a>
            </div>
            <div className="py-6">
              <h2 className="text-lg">FAQ</h2>
              <p className="mt-1 text-muted-foreground">Find answers to common questions</p>
              <a href="/faq" className="mt-2 inline-block font-medium text-primary underline-offset-4 hover:underline">
                Read the FAQ
              </a>
            </div>
            <div className="py-6">
              <h2 className="text-lg">Priority support</h2>
              <p className="mt-1 text-muted-foreground">
                Enterprise customers receive priority response within 4 hours. Included in the Enterprise plan.
              </p>
            </div>
          </aside>
        </section>
      </main>
      <Footer />
    </div>
  );
};

export default Support;
