"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CustomerOnly } from "@/components/customer-only";
import { Amount, Card, ErrorBox, PageTitle, Skeleton, inputClass, secondaryButtonClass } from "@/components/ui";
import { api, type Me } from "@/lib/client";
import { formatCents } from "@/lib/money";

type Statement = {
  wallet_id: string; period: string; opening: number; closing: number;
  total_in: number; total_out: number; count: number; csv: string;
  rows: { date: string; id: string; description: string; amount: number; balance: number }[];
};

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function Statements({ me }: { me: Me }) {
  const [walletId, setWalletId] = useState(me.wallets[0]?.id ?? "");
  const [period, setPeriod] = useState(thisMonth());
  const q = useQuery({
    queryKey: ["statement", walletId, period],
    enabled: !!walletId && /^\d{4}-\d{2}$/.test(period),
    retry: false,
    queryFn: () => api<{ statement: Statement }>(`/api/statements?walletId=${encodeURIComponent(walletId)}&period=${period}`),
  });

  function download() {
    if (!q.data) return;
    const url = URL.createObjectURL(new Blob([q.data.statement.csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `fincore-${walletId}-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const s = q.data?.statement;
  const rows = s?.rows ?? [];

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-wrap items-end gap-4 p-5">
        <label className="flex min-w-[220px] flex-col gap-1.5 text-sm font-medium">
          Wallet
          <select className={inputClass} value={walletId} onChange={(e) => setWalletId(e.target.value)}>
            {me.wallets.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Month
          <input type="month" className={inputClass} value={period} onChange={(e) => setPeriod(e.target.value)} />
        </label>
        <button className={secondaryButtonClass} onClick={download} disabled={!s}>Download CSV</button>
      </Card>

      {q.isPending && q.fetchStatus !== "idle" ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      ) : s ? (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              ["Opening balance", formatCents(s.opening), ""],
              ["Money in", formatCents(s.total_in), "text-green-700"],
              ["Money out", formatCents(s.total_out), "text-rose-700"],
              ["Closing balance", formatCents(s.closing), ""],
            ].map(([label, value, color]) => (
              <Card key={label} className="p-4">
                <div className="text-[13px] text-slate-500">{label}</div>
                <div className={`num mt-1 text-xl ${color}`}>{value}</div>
              </Card>
            ))}
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  <th className="px-5 py-2.5 font-medium">Date</th><th className="font-medium">Description</th>
                  <th className="text-right font-medium">Amount</th><th className="pr-5 text-right font-medium">Balance</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={4} className="px-5 py-8 text-center text-slate-500">No entries in this month.</td></tr>
                )}
                {rows.map((r) => (
                  <tr key={r.id + r.date} className="border-t border-slate-100">
                    <td className="px-5 py-2.5 whitespace-nowrap">{new Date(r.date).toLocaleDateString()}</td>
                    <td>{r.description}<div className="num text-xs text-slate-400">{r.id}</div></td>
                    <td className="text-right"><Amount cents={r.amount} /></td>
                    <td className="num pr-5 text-right">{formatCents(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="text-xs text-slate-500">Totals and CSV are calculated with Decimal arithmetic by the Python service.</p>
        </>
      ) : null}
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Statements</PageTitle>
      <CustomerOnly>{(me) => <Statements me={me} />}</CustomerOnly>
    </>
  );
}
