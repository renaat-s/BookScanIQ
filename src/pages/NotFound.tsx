import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import PageHeader from "@/components/PageHeader";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="min-h-screen">
      <Header />
      <main>
        <PageHeader title="We can't find that page">
          <p>The link may be old, or the address may have a typo.</p>
          <Button asChild size="lg" className="mt-8">
            <Link to="/">Go to the home page</Link>
          </Button>
        </PageHeader>
      </main>
      <Footer />
    </div>
  );
};

export default NotFound;
