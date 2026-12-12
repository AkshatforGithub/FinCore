"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { CustomerOnly } from "@/components/customer-only";
import { Card, DisputeChip, Empty, ErrorBox, PageTitle, Skeleton } from "@/components/ui";
import { api, type Dispute } from "@/lib/client";
import { formatCents } from "@/lib/money";

const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function Disputes() {
  const q = useQuery({ queryKey: ["disputes", "mine"], queryFn: () => api<{ disputes: Dispute[] }>("/api/disputes") });
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold">Your disputes</h2>
        <p className="mt-1 text-xs text-slate-500">
          To dispute a payment, open <Link href="/transactions" className="text-indigo-700 underline">Transactions</Link> and choose Dispute.
        </p>
      </div>
      {q.isPending ? (
        <div className="space-y-3 p-5">{[0, 1].map((i) => <Skeleton key={i} className="h-12" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : q.data.disputes.length === 0 ? (
        <Empty>You haven&apos;t disputed anything.</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.disputes.map((d) => (
            <li key={d.id} className="flex flex-col gap-1 px-5 py-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  {d.txnNote || d.txnType} <span className="text-slate-400">· {when.format(new Date(d.createdAt))}</span>
                  <div className="num text-xs text-slate-400">{d.id} · {d.transactionId}</div>
                </div>
                <div className="flex items-center gap-3">
                  <DisputeChip status={d.status} />
                  <span className="num">{formatCents(d.amount)}</span>
                </div>
              </div>
              <p className="text-slate-600">“{d.reason}”</p>
              {d.status !== "open" && (
                <p className={d.status === "resolved" ? "text-green-800" : "text-slate-600"}>
                  {d.status === "resolved" ? "Resolved" : "Rejected"} by {d.resolvedByName}: {d.resolutionNote}
                  {d.reversalId && <> · money returned (<span className="num">{d.reversalId}</span>)</>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Disputes</PageTitle>
      <CustomerOnly>{() => <Disputes />}</CustomerOnly>
    </>
  );
}
