"use client";

import { useQuery } from "@tanstack/react-query";
import { OpsOnly } from "@/components/ops-only";
import { Card, Empty, ErrorBox, PageTitle, Skeleton } from "@/components/ui";
import { api } from "@/lib/client";

type Alert = {
  id: string; walletId: string; transactionId: string | null; score: number; reasons: string[];
  createdAt: string; ownerName: string;
};
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });

function Risk() {
  const q = useQuery({ queryKey: ["ops", "risk"], queryFn: () => api<{ alerts: Alert[] }>("/api/ops/risk-alerts") });
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold">Flagged transfers</h2>
        <p className="mt-1 text-xs text-slate-500">Scores come from the Python risk service. They are decision support, not proof of fraud.</p>
      </div>
      {q.isPending ? (
        <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : q.data.alerts.length === 0 ? (
        <Empty>No risk alerts. Large, rapid or first-time transfers get flagged here.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="text-left text-slate-500">
              <th className="px-5 py-2.5 font-medium">When</th><th className="font-medium">Customer</th>
              <th className="font-medium">Score</th><th className="pr-5 font-medium">Reasons</th>
            </tr></thead>
            <tbody>
              {q.data.alerts.map((a) => (
                <tr key={a.id} className="border-t border-slate-100 align-top">
                  <td className="px-5 py-3 whitespace-nowrap">{when.format(new Date(a.createdAt))}</td>
                  <td className="py-3">{a.ownerName}<div className="num text-xs text-slate-400">{a.transactionId ?? a.walletId}</div></td>
                  <td className="py-3">
                    <span className={`num rounded-full px-2.5 py-0.5 text-xs font-semibold ${a.score >= 70 ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>{a.score}</span>
                  </td>
                  <td className="py-3 pr-5"><ul className="list-disc pl-4 text-slate-600">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Risk alerts</PageTitle>
      <OpsOnly><Risk /></OpsOnly>
    </>
  );
}
