"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import {
  Card, Empty, ErrorBox, Modal, PageTitle, Skeleton, StatusChip, buttonClass, inputClass, secondaryButtonClass,
} from "@/components/ui";
import { api, type OpsTxn } from "@/lib/client";
import { formatCents, formatSigned } from "@/lib/money";

const statuses = ["", "posted", "reversed"] as const;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function ReverseDialog({ txn, onClose }: { txn: OpsTxn; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const error = reason.trim().length < 3 ? "Give a reason" : null;
  const run = useMutation({
    mutationFn: () => api<{ transaction: { id: string } }>(`/api/ops/transactions/${txn.id}/reverse`, { method: "POST", json: { reason } }),
    onSuccess: () => qc.invalidateQueries(),
  });
  return (
    <Modal title="Reverse transaction" onClose={onClose}>
      {run.isSuccess ? (
        <div className="flex flex-col gap-4 text-sm">
          <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-green-800">
            Reversed by <span className="num">{run.data.transaction.id}</span>. Mirrored entries were posted; the original is untouched.
          </p>
          <div className="flex justify-end"><button className={buttonClass} onClick={onClose}>Done</button></div>
        </div>
      ) : (
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!error) run.mutate(); }}>
          <p className="text-sm text-slate-600">
            Posts the mirror image of <span className="num">{txn.id}</span> ({formatCents(txn.amount)}). A transaction can be reversed only once,
            and it fails if a customer wallet would go below zero.
          </p>
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="rev-reason">Reason</label>
            <input id="rev-reason" autoFocus className={inputClass} maxLength={200} value={reason}
              onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)}
              aria-invalid={touched && !!error} aria-describedby="rev-err" />
            {touched && error && <span id="rev-err" className="font-normal text-rose-700">{error}</span>}
          </div>
          {run.isError && <ErrorBox error={run.error} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButtonClass} onClick={onClose}>Cancel</button>
            <button type="submit" className={buttonClass} disabled={run.isPending}>{run.isPending ? "Reversing…" : "Reverse"}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Transactions() {
  const [status, setStatus] = useState<(typeof statuses)[number]>("");
  const [reversing, setReversing] = useState<OpsTxn | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["ops", "transactions", status],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: "25" });
      if (status) p.set("status", status);
      if (pageParam) p.set("cursor", pageParam);
      return api<{ items: OpsTxn[]; nextCursor: string | null }>(`/api/ops/transactions?${p}`);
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
        <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : items.length === 0 ? (
        <Empty>No transactions{status ? ` with status “${status}”` : ""}.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="text-left text-slate-500">
              <th className="px-5 py-2.5 font-medium">When</th><th className="font-medium">Transaction</th>
              <th className="font-medium">Entries</th><th className="font-medium">Status</th>
              <th className="text-right font-medium">Amount</th><th className="pr-5"><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.id} className="border-t border-slate-100 align-top">
                  <td className="px-5 py-3 whitespace-nowrap">{when.format(new Date(t.createdAt))}</td>
                  <td className="py-3">
                    <span className="capitalize">{t.type}</span>{t.description && <span className="text-slate-500"> · {t.description}</span>}
                    <div className="num text-xs text-slate-400">
                      {t.id} · by {t.initiatedBy}
                      {t.reversesId && <> · reverses {t.reversesId}</>}
                      {t.reversedById && <> · reversed by {t.reversedById}</>}
                    </div>
                    {t.openDisputeId && <div className="text-xs font-semibold text-amber-800">Open dispute {t.openDisputeId}</div>}
                  </td>
                  <td className="py-3 text-xs">
                    {t.legs.map((l) => (
                      <div key={l.walletId} className="flex justify-between gap-3">
                        <span className="text-slate-500">{l.owner ? `${l.owner} · ` : ""}{l.walletId}</span>
                        <span className={`num ${l.amount < 0 ? "text-rose-700" : "text-green-700"}`}>{formatSigned(l.amount)}</span>
                      </div>
                    ))}
                  </td>
                  <td className="py-3 pl-4"><StatusChip status={t.status} /></td>
                  <td className={`num py-3 text-right ${t.status === "reversed" ? "text-slate-500 line-through" : ""}`}>{formatCents(t.amount)}</td>
                  <td className="py-3 pr-5 text-right">
                    {t.status === "posted" && t.type !== "reversal" && (
                      <button className="text-sm font-medium text-indigo-700 hover:underline" onClick={() => setReversing(t)}>Reverse</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.hasNextPage && (
            <div className="flex justify-center border-t border-slate-100 p-4">
              <button className={secondaryButtonClass} onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                {q.isFetchingNextPage ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </div>
      )}
      {reversing && <ReverseDialog txn={reversing} onClose={() => setReversing(null)} />}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Every transaction with its ledger entries. Reversals post mirrored entries; nothing is edited.">Transactions</PageTitle>
      <OpsOnly><Transactions /></OpsOnly>
    </>
  );
}
