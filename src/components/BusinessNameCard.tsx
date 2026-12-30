import { type FormEvent, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";

/** Settings: the name on the user's own invoices, so a scan can tell a sale from a purchase. */
const BusinessNameCard = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const userId = user?.id;
  const [name, setName] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let current = true;
    void supabase.from("user_credentials").select("business_name").eq("user_id", userId).maybeSingle().then(({ data, error }) => {
      if (!current) return;
      if (error) {
        console.error("Couldn't load the business name", error);
        setFailed(true);
        return;
      }
      setSaved(data?.business_name ?? "");
      setName(data?.business_name ?? "");
    });
    return () => { current = false; };
  }, [userId]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!userId || busy) return;
    const next = name.replace(/\s+/g, " ").trim();
    setBusy(true);
    const { data, error } = await supabase.from("user_credentials").update({ business_name: next || null }).eq("user_id", userId).select("user_id");
    setBusy(false);
    if (error || !data?.length) {
      if (error) console.error("Couldn't save the business name", error);
      toast({ title: "Not saved", description: error ? "Please try again." : "Connect Google first, then save your business name.", variant: "destructive" });
      return;
    }
    setSaved(next);
    setName(next);
    toast(next
      ? { title: "Business name saved", description: `From the next scan, invoices from ${next} are recorded as income.` }
      : { title: "Business name removed" });
  };

  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="text-lg">Your business</CardTitle>
        <CardDescription>So invoices you send to customers are recorded as income, not as expenses.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="space-y-2">
          <Label htmlFor="business-name">Business name</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input id="business-name" value={name} maxLength={100} autoComplete="organization" disabled={saved === null || busy} aria-describedby="business-name-help" onChange={(e) => setName(e.target.value)} />
            {/* Stays readable while there is nothing to save. */}
            <Button type="submit" variant={name.trim() === (saved ?? "") ? "outline" : "default"} className="disabled:opacity-100" disabled={saved === null || busy || name.trim() === saved}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </div>
          <p id="business-name-help" className="text-sm text-muted-foreground">
            {failed ? "This couldn't be loaded. Please refresh the page." : "Write it as it appears at the top of your invoices. Endings such as Ltd don't matter."}
          </p>
        </form>
      </CardContent>
    </Card>
  );
};

export default BusinessNameCard;
