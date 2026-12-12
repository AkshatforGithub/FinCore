"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { OpsOnly } from "@/components/ops-only";
import { Card, ErrorBox, PageTitle, Skeleton } from "@/components/ui";
import { api, type ReconSummary } from "@/lib/client";
import { formatCents } from "@/lib/money";

type Overview = {
  ledger: { total: number; balanced: boolean; byKind: { kind: string; balance: number; wallets: number }[] };
  reconciliation: ReconSummary;
  riskAlerts: number;
  webhooks: { received: number; duplicatesIgnored: number };
};

const kindLabel: Record<string, string> = {
  customer: "Customer wallets", external_clearing: "External clearing", fees: "Fee income",
};

function Stat({ label, value, sub, href, tone = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; href?: string; tone?: string }) {
  const body = (
    <Card className="h-full p-5 hover:border-slate-300">
      <div className="text-[13px] text-slate-500">{label}</div>
      <div className={`num mt-2 text-[28px] leading-tight ${tone}`}>{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </Card>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

function OverviewView() {
  const q = useQuery({ queryKey: ["ops", "overview"], queryFn: () => api<Overview>("/api/ops/overview") });
  if (q.isPending) return <div className="grid gap-4 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-28" />)}</div>;
  if (q.isError) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ledger total (must be 0)" value={formatCents(d.ledger.total)}
          tone={d.ledger.balanced ? "text-green-700" : "text-rose-700"}
          sub={d.ledger.balanced ? "Balanced: every debit has a credit" : "UNBALANCED"} />
        <Stat label="Reconciliation breaks" value={d.reconciliation.breaks} href="/ops/reconciliation"
          tone={d.reconciliation.breaks ? "text-rose-700" : ""}
          sub={`${d.reconciliation.matched} matched · ${d.reconciliation.pending} pending`} />
        <Stat label="Risk alerts" value={d.riskAlerts} href="/ops/risk" sub="Decision support, not proof of fraud" />
        <Stat label="Webhooks received" value={d.webhooks.received} href="/ops/payments"
          sub={`${d.webhooks.duplicatesIgnored} duplicate deliveries ignored`} />
      </div>
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4"><h2 className="text-base font-semibold">Balances by wallet kind</h2></div>
        <table className="w-full text-sm">
          <tbody>
            {d.ledger.byKind.map((k) => (
              <tr key={k.kind} className="border-t border-slate-100 first:border-0">
                <td className="px-5 py-3">{kindLabel[k.kind] ?? k.kind} <span className="text-slate-400">({k.wallets})</span></td>
                <td className="num px-5 text-right">{formatCents(k.balance)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 font-semibold">
              <td className="px-5 py-3">Sum</td>
              <td className="num px-5 text-right">{formatCents(d.ledger.total)}</td>
            </tr>
          </tbody>
        </table>
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          External clearing is negative by the amount of simulated money that came in from outside, so the sum is always zero.
        </p>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Ledger health, payments and alerts at a glance.">Ops overview</PageTitle>
      <OpsOnly><OverviewView /></OpsOnly>
    </>
  );
}
