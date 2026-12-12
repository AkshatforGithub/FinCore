"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CustomerOnly } from "@/components/customer-only";
import { IntentChip, Simulator } from "@/components/payments";
import { Card, Empty, ErrorBox, PageTitle, Skeleton, buttonClass, inputClass } from "@/components/ui";
import { api, type Me, type Topup } from "@/lib/client";
import { formatCents, parseDollars } from "@/lib/money";

const MAX = 500_000;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function TopupPage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const [walletId, setWallet] = useState(me.wallets[0]?.id ?? "");
  const [amountText, setAmount] = useState("");
  const [touched, setTouched] = useState(false);
  const key = useRef(crypto.randomUUID());

  const list = useQuery({ queryKey: ["topups"], queryFn: () => api<{ topups: Topup[] }>("/api/topups") });

  const cents = parseDollars(amountText);
  const amountError =
    !amountText ? "Enter an amount"
    : cents === null ? "Use a number with up to 2 decimals"
    : cents <= 0 ? "Amount must be more than zero"
    : cents > MAX ? `The demo limit is ${formatCents(MAX)} per top-up`
    : null;

  const create = useMutation({
    mutationFn: () =>
      api<{ intent: Topup; replayed: boolean }>("/api/topups", {
        method: "POST", headers: { "idempotency-key": key.current }, json: { walletId, amount: cents },
      }),
    onSuccess: () => {
      key.current = crypto.randomUUID();
      setAmount("");
      setTouched(false);
      qc.invalidateQueries({ queryKey: ["topups"] });
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!amountError) create.mutate();
  }

  const walletName = (id: string) => me.wallets.find((w) => w.id === id)?.name ?? id;

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)]">
      <Card className="h-fit p-6">
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Into
            <select className={inputClass} value={walletId} onChange={(e) => setWallet(e.target.value)}>
              {me.wallets.map((w) => <option key={w.id} value={w.id}>{w.name} · {formatCents(w.balance)}</option>)}
            </select>
          </label>
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="amount">Amount (USD)</label>
            <input id="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" className={`${inputClass} num`}
              value={amountText} onChange={(e) => setAmount(e.target.value)} onBlur={() => setTouched(true)}
              aria-invalid={touched && !!amountError} aria-describedby="amount-err" />
            {touched && amountError && <span id="amount-err" className="font-normal text-rose-700">{amountError}</span>}
          </div>
          {create.isError && <ErrorBox error={create.error} />}
          <button type="submit" className={buttonClass} disabled={create.isPending}>
            {create.isPending ? "Creating…" : "Pay with simulated card"}
          </button>
          <p className="text-xs text-slate-500">
            This creates a payment with a fake provider. Your wallet is credited only when the provider&apos;s signed
            webhook confirms it. Use the buttons on the right to play the provider.
          </p>
        </form>
      </Card>

      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 className="text-base font-semibold">Your top-ups</h2>
        </div>
        {list.isPending ? (
          <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : list.isError ? (
          <div className="p-5"><ErrorBox error={list.error} onRetry={() => list.refetch()} /></div>
        ) : list.data.topups.length === 0 ? (
          <Empty>No top-ups yet.</Empty>
        ) : (
          <ul className="divide-y divide-slate-100">
            {list.data.topups.map((t) => (
              <li key={t.id} className="flex flex-col gap-3 px-5 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-sm">{walletName(t.walletId)} <span className="text-slate-400">· {when.format(new Date(t.createdAt))}</span></div>
                    <div className="num text-xs text-slate-400">{t.id}{t.transactionId && <> · {t.transactionId}</>}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <IntentChip status={t.status} />
                    <span className={`num text-sm ${t.status === "failed" ? "text-slate-500 line-through" : "text-green-700"}`}>
                      + {formatCents(t.amount)}
                    </span>
                  </div>
                </div>
                {t.failureReason && <p className="text-xs text-rose-700">{t.failureReason}</p>}
                {t.status === "created" && (
                  <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/50 p-3">
                    <div className="mb-2 text-xs font-semibold text-amber-800">Simulated provider</div>
                    <Simulator intentId={t.id} actions={["succeed", "fail"]} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle sub="Add simulated money through a fake card provider.">Top up</PageTitle>
      <CustomerOnly>{(me) => <TopupPage me={me} />}</CustomerOnly>
    </>
  );
}
