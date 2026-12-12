"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorBox } from "@/components/ui";
import { api, type IntentStatus, type ReconRow, type SimAction, type SimResult } from "@/lib/client";

const intentChip: Record<IntentStatus, string> = {
  created: "bg-amber-100 text-amber-800",
  succeeded: "bg-indigo-50 text-indigo-700",
  settled: "bg-green-100 text-green-800",
  failed: "bg-rose-100 text-rose-800",
};
const intentLabel: Record<IntentStatus, string> = {
  created: "awaiting provider", succeeded: "succeeded", settled: "settled", failed: "failed",
};

export function IntentChip({ status }: { status: IntentStatus }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${intentChip[status]}`}>
      {intentLabel[status]}
    </span>
  );
}

const reconChip: Record<ReconRow["status"], string> = {
  matched: "bg-green-100 text-green-800",
  pending: "bg-amber-100 text-amber-800",
  break: "bg-rose-100 text-rose-800",
};

export function ReconChip({ status }: { status: ReconRow["status"] }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${reconChip[status]}`}>
      {status}
    </span>
  );
}

export const simActions: { action: SimAction; label: string; hint: string }[] = [
  { action: "succeed", label: "Succeed", hint: "payment.succeeded: credits the wallet" },
  { action: "fail", label: "Fail", hint: "payment.failed: nothing is posted" },
  { action: "settle", label: "Settle", hint: "payment.settled for the full amount" },
  { action: "settle_short", label: "Settle short", hint: "payment.settled for 1% less: a reconciliation break" },
  { action: "settlement_failed", label: "Fail settlement", hint: "settlement.failed: the top-up is reversed" },
  { action: "replay", label: "Replay last event", hint: "redeliver the last event with the same id" },
];

const smallBtn =
  "inline-flex h-9 items-center rounded-md border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50";

/** Buttons that make the simulated provider send a signed webhook for one intent. */
export function Simulator({
  intentId, actions = simActions.map((a) => a.action), showOptions = false, onDone,
}: {
  intentId: string; actions?: SimAction[]; showOptions?: boolean; onDone?: () => void;
}) {
  const qc = useQueryClient();
  const [deliveries, setDeliveries] = useState(1);
  const [signature, setSignature] = useState<"valid" | "invalid" | "stale">("valid");
  const run = useMutation({
    mutationFn: (action: SimAction) =>
      api<SimResult>("/api/provider/simulate", { method: "POST", json: { intentId, action, deliveries, signature } }),
    onSettled: () => {
      qc.invalidateQueries();
      onDone?.();
    },
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {simActions.filter((a) => actions.includes(a.action)).map((a) => (
          <button key={a.action} title={a.hint} className={smallBtn} disabled={run.isPending}
            onClick={() => run.mutate(a.action)}>
            {a.label}
          </button>
        ))}
      </div>
      {showOptions && (
        <div className="flex flex-wrap gap-4 text-xs text-slate-600">
          <label className="flex items-center gap-1.5">
            Deliveries
            <select className="h-8 rounded-md border border-slate-300 bg-white px-2" value={deliveries}
              onChange={(e) => setDeliveries(Number(e.target.value))}>
              <option value={1}>1</option>
              <option value={2}>2 at once</option>
              <option value={3}>3 at once</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            Signature
            <select className="h-8 rounded-md border border-slate-300 bg-white px-2" value={signature}
              onChange={(e) => setSignature(e.target.value as typeof signature)}>
              <option value="valid">valid</option>
              <option value="invalid">invalid (tampered body)</option>
              <option value="stale">stale (1 hour old)</option>
            </select>
          </label>
        </div>
      )}
      {run.isPending && <p className="text-xs text-slate-500">Provider is sending the webhook…</p>}
      {run.isError && <ErrorBox error={run.error} />}
      {run.data && <DeliveryLog result={run.data} />}
    </div>
  );
}

export function DeliveryLog({ result }: { result: SimResult }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
      <div className="num text-slate-500">{result.event.type} · {result.event.id}</div>
      <ol className="mt-1 space-y-0.5">
        {result.deliveries.map((d, i) => (
          <li key={i} className={d.ok ? (d.duplicate ? "text-slate-600" : "text-green-800") : "text-rose-700"}>
            Delivery {i + 1}: {d.ok ? d.outcome : `${d.code}: ${d.message}`}
          </li>
        ))}
      </ol>
    </div>
  );
}
