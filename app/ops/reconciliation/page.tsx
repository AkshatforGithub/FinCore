"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import { IntentChip, ReconChip } from "@/components/payments";
import { Card, Empty, ErrorBox, PageTitle, Skeleton } from "@/components/ui";
import { api, type ReconRow, type ReconSummary } from "@/lib/client";
import { formatCents } from "@/lib/money";

const filters = ["all", "break", "pending", "matched"] as const;

function Reconciliation() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("all");
  const q = useQuery({
    queryKey: ["ops", "reconciliation"],
    queryFn: () => api<{ summary: ReconSummary; items: ReconRow[] }>("/api/ops/reconciliation"),
  });
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const { summary, items } = q.data;
  const rows = filter === "all" ? items : items.filter((i) => i.status === filter);

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {([
          ["Matched", summary.matched, "text-green-700"],
          ["Pending", summary.pending, "text-amber-700"],
          ["Breaks", summary.breaks, summary.breaks ? "text-rose-700" : ""],
          ["Ledger total", formatCents(summary.ledgerTotal), summary.ledgerBalanced ? "text-green-700" : "text-rose-700"],
        ] as const).map(([label, value, tone]) => (
          <Card key={label} className="p-5">
            <div className="text-[13px] text-slate-500">{label}</div>
            <div className={`num mt-2 text-[28px] leading-tight ${tone}`}>{value}</div>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold">Provider vs ledger, per payment</h2>
          <label className="flex items-center gap-2 text-sm text-slate-600">
            Show
            <select className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" value={filter}
              onChange={(e) => setFilter(e.target.value as typeof filter)}>
              {filters.map((f) => <option key={f} value={f}>{f[0].toUpperCase() + f.slice(1)}</option>)}
            </select>
          </label>
        </div>
        {rows.length === 0 ? (
          <Empty>{items.length === 0 ? "No payments to reconcile yet." : `Nothing with status “${filter}”.`}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead><tr className="text-left text-slate-500">
                <th className="px-5 py-2.5 font-medium">Payment</th>
                <th className="font-medium">Intent</th>
                <th className="font-medium">Provider says</th>
                <th className="text-right font-medium">Provider amount</th>
                <th className="text-right font-medium">Ledger credit</th>
                <th className="px-5 font-medium">Result</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.intentId} className={`border-t border-slate-100 ${r.status === "break" ? "bg-rose-50/40" : ""}`}>
                    <td className="px-5 py-3">
                      {r.ownerName} · <span className="num">{formatCents(r.amount)}</span>
                      <div className="num text-xs text-slate-400">{r.intentId}</div>
                    </td>
                    <td><IntentChip status={r.intentStatus} /></td>
                    <td>{r.providerState}</td>
                    <td className="num text-right">{r.providerAmount === null ? "-" : formatCents(r.providerAmount)}</td>
                    <td className="num text-right">{formatCents(r.ledgerNet)}</td>
                    <td className="px-5">
                      <ReconChip status={r.status} />
                      <div className="mt-0.5 text-xs text-slate-500">{r.status === "break" && r.failureReason ? r.failureReason : r.note}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          The provider&apos;s view is its latest stored webhook; the ledger&apos;s view is the top-up credit minus any reversal.
          A break means they disagree and someone should look.
        </p>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Does what the provider told us match what the ledger holds?">Reconciliation</PageTitle>
      <OpsOnly><Reconciliation /></OpsOnly>
    </>
  );
}
