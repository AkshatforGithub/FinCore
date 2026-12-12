"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CustomerOnly } from "@/components/customer-only";
import { DisputeDialog, canDispute } from "@/components/dispute-dialog";
import { TxnTable } from "@/components/txn-table";
import { Card, Empty, ErrorBox, PageTitle, Skeleton, secondaryButtonClass } from "@/components/ui";
import { api, type Txn } from "@/lib/client";

const statuses = ["", "posted", "pending", "failed", "reversed"] as const;

function Transactions() {
  const [status, setStatus] = useState<(typeof statuses)[number]>("");
  const [disputing, setDisputing] = useState<Txn | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["transactions", "list", status],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: "20" });
      if (status) p.set("status", status);
      if (pageParam) p.set("cursor", pageParam);
      return api<{ items: Txn[]; nextCursor: string | null }>(`/api/transactions?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold">All transactions</h2>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Status
          <select className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}>
            {statuses.map((s) => <option key={s} value={s}>{s ? s[0].toUpperCase() + s.slice(1) : "All"}</option>)}
          </select>
        </label>
      </div>
      {q.isPending ? (
        <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : items.length === 0 ? (
        <Empty>No transactions{status ? ` with status “${status}”` : ""}.</Empty>
      ) : (
        <>
          <TxnTable items={items} actions={(t) => canDispute(t) ? (
            <button className="text-sm font-medium text-indigo-700 hover:underline" onClick={() => setDisputing(t)}>
              Dispute
            </button>
          ) : null} />
          {q.hasNextPage && (
            <div className="flex justify-center border-t border-slate-100 p-4">
              <button className={secondaryButtonClass} onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                {q.isFetchingNextPage ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}
      {disputing && <DisputeDialog txn={disputing} onClose={() => setDisputing(null)} />}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Transactions</PageTitle>
      <CustomerOnly>{() => <Transactions />}</CustomerOnly>
    </>
  );
}
