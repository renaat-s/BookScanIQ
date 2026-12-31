import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Helmet } from "react-helmet-async";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { useExportCheck } from "@/hooks/useExportCheck";
import { useExportIssues } from "@/hooks/useExportIssues";
import { useMissingReceipts } from "@/hooks/useMissingReceipts";
import { useAuth } from "@/contexts/AuthContext";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle,
} from "@/components/ui/sheet";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ChartContainer } from "@/components/ui/chart";
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Tooltip as RTooltip } from "recharts";
import { ArrowUpDown, ExternalLink, Loader2, Receipt, Wallet, Download, ScanLine, Upload, RefreshCw, ArrowUpRight, ArrowDownRight, Plug } from "lucide-react";
import WorkspacesTab from "@/components/WorkspacesTab";
import AuditLogTab from "@/components/AuditLogTab";
// Charts (recharts) are heavy, so the Analytics tab loads on demand.
const AnalyticsTab = lazy(() => import("@/components/analytics/AnalyticsTab"));
import { AgentBriefing, AgentLanes } from "@/components/agent/AgentLanes";
import ScanStatus from "@/components/ScanStatus";
import SavingsWidget from "@/components/SavingsWidget";
import TipsCard from "@/components/TipsCard";
import { useDirectoryGuard } from "@/hooks/useDirectoryGuard";
import { useLowCogMode } from "@/contexts/LowCogModeContext";
import { CheckCircle2, AlertCircle, XCircle } from "lucide-react";
import { useAlerts } from "@/hooks/useAlerts";
import { canUseAdvancedAnalytics } from "@/lib/stripe-plans";
import { fetchAll } from "@/lib/fetch-all";
import { Amounts, CurrencyPicker, OriginalAmount, type Amount } from "@/components/CurrencyAmounts";
import { useConvertTo } from "@/hooks/useConvertTo";
import { amountsOf, currencyWords, dominantCurrency, formatMoney as formatCurrency, makeAxisFormatter, shownIn, statedCurrency, totalsByCurrency } from "@/lib/currency";
import { LEDGER_UPDATED } from "@/lib/ledger-refresh";
import { sheetAmount } from "../../supabase/functions/_shared/export-rules";
const AlertsTab = lazy(() => import("@/components/alerts/AlertsTab"));
const ExportCheck = lazy(() =>
  import("@/components/review/ExportCheck").then((m) => ({ default: m.ExportCheck })),
);
const MonthPack = lazy(() =>
  import("@/components/review/MonthPack").then((m) => ({ default: m.MonthPack })),
);
const MissingReceipts = lazy(() =>
  import("@/components/review/MissingReceipts").then((m) => ({ default: m.MissingReceipts })),
);
const ExportIssues = lazy(() =>
  import("@/components/review/ExportIssues").then((m) => ({ default: m.ExportIssues })),
);
const ReviewQueueTab = lazy(() => import("@/components/review/ReviewQueueTab"));

/** This month's rows in the sheet. The server sends each one's currency, so nothing is added across currencies. */
interface LiveStats {
  totalDocuments: number;
  /** Null when the sheet couldn't be read. */
  entries: { type: string; amount: number; currency: string }[] | null;
  documentsFailed?: boolean;
  totalsFailed?: boolean;
  usualCurrency: string;
}

interface Invoice {
  id: string;
  invoice_vendor: string | null;
  invoice_total: string | null;
  invoice_date: string | null;
  invoice_number: string | null;
  invoice_category: string | null;
  invoice_type: string | null;
  web_view_link: string | null;
  file_id: string | null;
  year: string | null;
  month_folder: string | null;
  created_at: string;
}

type SortKey = "invoice_date" | "invoice_vendor" | "invoice_total" | "created_at";
type SortDir = "asc" | "desc";

const driveEmbed = (inv: Invoice) => {
  if (inv.file_id) return `https://drive.google.com/file/d/${inv.file_id}/preview`;
  if (inv.web_view_link) {
    const m = inv.web_view_link.match(/\/d\/([^/]+)/);
    if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
  }
  return null;
};

const relativeTime = (iso: string | null) => {
  if (!iso) return "-";
  const d = new Date(iso).getTime();
  const diff = Date.now() - d;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
};

const tabClass =
  "rounded-none border-b-2 border-transparent px-3 py-2.5 text-[15px] data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none focus-visible:ring-inset focus-visible:ring-offset-0";

/** Text sizes in the boxes at the top. */
const boxText = { one: "text-xl sm:text-[1.75rem]", several: "text-lg sm:text-2xl", digits: 0 };

const NOT_LOADED = <span className="text-base font-medium">Not loaded</span>;

