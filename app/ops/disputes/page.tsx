"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import {
  Card, DisputeChip, Empty, ErrorBox, Modal, PageTitle, Skeleton, StatusChip, buttonClass, secondaryButtonClass, textareaClass,
} from "@/components/ui";
import { api, type Dispute } from "@/lib/client";
import { formatCents } from "@/lib/money";

const filters = ["open", "resolved", "rejected", ""] as const;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
type Decision = "refund" | "resolve" | "reject";
const decisionLabel: Record<Decision, string> = {
  refund: "Resolve and reverse", resolve: "Resolve without reversal", reject: "Reject",
};

function DecideDialog({ dispute, decision, onClose }: { dispute: Dispute; decision: Decision; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  const error = note.trim().length < 3 ? "Add a short note for the customer" : null;
  const run = useMutation({
    mutationFn: () => api(`/api/ops/disputes/${dispute.id}`, {
      method: "POST",
      json: { decision: decision === "reject" ? "reject" : "resolve", note, reverse: decision === "refund" },
    }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  return (
    <Modal title={decisionLabel[decision]} onClose={onClose}>
      <form noValidate className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!error) run.mutate(); }}>
        <p className="text-sm text-slate-600">
          {decision === "refund"
            ? <>Reverses <span className="num">{dispute.transactionId}</span> ({formatCents(dispute.amount)}) and closes the dispute in one step. If the reversal can&apos;t post, nothing changes.</>
            : decision === "resolve" ? "Closes the dispute in the customer's favour without moving money."
            : "Closes the dispute. No money moves."}
        </p>
        <div className="flex flex-col gap-1.5 text-sm font-medium">
          <label htmlFor="note">Note</label>
          <textarea id="note" autoFocus className={textareaClass} maxLength={500} value={note}
            onChange={(e) => setNote(e.target.value)} onBlur={() => setTouched(true)}
            aria-invalid={touched && !!error} aria-describedby="note-err" onKeyDown={(e) => e.key === "Escape" && onClose()} />
          {touched && error && <span id="note-err" className="font-normal text-rose-700">{error}</span>}
        </div>
        {run.isError && <ErrorBox error={run.error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButtonClass} onClick={onClose}>Cancel</button>
          <button type="submit" className={buttonClass} disabled={run.isPending}>{run.isPending ? "Saving…" : decisionLabel[decision]}</button>
        </div>
      </form>
    </Modal>
  );
}

function Disputes() {
  const [filter, setFilter] = useState<(typeof filters)[number]>("open");
  const [deciding, setDeciding] = useState<{ dispute: Dispute; decision: Decision } | null>(null);
  const q = useQuery({
    queryKey: ["ops", "disputes", filter],
    queryFn: () => api<{ disputes: Dispute[] }>(`/api/ops/disputes${filter ? `?status=${filter}` : ""}`),
  });
  const link = "text-sm font-medium text-indigo-700 hover:underline";

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold">Customer disputes</h2>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Show
          <select className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" value={filter}
            onChange={(e) => setFilter(e.target.value as typeof filter)}>
            {filters.map((f) => <option key={f} value={f}>{f ? f[0].toUpperCase() + f.slice(1) : "All"}</option>)}
          </select>
        </label>
      </div>
      {q.isPending ? (
        <div className="space-y-3 p-5">{[0, 1].map((i) => <Skeleton key={i} className="h-14" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : q.data.disputes.length === 0 ? (
        <Empty>{filter === "open" ? "No open disputes. Customers raise them from their Transactions page." : "Nothing here."}</Empty>
      ) : (
        <ul className="divide-y divide-slate-100">
          {q.data.disputes.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 px-5 py-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  {d.openedByName} disputes a <span className="capitalize">{d.txnType}</span>
                  {d.txnNote && <span className="text-slate-500"> · {d.txnNote}</span>}
                  <span className="text-slate-400"> · {when.format(new Date(d.createdAt))}</span>
                  <div className="num text-xs text-slate-400">{d.id} · {d.transactionId}</div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusChip status={d.txnStatus} />
                  <DisputeChip status={d.status} />
                  <span className="num">{formatCents(d.amount)}</span>
                </div>
              </div>
              <p className="text-slate-600">“{d.reason}”</p>
              {d.status === "open" ? (
                <div className="flex flex-wrap gap-4">
                  {d.txnStatus === "posted" && <button className={link} onClick={() => setDeciding({ dispute: d, decision: "refund" })}>Resolve and reverse</button>}
                  <button className={link} onClick={() => setDeciding({ dispute: d, decision: "resolve" })}>Resolve without reversal</button>
                  <button className={link} onClick={() => setDeciding({ dispute: d, decision: "reject" })}>Reject</button>
                </div>
              ) : (
                <p className="text-slate-600">
                  {d.status === "resolved" ? "Resolved" : "Rejected"} by {d.resolvedByName}: {d.resolutionNote}
                  {d.reversalId && <> · reversed by <span className="num">{d.reversalId}</span></>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {deciding && <DecideDialog {...deciding} onClose={() => setDeciding(null)} />}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Review what customers dispute. Resolving with a reversal moves the money back in the same step.">Disputes</PageTitle>
      <OpsOnly><Disputes /></OpsOnly>
    </>
  );
}
