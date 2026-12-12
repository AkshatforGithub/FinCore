"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { ErrorBox, Modal, buttonClass, secondaryButtonClass, textareaClass } from "@/components/ui";
import { api, type Txn } from "@/lib/client";
import { formatCents } from "@/lib/money";

export const canDispute = (t: Txn) => t.status === "posted" && t.type !== "reversal";

export function DisputeDialog({ txn, onClose }: { txn: Txn; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const error = reason.trim().length < 5 ? "Tell us what went wrong (at least 5 characters)" : null;
  const send = useMutation({
    mutationFn: () => api("/api/disputes", { method: "POST", json: { transactionId: txn.id, reason } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["disputes"] }),
  });

  return (
    <Modal title="Dispute transaction" onClose={onClose}>
      {send.isSuccess ? (
        <div className="flex flex-col gap-4 text-sm">
          <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-green-800">
            Dispute opened. The ops team will review it; if they agree, the money is reversed.
          </p>
          <div className="flex justify-end gap-2">
            <Link href="/disputes" className={secondaryButtonClass}>View disputes</Link>
            <button className={buttonClass} onClick={onClose}>Done</button>
          </div>
        </div>
      ) : (
        <form noValidate className="flex flex-col gap-4" onSubmit={(e) => {
          e.preventDefault();
          setTouched(true);
          if (!error) send.mutate();
        }}>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
            {txn.label}{txn.note && <span className="text-slate-500"> · {txn.note}</span>}
            <span className="num float-right">{formatCents(Math.abs(txn.net))}</span>
            <div className="num text-xs text-slate-400">{txn.id}</div>
          </div>
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            <label htmlFor="reason">What went wrong?</label>
            <textarea id="reason" autoFocus className={textareaClass} maxLength={500} value={reason}
              onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)}
              aria-invalid={touched && !!error} aria-describedby="reason-err"
              onKeyDown={(e) => e.key === "Escape" && onClose()} />
            {touched && error && <span id="reason-err" className="font-normal text-rose-700">{error}</span>}
          </div>
          {send.isError && <ErrorBox error={send.error} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButtonClass} onClick={onClose}>Cancel</button>
            <button type="submit" className={buttonClass} disabled={send.isPending}>
              {send.isPending ? "Sending…" : "Open dispute"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