const Dashboard = () => {
  const { user, loading: authLoading, subscription } = useAuth();
  const navigate = useNavigate();
  const guard = useDirectoryGuard();
  const { lowCog } = useLowCogMode();
  const { duplicates: alertDuplicates, anomalies: alertAnomalies, byFile } = useAlerts();
  const { convertTo } = useConvertTo();
  const alertCount =
    alertDuplicates.length +
    (subscription.isDeveloper || canUseAdvancedAnalytics(subscription.tier)
      ? alertAnomalies.length
      : 0);
  const exportIssues = useExportIssues();
  const exportCheck = useExportCheck();
  const missingReceipts = useMissingReceipts(exportCheck.checking, exportCheck.due);
  const toReview = exportIssues.waiting + exportCheck.waiting;
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [sortKey, setSortKey] = useState<SortKey>("created_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [selected, setSelected] = useState<Invoice | null>(null);
  const [density, setDensity] = useState<"comfortable" | "compact">("comfortable");
  const [liveStats, setLiveStats] = useState<LiveStats | null>(null);
  const [liveLoading, setLiveLoading] = useState(false);
  /** The last try to read Google didn't work, so numbers may be missing or old. */
  const [liveFailed, setLiveFailed] = useState(false);
  const DASHBOARD_TABS = ["overview", "analytics", "workspaces", "alerts", "review", "audit"] as const;
  const [activeTab, setActiveTabState] = useState<string>(() => {
    if (typeof window === "undefined") return "overview";
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    const stored = window.localStorage.getItem("invoiceiq-dashboard-tab");
    const candidate = fromUrl || stored || "overview";
    return (DASHBOARD_TABS as readonly string[]).includes(candidate) ? candidate : "overview";
  });
  const setActiveTab = (value: string) => {
    setActiveTabState(value);
    try {
      window.localStorage.setItem("invoiceiq-dashboard-tab", value);
      const url = new URL(window.location.href);
      url.searchParams.set("tab", value);
      window.history.replaceState({}, "", url);
    } catch {
      /* storage unavailable */
    }
  };

  // A link to a tab also works when the dashboard is already open.
  const { key: visit, search: linked } = useLocation();
  useEffect(() => {
    const tab = new URLSearchParams(linked).get("tab");
    if (tab && (DASHBOARD_TABS as readonly string[]).includes(tab)) setActiveTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit]);

  useEffect(() => {
    if (!authLoading && !user) navigate("/");
  }, [authLoading, user, navigate]);

  const loadInvoices = async () => {
    if (!user) return;
    try {
      setInvoices(await fetchAll<Invoice>((from, to) => supabase
        .from("invoices")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)));
    } catch (e) {
      console.error("Couldn't load the documents", e);
    }
  };

  const loadLiveStats = async () => {
    if (!user) return;
    setLiveLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("dashboard-live-stats");
      // Without a Google connection there is nothing to read, and the app's own records are shown.
      const failed = Boolean(error || data?.documentsFailed || data?.totalsFailed);
      setLiveFailed(failed);
      // Numbers already on screen are kept when a later try fails.
      if (!error && (Array.isArray(data?.entries) || data?.totalsFailed)) setLiveStats((shown) => (failed && shown && !shown.documentsFailed && !shown.totalsFailed ? shown : data));
    } catch (e) {
      console.error("live stats error", e);
      setLiveFailed(true);
    } finally {
      setLiveLoading(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    (async () => {
      setLoading(true);
      await loadInvoices();
      setLoading(false);
    })();
    loadLiveStats();
    // A currency answer changes the totals.
    window.addEventListener(LEDGER_UPDATED, loadLiveStats);
    return () => window.removeEventListener(LEDGER_UPDATED, loadLiveStats);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadInvoices(), loadLiveStats()]);
    setTimeout(() => setRefreshing(false), 400);
  };

  // A document's own currency: printed on it, else the ledger's (which knows the user's answers), else the usual one.
  // It is then shown in the chosen currency, if there is one.
  const usualCurrency = useMemo(
    () => liveStats?.usualCurrency || dominantCurrency(invoices.map((i) => ({ currency: statedCurrency(i.invoice_total) }))),
    [invoices, liveStats]
  );
  const moneyOf = useCallback(
    (inv: Invoice) => {
      const entry = byFile.get(inv.file_id ?? "");
      return shownIn(sheetAmount(inv.invoice_total), statedCurrency(inv.invoice_total, usualCurrency) ?? entry?.currency ?? usualCurrency, convertTo, entry);
    },
    [byFile, usualCurrency, convertTo]
  );
  const totalsOf = useCallback(
    (list: Invoice[]) => totalsByCurrency(list.map((i) => ({
      type: (i.invoice_type || "").toLowerCase() === "income" ? "income" : "expense",
      ...moneyOf(i),
    })).filter((i) => i.amount)),
    [moneyOf]
  );
  // The charts show one currency at a time: amounts in different currencies can't be added together.
  const currencies = useMemo(() => totalsOf(invoices).map((t) => t.currency), [invoices, totalsOf]);
  const [chosenCurrency, setChosenCurrency] = useState<string | null>(null);
  const currency = chosenCurrency && currencies.includes(chosenCurrency) ? chosenCurrency : currencies[0] ?? usualCurrency;
  const shown = useMemo(() => invoices.filter((i) => moneyOf(i).currency === currency), [invoices, moneyOf, currency]);
  const formatMoney = (n: number, code = currency) =>
    formatCurrency(n, code, { minimumFractionDigits: 0, maximumFractionDigits: 0 });
  const formatAxisMoney = useMemo(() => makeAxisFormatter(currency), [currency]);
  const formatMoneyFull = (n: number, code = currency) => formatCurrency(n, code);

  const selectedMoney = selected?.invoice_total ? moneyOf(selected) : null;

  const categories = useMemo(
    () => Array.from(new Set(invoices.map((i) => i.invoice_category).filter(Boolean))) as string[],
    [invoices]
  );

  const filtered = useMemo(() => {
    let list = invoices;
    if (typeFilter !== "all") list = list.filter((i) => i.invoice_type === typeFilter);
    if (categoryFilter !== "all") list = list.filter((i) => i.invoice_category === categoryFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((i) =>
        [i.invoice_vendor, i.invoice_number, i.invoice_category, i.invoice_total]
          .some((f) => f?.toLowerCase().includes(q))
      );
    }
    const sorted = [...list].sort((a, b) => {
      let av: string | number = a[sortKey] ?? "";
      let bv: string | number = b[sortKey] ?? "";
      if (sortKey === "invoice_total") {
        av = sheetAmount(a.invoice_total);
        bv = sheetAmount(b.invoice_total);
      } else {
        av = av || "";
        bv = bv || "";
      }
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return sorted;
  }, [invoices, typeFilter, categoryFilter, search, sortKey, sortDir]);

  // Month bucketing using created_at for delta calc
  const nowDate = new Date();
  const thisMonthKey = `${nowDate.getFullYear()}-${nowDate.getMonth()}`;
  const lastDate = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1);
  const lastMonthKey = `${lastDate.getFullYear()}-${lastDate.getMonth()}`;

  const stats = useMemo(() => {
    let incomeThis = 0, expenseThis = 0, incomeLast = 0, expenseLast = 0;
    let countThis = 0, countLast = 0;

    invoices.forEach((i) => {
      const amt = moneyOf(i).amount;
      const isIncome = (i.invoice_type || "").toLowerCase() === "income";

      const created = new Date(i.created_at);
      const key = `${created.getFullYear()}-${created.getMonth()}`;
      if (key === thisMonthKey) {
        countThis++;
        if (isIncome) incomeThis += amt; else expenseThis += amt;
      } else if (key === lastMonthKey) {
        countLast++;
        if (isIncome) incomeLast += amt; else expenseLast += amt;
      }
    });

    const pct = (now: number, prev: number) => {
      if (prev === 0) return now > 0 ? 100 : 0;
      return ((now - prev) / prev) * 100;
    };

    const recent = totalsOf(invoices.filter((i) => {
      const created = new Date(i.created_at);
      return [thisMonthKey, lastMonthKey].includes(`${created.getFullYear()}-${created.getMonth()}`);
    }));

    return {
      total: invoices.length,
      totals: totalsOf(invoices),
      // One percentage can't describe several currencies.
      comparable: recent.length <= 1,
      countThis,
      docsDelta: pct(countThis, countLast),
      incomeDelta: pct(incomeThis, incomeLast),
      expenseDelta: pct(expenseThis, expenseLast),
      netDelta: pct(incomeThis - expenseThis, incomeLast - expenseLast),
    };
  }, [invoices, thisMonthKey, lastMonthKey, totalsOf, moneyOf]);

  const noDocuments = liveStats ? Boolean(liveStats.documentsFailed) : liveFailed;
  const noTotals = liveStats ? !liveStats.entries : liveFailed;
  const boxTotals = useMemo(() => (liveStats ? totalsByCurrency(liveStats.entries ?? []) : stats.totals), [liveStats, stats]);
  const boxes = {
    income: amountsOf(boxTotals, "income"),
    expense: amountsOf(boxTotals, "expense"),
    net: amountsOf(boxTotals, "net"),
  };
  const comparable = stats.comparable && boxTotals.length <= 1;

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    shown.forEach((i) => {
      const key = i.invoice_category || "Uncategorized";
      map.set(key, (map.get(key) || 0) + moneyOf(i).amount);
    });
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
  }, [shown, moneyOf]);

  const categoryTotal = useMemo(() => byCategory.reduce((s, c) => s + c.value, 0), [byCategory]);

  const cashflow = useMemo(() => {
    const map = new Map<string, { key: string; label: string; income: number; expense: number; ts: number }>();
    shown.forEach((i) => {
      const d = new Date(i.created_at);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      const label = d.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
      const cur = map.get(key) || {
        key, label, income: 0, expense: 0,
        ts: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
      };
      const amt = moneyOf(i).amount;
      if ((i.invoice_type || "").toLowerCase() === "income") cur.income += amt;
      else cur.expense += amt;
      map.set(key, cur);
    });
    return Array.from(map.values())
      .sort((a, b) => a.ts - b.ts)
      .slice(-6)
      .map((m) => ({ ...m, net: m.income - m.expense }));
  }, [shown, moneyOf]);

  const topVendors = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    shown.forEach((i) => {
      const name = i.invoice_vendor || "Unknown";
      const cur = map.get(name) || { name, total: 0, count: 0 };
      cur.total += moneyOf(i).amount;
      cur.count += 1;
      map.set(name, cur);
    });
    return Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, 6);
  }, [shown, moneyOf]);

  const recent = useMemo(() => invoices.slice(0, 5), [invoices]);
  const lastSyncAt = invoices[0]?.created_at || null;

  // "Latest run" = invoices created within 2h of the most-recent invoice's
  // created_at. Captures a single scan batch without needing scan_job joins.
  const latestRun = useMemo(() => {
    if (invoices.length === 0) return [];
    const newest = new Date(invoices[0].created_at).getTime();
    const cutoff = newest - 2 * 60 * 60 * 1000;
    return invoices.filter((i) => new Date(i.created_at).getTime() >= cutoff);
  }, [invoices]);

  const latestRunVendors = useMemo(() => {
    const map = new Map<string, { name: string; total: number; count: number }>();
    latestRun.forEach((i) => {
      const name = i.invoice_vendor || "Unknown";
      const cur = map.get(name) || { name, total: 0, count: 0 };
      cur.total += moneyOf(i).amount;
      cur.count += 1;
      map.set(name, cur);
    });
    return Array.from(map.values());
  }, [latestRun, moneyOf]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir(sortDir === "asc" ? "desc" : "asc");
    else { setSortKey(k); setSortDir("desc"); }
  };

  const exportCsv = async () => {
    // Export the live Google Sheets Transaction Ledger as a real .xlsx so the
    // file mirrors the workspace columns exactly (Date, Type, Amount, Vendor,
    // Invoice Number, Link, Folder) with a shaded header, proper column widths
    // (no ###### date collapse), and UTF-8 arrows / currency symbols intact.
    try {
      const { data, error } = await supabase.functions.invoke("sheet-read", {
        body: {},
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      const values: string[][] = Array.isArray(data?.values) ? data.values : [];
      if (values.length === 0) {
        toast.error("Ledger is empty, nothing to export.");
        return;
      }

      const XLSX = await import("xlsx-js-style");
      const ws = XLSX.utils.aoa_to_sheet(values);

      const header = values[0] ?? [];
      const rows = values.slice(1);

      // Header row: black fill, white bold text, centered.
      for (let c = 0; c < header.length; c++) {
        const addr = XLSX.utils.encode_cell({ r: 0, c });
        const cell = (ws as any)[addr];
        if (!cell) continue;
        cell.s = {
          font: { bold: true, color: { rgb: "FFFFFFFF" }, sz: 12 },
          fill: { patternType: "solid", fgColor: { rgb: "FF000000" } },
          alignment: { horizontal: "center", vertical: "center" },
          border: {
            top: { style: "thin", color: { rgb: "FF000000" } },
            bottom: { style: "thin", color: { rgb: "FF000000" } },
            left: { style: "thin", color: { rgb: "FF000000" } },
            right: { style: "thin", color: { rgb: "FF000000" } },
          },
        };
      }

      // Center all body cells for readability.
      for (let r = 1; r <= rows.length; r++) {
        for (let c = 0; c < header.length; c++) {
          const addr = XLSX.utils.encode_cell({ r, c });
          const cell = (ws as any)[addr];
          if (!cell) continue;
          cell.s = { ...(cell.s || {}), alignment: { horizontal: "center", vertical: "center" } };
        }
      }

      // Auto-size columns based on the longest value per column (min 12, max 40).
      (ws as any)["!cols"] = header.map((_, c) => {
        let max = String(header[c] ?? "").length;
        for (const r of rows) {
          const v = String(r?.[c] ?? "");
          if (v.length > max) max = v.length;
        }
        return { wch: Math.min(40, Math.max(12, max + 2)) };
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Ledger");
      XLSX.writeFile(
        wb,
        `bookscaniq-ledger-${new Date().toISOString().slice(0, 10)}.xlsx`,
      );
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : "Failed to export ledger.",
      );
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="text-center space-y-3">
          <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto" />
          <p className="text-sm text-muted-foreground">Loading your workspace…</p>
        </div>
      </div>
    );
  }

  const embedUrl = selected ? driveEmbed(selected) : null;
  const firstName = (user?.user_metadata?.full_name || user?.email || "").split(/[\s@]/)[0] || "there";

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Helmet>
        <title>Dashboard | BookScanIQ</title>
        <meta name="description" content="View, verify and manage all your synced invoices in one place." />
      </Helmet>
      <Header />

      <main className="flex-1">
        <header className="container mx-auto flex max-w-6xl flex-col gap-4 px-4 pt-8 sm:flex-row sm:items-end sm:justify-between sm:px-6 sm:pt-12">
          <div className="min-w-0">
            <h1 className="break-words text-3xl font-semibold sm:text-4xl">Welcome back, {firstName}</h1>
            <p className="mt-1.5 text-muted-foreground">Last synced: {relativeTime(lastSyncAt)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => navigate("/detect-invoices")} className="gap-2">
              <ScanLine className="h-4 w-4" />
              Scan my inbox
            </Button>
            <Button onClick={() => navigate("/capture-invoices")} variant="outline" className="gap-2">
              <Upload className="h-4 w-4" />
              Capture an invoice
            </Button>
            <Button onClick={handleRefresh} variant="outline" className="gap-2">
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </header>

        <div className="container mx-auto max-w-6xl px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8">
          {user && <ScanStatus userId={user.id} onFinished={handleRefresh} />}
          <AgentBriefing />
          <div className="space-y-2">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border shadow-card lg:grid-cols-4">
            <Stat
              label="Documents"
              value={noDocuments ? NOT_LOADED : liveStats ? String(liveStats.totalDocuments) : String(stats.total)}
              delta={noDocuments ? null : stats.docsDelta}
              loading={liveLoading && !liveStats}
            />
            <Stat
              label="Income"
              value={noTotals ? NOT_LOADED : <Amounts list={boxes.income} usual={usualCurrency} {...boxText} />}
              delta={comparable && !noTotals ? stats.incomeDelta : null}
              loading={liveLoading && !liveStats}
            />
            <Stat
              label="Expenses"
              value={noTotals ? NOT_LOADED : <Amounts list={boxes.expense} usual={usualCurrency} {...boxText} />}
              delta={comparable && !noTotals ? stats.expenseDelta : null}
              invertDelta
              loading={liveLoading && !liveStats}
            />
            <Stat
              label="Net position"
              value={noTotals ? NOT_LOADED : <Amounts list={boxes.net} usual={usualCurrency} {...boxText} />}
              delta={comparable && !noTotals ? stats.netDelta : null}
              loading={liveLoading && !liveStats}
            />
          </dl>
          {liveFailed && !liveLoading && (
            <p role="status" className="text-sm font-medium text-foreground">
              {noDocuments || noTotals
                ? "We couldn't get these numbers from your Google account. Nothing is lost. Press Refresh to try again."
                : "We couldn't reach your Google account just now, so these numbers may be out of date. Press Refresh to try again."}
            </p>
          )}
          </div>

          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4 sm:space-y-6">
            <div className="flex flex-col-reverse gap-3 border-b lg:flex-row lg:items-end lg:justify-between">
              <TabsList className="-mb-px h-auto max-w-full justify-start gap-1 overflow-x-auto no-scrollbar rounded-none bg-transparent p-0">
                <TabsTrigger value="overview" className={tabClass}>
                  Overview
                </TabsTrigger>
                <TabsTrigger value="analytics" className={tabClass}>
                  Analytics
                </TabsTrigger>
                <TabsTrigger value="workspaces" className={tabClass}>
                  Workspaces
                </TabsTrigger>
                <TabsTrigger value="alerts" className={tabClass}>
                  Alerts
                  {alertCount > 0 && (
                    <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs font-semibold text-destructive-foreground">
                      {alertCount}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="review" className={tabClass}>
                  Review{toReview > 0 ? ` (${toReview})` : ""}
                </TabsTrigger>
                <TabsTrigger value="audit" className={tabClass}>
                  Audit log
                </TabsTrigger>
              </TabsList>
              <div className="flex shrink-0 gap-2 lg:pb-2">
                <Button variant="outline" size="sm" onClick={exportCsv} className="gap-1.5">
                  <Download className="w-4 h-4" /> Export XLSX
                </Button>
              </div>
            </div>


            {/* OVERVIEW TAB */}
            <TabsContent value="overview" className="space-y-6 m-0">
              {invoices.length === 0 ? (
                <EmptyState onDetect={() => navigate("/detect-invoices")} onCapture={() => navigate("/capture-invoices")} />
              ) : (
                <>
                  {lowCog && (
                    <TrafficLightStatus
                      docsThisMonth={stats.countThis}
                      net={boxes.net}
                      workspaceReady={guard.status === "ready"}
                      lastSyncAt={lastSyncAt}
                    />
                  )}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2">
                      <SavingsWidget documentsThisMonth={stats.countThis} />
                    </div>
                    <TipsCard />
                  </div>
                  {convertTo && <p className="text-sm text-muted-foreground">Shown in {currencyWords(convertTo)}, at the exchange rate for each document's date.</p>}
                  <CurrencyPicker currencies={currencies} value={currency} onChange={setChosenCurrency} />
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Cashflow */}
                    <Card className="lg:col-span-2 shadow-card">
                      <CardHeader className="pb-2">
                        <div className="flex items-center justify-between">
                          <div>
                            <CardTitle className="text-lg font-semibold">Cashflow</CardTitle>
                            <CardDescription>Income and expenses in {currency} over the last 6 months</CardDescription>
                          </div>
                          <div className="flex gap-3 text-xs">
                            <LegendDot color="hsl(var(--chart-income))" label="Income" />
                            <LegendDot color="hsl(var(--chart-expense))" label="Expense" />
                          </div>
                        </div>
                      </CardHeader>
                      <CardContent className="pt-2">
                        <ChartContainer config={{}} className="h-[280px] w-full">
                          <ResponsiveContainer>
                            <AreaChart data={cashflow} margin={{ top: 10, right: 8, bottom: 0, left: -10 }}>
                              <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                              <XAxis dataKey="label" tickLine={false} axisLine={false} className="text-xs" />
                              <YAxis width={78} tickLine={false} axisLine={false} className="text-xs" tickFormatter={formatAxisMoney} />
                              <RTooltip
                                contentStyle={{
                                  background: "hsl(var(--popover))",
                                  border: "1px solid hsl(var(--border))",
                                  borderRadius: 8,
                                  fontSize: 12,
                                }}
                                formatter={(v) => formatMoneyFull(Number(v))}
                              />
                              <Area type="monotone" dataKey="income" name="Income" stroke="hsl(var(--chart-income))" strokeWidth={2} fill="hsl(var(--chart-income))" fillOpacity={0.1} />
                              <Area type="monotone" dataKey="expense" name="Expense" stroke="hsl(var(--chart-expense))" strokeWidth={2} fill="hsl(var(--chart-expense))" fillOpacity={0.1} />
                            </AreaChart>
                          </ResponsiveContainer>
                        </ChartContainer>
                      </CardContent>
                    </Card>

                    {/* Category breakdown */}
                    <Card className="shadow-card">
                      <CardHeader>
                        <CardTitle className="text-lg font-semibold">Spend by category</CardTitle>
                        <CardDescription>
                          {formatMoney(categoryTotal)} across the top {byCategory.length} categories
                        </CardDescription>
                      </CardHeader>
                      <CardContent>
                        <ul className="space-y-3.5 text-sm">
                          {byCategory.map((c) => (
                            <RankedBar
                              key={c.name}
                              name={c.name}
                              value={formatMoney(c.value)}
                              note={`${(categoryTotal ? (c.value / categoryTotal) * 100 : 0).toFixed(0)}%`}
                              percent={(c.value / (byCategory[0].value || 1)) * 100}
                            />
                          ))}
                        </ul>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Top vendors */}
                    <Card className="shadow-card">
                      <CardHeader>
                        <CardTitle className="text-lg font-semibold">Top vendors</CardTitle>
                        <CardDescription>Ranked by total in {currency}</CardDescription>
                      </CardHeader>
                      <CardContent>
                        {topVendors.length === 0 ? (
                          <p className="text-sm text-muted-foreground">No vendor data yet.</p>
                        ) : (
                          <ul className="space-y-3.5 text-sm">
                            {topVendors.map((v) => (
                              <RankedBar
                                key={v.name}
                                name={v.name}
                                value={formatMoney(v.total)}
                                note={`${v.count} doc${v.count === 1 ? "" : "s"}`}
                                percent={(v.total / (topVendors[0].total || 1)) * 100}
                              />
                            ))}
                          </ul>
                        )}
                      </CardContent>
                    </Card>

                    {/* Recent activity */}
                    <Card className="shadow-card">
                      <CardHeader>
                        <CardTitle className="text-lg font-semibold">Recent activity</CardTitle>
                        <CardDescription>Latest synced documents</CardDescription>
                      </CardHeader>
                      <CardContent>
                        {recent.length === 0 ? (
                          <p className="text-sm text-muted-foreground">Nothing yet.</p>
                        ) : (
                          <ul className="divide-y">
                            {recent.map((inv) => {
                              const isIncome = (inv.invoice_type || "").toLowerCase() === "income";
                              const money = moneyOf(inv);
                              return (
                                <li key={inv.id}>
                                  <button
                                    type="button"
                                    onClick={() => setSelected(inv)}
                                    className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-accent"
                                  >
                                    <span className="min-w-0">
                                      <span className="block truncate text-sm font-medium">{inv.invoice_vendor || "Unknown vendor"}</span>
                                      <span className="block text-sm text-muted-foreground">
                                        {inv.invoice_category || "Uncategorized"}, {relativeTime(inv.created_at)}
                                      </span>
                                    </span>
                                    <span className={`shrink-0 text-right text-sm font-semibold tabular-nums ${isIncome ? "text-success" : ""}`}>
                                      {isIncome ? "+" : "−"}{formatMoney(money.amount, money.currency ?? currency)}
                                      <OriginalAmount original={money.original} />
                                    </span>
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                </>
              )}
            </TabsContent>

            {/* ANALYTICS TAB */}
            <TabsContent value="analytics" className="m-0">
              <Suspense
                fallback={
                  <div className="py-16 text-center text-sm text-muted-foreground">
                    Loading analytics...
                  </div>
                }
              >
                <AnalyticsTab />
              </Suspense>
            </TabsContent>


            {/* WORKSPACES TAB, live Drive, Sheet, Xero, QuickBooks */}
            <TabsContent value="workspaces" className="m-0">
              <WorkspacesTab />
            </TabsContent>





            {/* ALERTS TAB */}
            <TabsContent value="alerts" className="m-0">
              <Suspense
                fallback={
                  <div className="py-16 text-center text-sm text-muted-foreground">
                    Loading alerts...
                  </div>
                }
              >
                <AlertsTab />
              </Suspense>
            </TabsContent>

            {/* REVIEW QUEUE TAB */}
            <TabsContent value="review" className="m-0">
              <Suspense
                fallback={
                  <div className="py-16 text-center text-sm text-muted-foreground">
                    Loading review queue...
                  </div>
                }
              >
                <MonthPack exportCheck={exportCheck} receipts={missingReceipts} />
                <ExportIssues {...exportIssues} />
                <ExportCheck {...exportCheck} />
                <MissingReceipts {...missingReceipts} />
                <AgentLanes />
                <ReviewQueueTab />
              </Suspense>
            </TabsContent>

            {/* AUDIT LOG TAB */}
            <TabsContent value="audit" className="m-0">
              <AuditLogTab />
            </TabsContent>
          </Tabs>
        </div>
      </main>

      <Footer />

      {/* Detail drawer */}
      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle className="text-xl">{selected.invoice_vendor || "Unknown vendor"}</SheetTitle>
                <SheetDescription>
                  {selected.invoice_number ? `Invoice #${selected.invoice_number}` : "Document details"}
                </SheetDescription>
              </SheetHeader>
              <div className="mt-6 space-y-6">
                <div className="p-4 rounded-lg border bg-muted/50">
                  <div className="text-sm text-muted-foreground">Total</div>
                  <div className="text-3xl font-semibold tabular-nums text-foreground mt-1">
                    {selectedMoney ? formatMoneyFull(selectedMoney.amount, selectedMoney.currency ?? currency) : "-"}
                  </div>
                  {selectedMoney?.original && (
                    <div className="mt-1 text-sm text-muted-foreground">
                      Converted from {formatMoneyFull(selectedMoney.original.amount, selectedMoney.original.currency)}
                      {selectedMoney.original.rateDate && ` at the exchange rate for ${new Date(selectedMoney.original.rateDate + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <Field label="Date" value={selected.invoice_date} />
                  <Field label="Type" value={selected.invoice_type} />
                  <Field label="Category" value={selected.invoice_category} />
                  <Field label="Number" value={selected.invoice_number} />
                  <Field label="Year" value={selected.year} />
                  <Field label="Month" value={selected.month_folder} />
                </div>

                {embedUrl ? (
                  <div className="border border-border/60 rounded-lg overflow-hidden bg-muted aspect-[3/4] shadow-card">
                    <iframe
                      src={embedUrl}
                      className="w-full h-full"
                      title="Document preview"
                      allow="autoplay"
                    />
                  </div>
                ) : (
                  <div className="text-sm text-muted-foreground text-center py-6 border border-border/60 rounded-lg">
                    No preview available
                  </div>
                )}

                {selected.web_view_link && (
                  <a href={selected.web_view_link} target="_blank" rel="noopener noreferrer">
                    <Button variant="outline" className="w-full gap-2">
                      <ExternalLink className="w-4 h-4" />
                      Open original file in Google Drive
                    </Button>
                  </a>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
};

const Stat = ({
  label, value, delta, invertDelta = false, loading = false,
}: {
  label: string;
  value: ReactNode;
  /** Null when there is nothing fair to compare. */
  delta: number | null;
  invertDelta?: boolean;
  loading?: boolean;
}) => {
  const up = (delta ?? 0) >= 0;
  const good = invertDelta ? !up : up;
  const Arrow = up ? ArrowUpRight : ArrowDownRight;
  return (
    <div className="bg-card p-4 sm:p-6">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="mt-1 flex min-h-9 items-center text-xl font-semibold tabular-nums sm:text-[1.75rem]">
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" /> : value}
      </dd>
      {!loading && delta !== null && isFinite(delta) && (
        <dd className="mt-1 text-sm text-muted-foreground">
          <span className={`inline-flex items-center gap-0.5 font-medium ${good ? "text-success" : "text-destructive"}`}>
            <Arrow className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">{up ? "Up" : "Down"}</span>
            {Math.abs(delta).toFixed(0)}%
          </span>{" "}
          vs last month
        </dd>
      )}
    </div>
  );
};

const RankedBar = ({ name, value, note, percent }: { name: string; value: string; note: string; percent: number }) => (
  <li>
    <div className="flex items-baseline justify-between gap-3">
      <span className="min-w-0 truncate font-medium">{name}</span>
      <span className="shrink-0 tabular-nums">
        {value} <span className="ml-1 text-muted-foreground">{note}</span>
      </span>
    </div>
    <div className="mt-1.5 h-1.5 rounded-r bg-primary" style={{ width: `${Math.min(100, Math.max(percent, 1))}%` }} aria-hidden="true" />
  </li>
);

const LegendDot = ({ color, label }: { color: string; label: string }) => (
  <div className="flex items-center gap-1.5 text-muted-foreground">
    <span className="w-2 h-2 rounded-full" style={{ background: color }} />
    {label}
  </div>
);

const EmptyState = ({ onDetect, onCapture }: { onDetect: () => void; onCapture: () => void }) => (
  <Card className="shadow-card">
    <CardContent className="space-y-5 px-6 py-12 sm:px-10">
      <div>
        <h3 className="text-xl font-semibold">Your workspace is ready</h3>
        <p className="text-sm text-muted-foreground mt-1 max-w-md">
          Sync your inbox to detect invoices automatically, or capture a single document right now.
        </p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button onClick={onDetect} className="gap-2">
          <ScanLine className="w-4 h-4" />
          Detect invoices in my inbox
        </Button>
        <Button onClick={onCapture} variant="outline" className="gap-2">
          <Upload className="w-4 h-4" />
          Capture an invoice
        </Button>
      </div>
    </CardContent>
  </Card>
);

const Field = ({ label, value }: { label: string; value: string | null }) => (
  <div>
    <div className="text-sm text-muted-foreground">{label}</div>
    <div className="font-medium text-foreground mt-0.5">{value || "-"}</div>
  </div>
);

const SortableHead = ({
  label, k, sortKey, sortDir, onClick, className,
}: {
  label: string; k: SortKey; sortKey: SortKey; sortDir: SortDir;
  onClick: (k: SortKey) => void; className?: string;
}) => (
  <TableHead className={className}>
    <button
      onClick={() => onClick(k)}
      className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
    >
      {label}
      <ArrowUpDown className={`w-3 h-3 ${sortKey === k ? "text-foreground" : "opacity-40"}`} />
      {sortKey === k && <span className="sr-only">{sortDir}</span>}
    </button>
  </TableHead>
);

/**
 * Traffic-light status grid shown in Neurodivergent Mode.
 * One glance: Green = Done, Yellow = Action Needed, Red = Blocked.
 * Replaces dense charts/tables with three big plain-language status cards.
 */
const TrafficLightStatus = ({
  docsThisMonth, net, workspaceReady, lastSyncAt,
}: {
  docsThisMonth: number;
  net: Amount[];
  workspaceReady: boolean;
  lastSyncAt: string | null;
}) => {
  const workspace = workspaceReady
    ? { tone: "green" as const, title: "Workspace connected", body: "Your books are syncing. Nothing to do." }
    : { tone: "red" as const, title: "Workspace not connected", body: "Connect Google Drive and Sheets to start." };

  const syncMs = lastSyncAt ? Date.now() - new Date(lastSyncAt).getTime() : Infinity;
  const sync = syncMs < 24 * 60 * 60 * 1000
    ? { tone: "green" as const, title: "Synced recently", body: `Last sync ${relativeTime(lastSyncAt)}.` }
    : syncMs < 7 * 24 * 60 * 60 * 1000
      ? { tone: "yellow" as const, title: "Sync is a few days old", body: "Run a refresh when you have a minute." }
      : { tone: "red" as const, title: "Sync looks stale", body: "It's been over a week. Run a scan today." };

  const short = net.filter((n) => n.value < 0).map((n) => n.currency);
  const cashflow = short.length > 0 && short.length < net.length
    ? { tone: "yellow" as const, title: "It depends on the currency", body: `Spending outpaces income in ${short.join(" and ")}, but not in your other currencies.` }
    : short.length === 0
    ? { tone: "green" as const, title: "You're in the green", body: "Income is covering expenses this period." }
    : { tone: "red" as const, title: "Spending outpaces income", body: "Review expenses or revisit your invoicing." };

  const activity = docsThisMonth > 0
    ? { tone: "green" as const, title: `${docsThisMonth} document${docsThisMonth === 1 ? "" : "s"} this month`, body: "Bookkeeping is moving." }
    : { tone: "yellow" as const, title: "No documents yet this month", body: "Capture or detect invoices to stay current." };

  const tiles = [
    { icon: <Plug className="w-6 h-6" />, ...workspace },
    { icon: <RefreshCw className="w-6 h-6" />, ...sync },
    { icon: <Wallet className="w-6 h-6" />, ...cashflow },
    { icon: <Receipt className="w-6 h-6" />, ...activity },
  ];

  const toneClass = (t: "green" | "yellow" | "red") =>
    t === "green" ? "lc-status-green" : t === "yellow" ? "lc-status-yellow" : "lc-status-red";

  const ToneIcon = ({ t }: { t: "green" | "yellow" | "red" }) =>
    t === "green" ? <CheckCircle2 className="w-7 h-7" />
      : t === "yellow" ? <AlertCircle className="w-7 h-7" />
      : <XCircle className="w-7 h-7" />;

  return (
    <Card className="shadow-card">
      <CardHeader>
        <CardTitle className="text-lg">Status at a glance</CardTitle>
        <CardDescription>Green = Done · Yellow = Action Needed · Red = Blocked</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {tiles.map((tile, i) => (
            <div
              key={i}
              className={`flex items-start gap-4 p-5 rounded-lg border ${toneClass(tile.tone)}`}
            >
              <div className="shrink-0"><ToneIcon t={tile.tone} /></div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="opacity-80">{tile.icon}</span>
                  <p className="font-semibold leading-tight">{tile.title}</p>
                </div>
                <p className="text-sm mt-1 opacity-90">{tile.body}</p>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
};

export default Dashboard;
