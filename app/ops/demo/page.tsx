"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import { Card, ErrorBox, PageTitle, buttonClass, secondaryButtonClass } from "@/components/ui";
import { api } from "@/lib/client";
import { formatCents } from "@/lib/money";

type Scenario = "concurrent" | "webhooks" | "settlement" | "reversal";
type Result = {
  scenario: Scenario; title: string; ms: number; ledgerBefore: number; ledgerAfter: number;
  steps: { label: string; ok: boolean; detail: string }[];
  checks: { label: string; pass: boolean }[];
};

const cards: { id: Scenario; title: string; blurb: string }[] = [
  { id: "concurrent", title: "Concurrent transfers",
    blurb: "Six transfers race for Alice's wallet; only the ones that fit are posted. Then one transfer is retried three times at once with the same idempotency key." },
  { id: "webhooks", title: "Duplicate payment webhooks",
    blurb: "A top-up's success webhook arrives three times at once, is replayed later, and is replayed again with a forged signature." },
  { id: "settlement", title: "Failed settlement",
    blurb: "Settlement fails for a credited top-up: it is reversed. A second one fails after Bob spent the money, so the reversal is refused and reconciliation shows a break." },
  { id: "reversal", title: "Reversal",
    blurb: "Ops reverse a transfer with mirrored ledger legs, then try to reverse it again and are refused." },
];

function Mark({ ok }: { ok: boolean }) {
  return (
    <span aria-label={ok ? "pass" : "fail"}
      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${ok ? "bg-green-100 text-green-800" : "bg-rose-100 text-rose-800"}`}>
      {ok ? "✓" : "✕"}
    </span>
  );
}

function ScenarioCard({ id, title, blurb }: (typeof cards)[number]) {
  const qc = useQueryClient();
  const run = useMutation({
    mutationFn: () => api<Result>("/api/ops/demo", { method: "POST", json: { scenario: id } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["ops"] }),
  });
  const r = run.data;
  const allPass = r?.checks.every((c) => c.pass);

  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-slate-600">{blurb}</p>
        </div>
        <button className={`${buttonClass} shrink-0`} onClick={() => run.mutate()} disabled={run.isPending}>
          {run.isPending ? "Running…" : r ? "Run again" : "Run"}
        </button>
      </div>
      <div className="flex-1 px-5 py-4 text-sm">
        {run.isPending ? (
          <p className="text-slate-500">Running against the live ledger. This can take a few seconds.</p>
        ) : run.isError ? (
          <ErrorBox error={run.error} onRetry={() => run.mutate()} />
        ) : !r ? (
          <p className="text-slate-400">Not run yet.</p>
        ) : (
          <div className="flex flex-col gap-4">
            <ol className="flex flex-col gap-2">
              {r.steps.map((s, i) => (
                <li key={i} className="flex gap-2">
                  <span className="num w-5 shrink-0 text-right text-slate-400">{i + 1}.</span>
                  <div><span className="font-medium">{s.label}.</span> <span className={s.ok ? "text-slate-600" : "text-rose-700"}>{s.detail}</span></div>
                </li>
              ))}
            </ol>
            <div className={`rounded-lg border p-3 ${allPass ? "border-green-200 bg-green-50" : "border-rose-200 bg-rose-50"}`}>
              <div className="mb-2 text-xs font-semibold tracking-wider text-slate-500 uppercase">
                Checks {allPass ? "passed" : "failed"} · {(r.ms / 1000).toFixed(1)} s
              </div>
              <ul className="flex flex-col gap-1.5">
                {r.checks.map((c) => (
                  <li key={c.label} className="flex gap-2"><Mark ok={c.pass} /><span>{c.label}</span></li>
                ))}
              </ul>
              <p className="num mt-2 text-xs text-slate-500">
                Ledger total before {formatCents(r.ledgerBefore)} · after {formatCents(r.ledgerAfter)}
              </p>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

function Reset() {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const reset = useMutation({
    mutationFn: () => api<{ ok: true }>("/api/ops/demo/reset", { method: "POST" }),
    onSettled: () => { setConfirming(false); qc.invalidateQueries(); },
  });
  return (
    <div className="flex flex-wrap items-center gap-3">
      {confirming ? (
        <>
          <span className="text-sm text-slate-600">Wipe all data and restore the seeded balances?</span>
          <button className={buttonClass} onClick={() => reset.mutate()} disabled={reset.isPending}>
            {reset.isPending ? "Resetting…" : "Yes, reset"}
          </button>
          <button className={secondaryButtonClass} onClick={() => setConfirming(false)} disabled={reset.isPending}>Cancel</button>
        </>
      ) : (
        <button className={secondaryButtonClass} onClick={() => setConfirming(true)}>Reset demo data</button>
      )}
      {reset.isSuccess && !confirming && <span className="text-sm text-green-700">Demo data restored.</span>}
      {reset.isError && <ErrorBox error={reset.error} />}
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="The four capstone scenarios, run against the real ledger, webhook and reversal code. Each run ends with invariant checks.">
        Capstone demo
      </PageTitle>
      <OpsOnly>
        <div className="flex flex-col gap-6">
          <Reset />
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            {cards.map((c) => <ScenarioCard key={c.id} {...c} />)}
          </div>
        </div>
      </OpsOnly>
    </>
  );
}
