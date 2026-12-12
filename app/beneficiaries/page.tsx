"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { CustomerOnly } from "@/components/customer-only";
import { Card, Empty, ErrorBox, PageTitle, Skeleton, buttonClass, inputClass } from "@/components/ui";
import { api, type Beneficiary } from "@/lib/client";

function Beneficiaries() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["beneficiaries"],
    queryFn: () => api<{ beneficiaries: Beneficiary[] }>("/api/beneficiaries"),
  });
  const [walletId, setWalletId] = useState("");
  const [nickname, setNickname] = useState("");
  const [touched, setTouched] = useState(false);
  const walletErr = walletId.trim() ? null : "Enter a wallet id";
  const nickErr = nickname.trim() ? null : "Enter a nickname";

  const refresh = () => qc.invalidateQueries({ queryKey: ["beneficiaries"] });
  const add = useMutation({
    mutationFn: () => api("/api/beneficiaries", { method: "POST", json: { walletId: walletId.trim(), nickname } }),
    onSuccess: () => { setWalletId(""); setNickname(""); setTouched(false); refresh(); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/beneficiaries/${id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <Card className="overflow-hidden">
        <h2 className="border-b border-slate-200 px-5 py-4 text-base font-semibold">Saved beneficiaries</h2>
        {list.isPending ? (
          <div className="space-y-3 p-5">{[0, 1].map((i) => <Skeleton key={i} className="h-10" />)}</div>
        ) : list.isError ? (
          <div className="p-5"><ErrorBox error={list.error} onRetry={() => list.refetch()} /></div>
        ) : list.data.beneficiaries.length === 0 ? (
          <Empty>No beneficiaries yet. Add one with the form.</Empty>
        ) : (
          <ul>
            {list.data.beneficiaries.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-4 border-t border-slate-100 px-5 py-3 first:border-t-0">
                <div>
                  <div className="font-medium">{b.nickname}</div>
                  <div className="text-sm text-slate-500">{b.ownerName} · {b.walletName} · <span className="num">{b.walletId}</span></div>
                </div>
                <button
                  onClick={() => remove.mutate(b.id)} disabled={remove.isPending}
                  className="h-9 rounded-md border border-slate-300 px-3 text-sm text-slate-700 hover:bg-slate-50"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {remove.isError && <div className="p-5 pt-0"><ErrorBox error={remove.error} /></div>}
      </Card>

      <Card className="h-fit p-5">
        <h2 className="mb-4 text-base font-semibold">Add beneficiary</h2>
        <form
          noValidate className="flex flex-col gap-4"
          onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!walletErr && !nickErr) add.mutate(); }}
        >
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="wallet">Wallet id</label>
            <input id="wallet" className={`${inputClass} num`} value={walletId} onChange={(e) => setWalletId(e.target.value)}
              placeholder="w_bob_main" aria-invalid={touched && !!walletErr} />
            {touched && walletErr && <span className="font-normal text-rose-700">{walletErr}</span>}
            <span className="font-normal text-slate-500">Demo wallets: <span className="num">w_alice_main</span>, <span className="num">w_bob_main</span></span>
          </div>
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="nick">Nickname</label>
            <input id="nick" className={inputClass} maxLength={40} value={nickname} onChange={(e) => setNickname(e.target.value)}
              placeholder="Bob" aria-invalid={touched && !!nickErr} />
            {touched && nickErr && <span className="font-normal text-rose-700">{nickErr}</span>}
          </div>
          {add.isError && <ErrorBox error={add.error} />}
          <button type="submit" className={buttonClass} disabled={add.isPending}>{add.isPending ? "Saving…" : "Save beneficiary"}</button>
        </form>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Beneficiaries</PageTitle>
      <CustomerOnly>{() => <Beneficiaries />}</CustomerOnly>
    </>
  );
}
