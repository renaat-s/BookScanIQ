/**
 * The hero illustration: an invoice on top of its two carbon copies, with the
 * values BookScanIQ reads picked out in highlighter, and the ledger row they
 * become. Static, invented example data; nothing here is fetched.
 */

export const ExampleInvoice = ({ className = "" }: { className?: string }) => (
  <div className={`relative ${className}`}>
    <div className="paper paper-pink absolute inset-0 translate-x-4 translate-y-4 rounded-sm" />
    <div className="paper paper-canary absolute inset-0 translate-x-2 translate-y-2 rounded-sm shadow-card" />
    <div className="paper relative h-full rounded-sm px-6 pt-6 pb-16 shadow-elegant sm:px-8 sm:pt-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-lg font-semibold leading-tight">
            <span className="mark-read">Larkfield Print Co.</span>
          </p>
          <p className="paper-soft mt-1 text-[13px] leading-snug">14 Weir Lane, Leeds</p>
        </div>
        <p className="text-right text-[13px] leading-snug">
          <span className="paper-soft block">Invoice</span>
          <span className="mark-read font-medium" style={{ "--i": 1 } as React.CSSProperties}>LP-2087</span>
        </p>
      </div>

      <dl className="mt-6 flex gap-10 text-[13px]">
        <div>
          <dt className="paper-soft">Date</dt>
          <dd><span className="mark-read font-medium" style={{ "--i": 2 } as React.CSSProperties}>4 Dec 2026</span></dd>
        </div>
        <div>
          <dt className="paper-soft">Billed to</dt>
          <dd className="font-medium">Your business</dd>
        </div>
      </dl>

      <div className="mt-7 text-[13px] tabular-nums">
        <div className="flex justify-between border-t border-[hsl(var(--paper-ink)/0.8)] py-2">
          <span>A5 flyers, 500</span><span>£96.00</span>
        </div>
        <div className="flex justify-between border-t border-[hsl(var(--paper-ink)/0.15)] py-2">
          <span>Shop window sign, 2</span><span>£58.00</span>
        </div>
        <div className="flex justify-between border-t border-[hsl(var(--paper-ink)/0.15)] py-2">
          <span>Subtotal</span><span>£154.00</span>
        </div>
        <div className="flex justify-between border-t border-[hsl(var(--paper-ink)/0.15)] py-2">
          <span>VAT 20%</span>
          <span className="mark-read" style={{ "--i": 3 } as React.CSSProperties}>£30.80</span>
        </div>
        <div className="flex items-baseline justify-between border-t border-[hsl(var(--paper-ink)/0.8)] pt-2.5 text-base font-semibold">
          <span>Total due</span>
          <span className="mark-read" style={{ "--i": 4 } as React.CSSProperties}>£184.80</span>
        </div>
        <p className="paper-soft mt-5">Payment due within 30 days.</p>
      </div>
    </div>
  </div>
);

const rows = [
  { date: "4 Dec", vendor: "Larkfield Print Co.", category: "Marketing", tax: "£30.80", total: "£184.80", status: "Awaiting review" },
  { date: "2 Dec", vendor: "Nordhavn Kaffe", category: "Refreshments", tax: "kr 248.00", total: "kr 1,240.00", status: "Exported" },
  { date: "28 Nov", vendor: "Baobab Hardware", category: "Repairs", tax: "$8.10", total: "$62.10", status: "Exported" },
];

export const ExampleLedger = () => (
  <div className="overflow-hidden rounded-lg border bg-card shadow-elegant">
    <div className="flex items-baseline justify-between border-b px-4 py-3 sm:px-6">
      <p className="font-semibold">Transactions</p>
      <p className="text-sm text-muted-foreground">Example data</p>
    </div>
    <table className="w-full text-left text-sm tabular-nums">
      <thead className="text-muted-foreground">
        <tr className="border-b">
          <th scope="col" className="hidden py-2 pl-6 font-normal sm:table-cell">Date</th>
          <th scope="col" className="py-2 pl-4 font-normal">Vendor</th>
          <th scope="col" className="hidden py-2 pl-4 font-normal md:table-cell">Category</th>
          <th scope="col" className="hidden py-2 pl-4 text-right font-normal md:table-cell">Tax</th>
          <th scope="col" className="py-2 pl-4 text-right font-normal">Total</th>
          <th scope="col" className="py-2 pl-4 pr-4 font-normal sm:pl-8 sm:pr-6">Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr
            key={r.vendor}
            className={i === 0 ? "row-filed paper-canary font-medium text-[hsl(var(--paper-ink))]" : "border-t"}
          >
            <td className="hidden whitespace-nowrap py-3 pl-6 sm:table-cell">{r.date}</td>
            <td className="py-3 pl-4">{r.vendor}</td>
            <td className="hidden py-3 pl-4 md:table-cell">{r.category}</td>
            <td className="hidden whitespace-nowrap py-3 pl-4 text-right md:table-cell">{r.tax}</td>
            <td className="whitespace-nowrap py-3 pl-4 text-right">{r.total}</td>
            <td className="py-3 pl-4 pr-4 sm:whitespace-nowrap sm:pl-8 sm:pr-6">{r.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
