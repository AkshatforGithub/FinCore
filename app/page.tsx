"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { CustomerOnly } from "@/components/customer-only";
import { TxnTable } from "@/components/txn-table";
import { Card, Empty, ErrorBox, Skeleton } from "@/components/ui";
import { api, type Me, type Txn } from "@/lib/client";
import { formatCents } from "@/lib/money";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const SAVINGS_APY = "2.5";

function InterestEstimate({ balance }: { balance: number }) {
  const q = useQuery({
    queryKey: ["interest", balance],
    retry: false,
    queryFn: () => api<{ interest: number }>("/api/py/interest", { method: "POST", json: { balance, apy: SAVINGS_APY, days: 30 } }),
  });
  if (!q.data) return null; // optional extra: hidden if the Python service is unavailable
  return <div className="mt-1 text-xs text-slate-500">≈ {formatCents(q.data.interest)} interest per 30 days at {SAVINGS_APY}% APY</div>;
}

function Dashboard({ me }: { me: Me }) {
  const recent = useQuery({
    queryKey: ["transactions", "recent"],
    queryFn: () => api<{ items: Txn[] }>("/api/transactions?limit=5"),
  });

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-[28px] font-semibold leading-tight">{greeting()}, {me.user.name}</h1>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {me.wallets.map((w) => (
          <Card key={w.id} className="p-5">
            <div className="flex items-center justify-between text-[13px] text-slate-500">
              <span>{w.name} · {w.currency}</span>
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">SIMULATED</span>
            </div>
            <div className="num mt-2 text-[32px] leading-tight">{formatCents(w.balance)}</div>
            <div className="num mt-1 text-xs text-slate-500">{w.id}</div>
            {w.name === "Savings" && <InterestEstimate balance={w.balance} />}
          </Card>
        ))}
        <div className="flex flex-col gap-3 rounded-xl bg-indigo-700 p-5 text-white">
          <div className="text-[13px] text-indigo-200">Quick actions</div>
          <div className="flex gap-2.5">
            <Link href="/transfer" className="flex h-11 flex-1 items-center justify-center rounded-lg bg-white text-sm font-semibold text-indigo-800 hover:bg-indigo-50">
              Send money
            </Link>
            <Link href="/beneficiaries" className="flex h-11 flex-1 items-center justify-center rounded-lg border border-indigo-300 text-sm font-semibold hover:bg-indigo-600">
              Beneficiaries
            </Link>
          </div>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold">Recent activity</h2>
          <Link href="/transactions" className="text-sm font-medium text-indigo-700 hover:underline">View all</Link>
        </div>
        {recent.isPending ? (
          <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : recent.isError ? (
          <div className="p-5"><ErrorBox error={recent.error} onRetry={() => recent.refetch()} /></div>
        ) : recent.data.items.length === 0 ? (
          <Empty>No activity yet. Send some simulated money to get started.</Empty>
        ) : (
          <TxnTable items={recent.data.items} />
        )}
      </Card>
    </div>
  );
}

export default function Page() {
  return <CustomerOnly>{(me) => <Dashboard me={me} />}</CustomerOnly>;
}
