"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CustomerOnly } from "@/components/customer-only";
import { Card, ErrorBox, PageTitle, buttonClass, inputClass } from "@/components/ui";
import { ApiError, api, type Beneficiary, type Me } from "@/lib/client";
import { formatCents, parseDollars } from "@/lib/money";

const MAX = 1_000_000;

function TransferForm({ me }: { me: Me }) {
  const qc = useQueryClient();
  const bens = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => api<{ beneficiaries: Beneficiary[] }>("/api/beneficiaries"),
  });
  const [fromWalletId, setFrom] = useState(me.wallets[0]?.id ?? "");
  const [beneficiaryId, setBen] = useState("");
  const [amountText, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [touched, setTouched] = useState(false);
  // One idempotency key per transfer attempt: a double click or retry can't send twice.
  const key = useRef(crypto.randomUUID());

  const from = me.wallets.find((w) => w.id === fromWalletId);
  const cents = parseDollars(amountText);
  const validForFee = cents !== null && cents > 0 && cents <= MAX;

  // Fee preview from the Python service (debounced). If it's unreachable we say so;
  // the server charges the real fee, or waives it if the service is down.
  const [debounced, setDebounced] = useState<number | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(validForFee ? cents : null), 350);
    return () => clearTimeout(t);
  }, [cents, validForFee]);
  const feeQuote = useQuery({
    queryKey: ["fee", debounced],
    enabled: debounced !== null,
    retry: false,
    queryFn: () => api<{ fee: number }>("/api/py/fees", { method: "POST", json: { amount: debounced } }),
  });
  const fee = debounced !== null && debounced === cents ? feeQuote.data?.fee : undefined;
  const total = cents !== null ? cents + (fee ?? 0) : null;
  const amountError =
    !amountText ? "Enter an amount"
    : cents === null ? "Use a number with up to 2 decimals"
    : cents <= 0 ? "Amount must be more than zero"
    : cents > MAX ? `The demo limit is ${formatCents(MAX)} per transfer`
    : from && (total ?? cents) > from.balance ? `Exceeds available balance (${formatCents(from.balance)})${fee ? " including the fee" : ""}`
    : null;
  const benError = !beneficiaryId ? "Choose who to pay" : null;

  const send = useMutation({
    mutationFn: () =>
      api<{ transaction: { id: string }; replayed: boolean; fee: number | null; feeWaived: boolean }>("/api/transfers", {
        method: "POST",
        headers: { "idempotency-key": key.current },
        json: { fromWalletId, beneficiaryId, amount: cents, note },
      }),
    onSuccess: () => {
      key.current = crypto.randomUUID();
      setAmount("");
      setNote("");
      setTouched(false);
      qc.invalidateQueries({ queryKey: ["me"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (amountError || benError) return;
    send.mutate();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card className="p-6">
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            From
            <select className={inputClass} value={fromWalletId} onChange={(e) => setFrom(e.target.value)}>
              {me.wallets.map((w) => (
                <option key={w.id} value={w.id}>{w.name} · {formatCents(w.balance)}</option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="ben">To</label>
            <select
              id="ben" className={inputClass} value={beneficiaryId} onChange={(e) => setBen(e.target.value)}
              aria-invalid={touched && !!benError} aria-describedby="ben-err" disabled={bens.isPending}
            >
              <option value="">{bens.isPending ? "Loading…" : "Choose a beneficiary"}</option>
              {bens.data?.beneficiaries.map((b) => (
                <option key={b.id} value={b.id}>{b.nickname} ({b.ownerName} · {b.walletName})</option>
              ))}
            </select>
            {bens.isError && <ErrorBox error={bens.error} onRetry={() => bens.refetch()} />}
            {bens.data?.beneficiaries.length === 0 && (
              <span className="font-normal text-slate-500">
                No beneficiaries yet. <Link href="/beneficiaries" className="text-indigo-700 underline">Add one</Link>.
              </span>
            )}
            {touched && benError && <span id="ben-err" className="font-normal text-rose-700">{benError}</span>}
          </div>

          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="amount">Amount (USD)</label>
            <input
              id="amount" inputMode="decimal" autoComplete="off" placeholder="0.00" className={`${inputClass} num`}
              value={amountText} onChange={(e) => setAmount(e.target.value)} onBlur={() => setTouched(true)}
              aria-invalid={touched && !!amountError} aria-describedby="amount-err"
            />
            {touched && amountError && <span id="amount-err" className="font-normal text-rose-700">{amountError}</span>}
          </div>

          <label className="flex flex-col gap-1.5 text-sm font-medium">
            <span>Note <span className="font-normal text-slate-500">(optional)</span></span>
            <input className={inputClass} maxLength={140} value={note} onChange={(e) => setNote(e.target.value)} placeholder="December rent" />
          </label>

          {send.isError && <ErrorBox error={send.error} />}
          {send.isSuccess && (
            <div role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
              {send.data.replayed ? "Already sent earlier" : "Sent"}: transaction{" "}
              <span className="num">{send.data.transaction.id}</span>
              {send.data.feeWaived ? " (fee waived: calculation service unavailable)" : ""}. The ledger stays balanced.{" "}
              <Link href="/transactions" className="underline">View transactions</Link>
            </div>
          )}

          <div className="flex justify-end">
            <button type="submit" className={buttonClass} disabled={send.isPending}>
              {send.isPending ? "Sending…" : "Confirm transfer"}
            </button>
          </div>
        </form>
      </Card>

      <Card className="h-fit p-5 text-sm">
        <h2 className="mb-3 font-semibold">Summary</h2>
        <dl className="space-y-2">
          <div className="flex justify-between"><dt className="text-slate-500">Amount</dt><dd className="num">{validForFee ? formatCents(cents!) : "-"}</dd></div>
          <div className="flex justify-between">
            <dt className="text-slate-500">Fee</dt>
            <dd className="num">
              {!validForFee ? "-" : fee !== undefined ? formatCents(fee) : feeQuote.isError ? <span className="text-amber-700">unavailable</span> : "…"}
            </dd>
          </div>
          <div className="flex justify-between border-t border-slate-100 pt-2 font-semibold">
            <dt>Total debit</dt><dd className="num">{validForFee && total !== null ? formatCents(total) : "-"}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs text-slate-500">
          Fee: 0.3% of the amount, min $0.10, max $5.00 (calculated by the Python service). If that service is
          down the fee is waived. Transfers post instantly to the double-entry ledger. Money is simulated.
        </p>
        {send.error instanceof ApiError && send.error.requestId && (
          <p className="num mt-2 text-xs text-slate-400">request {send.error.requestId}</p>
        )}
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Send money</PageTitle>
      <CustomerOnly>{(me) => <TransferForm me={me} />}</CustomerOnly>
    </>
  );
}
