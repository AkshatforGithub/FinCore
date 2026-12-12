"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import { IntentChip, Simulator, simActions } from "@/components/payments";
import { Card, Empty, ErrorBox, PageTitle, Skeleton } from "@/components/ui";
import { api, type ReconRow, type ReconSummary } from "@/lib/client";
import { formatCents } from "@/lib/money";

type ProviderEventRow = { id: string; providerEventId: string; type: string; intentId: string; outcome: string; receivedAt: string };
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Payments() {
  const [open, setOpen] = useState<string | null>(null);
  const intents = useQuery({
    queryKey: ["ops", "reconciliation"],
    queryFn: () => api<{ summary: ReconSummary; items: ReconRow[] }>("/api/ops/reconciliation"),
  });
  const events = useQuery({
    queryKey: ["ops", "provider-events"],
    queryFn: () => api<{ events: ProviderEventRow[] }>("/api/ops/provider-events"),
  });

  return (
    <div className="flex flex-col gap-6">
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold">Payment intents</h2>
          <p className="mt-1 text-xs text-slate-500">
            Play the provider: each button signs an event with the shared secret and delivers it to the webhook.
            Customers create intents on their Top up page.
          </p>
        </div>
        {intents.isPending ? (
          <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : intents.isError ? (
          <div className="p-5"><ErrorBox error={intents.error} onRetry={() => intents.refetch()} /></div>
        ) : intents.data.items.length === 0 ? (
          <Empty>No payment intents yet. Act as Alice or Bob and start a top-up.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {intents.data.items.map((i) => (
              <li key={i.intentId} className="px-5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm">
                    {i.ownerName} <span className="text-slate-400">· {i.walletId}</span>
                    <div className="num text-xs text-slate-400">{i.intentId}{i.transactionId && <> · {i.transactionId}</>} · {i.eventCount} events</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <IntentChip status={i.intentStatus} />
                    <span className="num text-sm">{formatCents(i.amount)}</span>
                    <button className="text-sm font-medium text-indigo-700 hover:underline"
                      onClick={() => setOpen(open === i.intentId ? null : i.intentId)} aria-expanded={open === i.intentId}>
                      {open === i.intentId ? "Close" : "Provider…"}
                    </button>
                  </div>
                </div>
                {i.failureReason && <p className="mt-1 text-xs text-rose-700">{i.failureReason}</p>}
                {open === i.intentId && (
                  <div className="mt-3 rounded-lg border border-dashed border-amber-300 bg-amber-50/50 p-3">
                    <Simulator intentId={i.intentId} showOptions />
                    <ul className="mt-2 text-[11px] text-slate-500">
                      {simActions.map((a) => <li key={a.action}><b>{a.label}</b>: {a.hint}</li>)}
                    </ul>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4"><h2 className="text-base font-semibold">Webhook events received</h2></div>
        {events.isPending ? (
          <div className="space-y-3 p-5">{[0, 1].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : events.isError ? (
          <div className="p-5"><ErrorBox error={events.error} onRetry={() => events.refetch()} /></div>
        ) : events.data.events.length === 0 ? (
          <Empty>No webhooks yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="text-left text-slate-500">
                <th className="px-5 py-2.5 font-medium">Received</th><th className="font-medium">Event</th>
                <th className="font-medium">Intent</th><th className="pr-5 font-medium">Outcome</th>
              </tr></thead>
              <tbody>
                {events.data.events.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100">
                    <td className="px-5 py-2.5 whitespace-nowrap">{when.format(new Date(e.receivedAt))}</td>
                    <td>{e.type}<div className="num text-xs text-slate-400">{e.providerEventId}</div></td>
                    <td className="num text-xs">{e.intentId}</td>
                    <td className={`pr-5 text-xs ${e.outcome.startsWith("ignored") ? "text-slate-500" : "text-green-800"}`}>{e.outcome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          Each provider event id is stored once (unique index). Redeliveries are acknowledged with 200 and change nothing.
        </p>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Simulated card provider: payment intents and the webhooks it sent.">Payments</PageTitle>
      <OpsOnly><Payments /></OpsOnly>
    </>
  );
}
