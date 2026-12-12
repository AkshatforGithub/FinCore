"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { OpsOnly } from "@/components/ops-only";
import { Card, Empty, ErrorBox, PageTitle, Skeleton, secondaryButtonClass } from "@/components/ui";
import { api, type AuditEntry } from "@/lib/client";

const entities = ["", "transaction", "dispute", "payment_intent", "provider_event"] as const;
const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Audit() {
  const [entity, setEntity] = useState<(typeof entities)[number]>("");
  const [open, setOpen] = useState<string | null>(null);
  const q = useInfiniteQuery({
    queryKey: ["ops", "audit", entity],
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: "50" });
      if (entity) p.set("entity", entity);
      if (pageParam) p.set("cursor", pageParam);
      return api<{ items: AuditEntry[]; nextCursor: string | null }>(`/api/ops/audit?${p}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <h2 className="text-base font-semibold">Audit log</h2>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Entity
          <select className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm" value={entity}
            onChange={(e) => setEntity(e.target.value as typeof entity)}>
            {entities.map((e) => <option key={e} value={e}>{e ? e.replace("_", " ") : "All"}</option>)}
          </select>
        </label>
      </div>
      {q.isPending ? (
        <div className="space-y-3 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
      ) : q.isError ? (
        <div className="p-5"><ErrorBox error={q.error} onRetry={() => q.refetch()} /></div>
      ) : items.length === 0 ? (
        <Empty>No audit entries yet. Every money movement, webhook and dispute decision lands here.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="text-left text-slate-500">
              <th className="px-5 py-2.5 font-medium">When</th><th className="font-medium">Actor</th>
              <th className="font-medium">Action</th><th className="font-medium">Entity</th><th className="pr-5"><span className="sr-only">Details</span></th>
            </tr></thead>
            <tbody>
              {items.map((a) => (
                <Fragment key={a.id}>
                  <tr className="border-t border-slate-100">
                    <td className="px-5 py-2.5 whitespace-nowrap">{when.format(new Date(a.createdAt))}</td>
                    <td>{a.actor}</td>
                    <td className="num text-xs">{a.action}</td>
                    <td className="text-xs">{a.entity} <span className="num text-slate-400">{a.entityId}</span></td>
                    <td className="pr-5 text-right">
                      {a.data !== null && (
                        <button className="text-xs font-medium text-indigo-700 hover:underline" aria-expanded={open === a.id}
                          onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "Hide" : "Details"}</button>
                      )}
                    </td>
                  </tr>
                  {open === a.id && (
                    <tr><td colSpan={5} className="px-5 pb-3">
                      <pre className="num overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">{JSON.stringify(a.data, null, 2)}</pre>
                    </td></tr>
                  )}
                </Fragment>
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
      <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        Each entry is written in the same database transaction as the change it records.
      </p>
    </Card>
  );
}

export default function Page() {
  return (
    <>
      <PageTitle>Audit log</PageTitle>
      <OpsOnly><Audit /></OpsOnly>
    </>
  );
}
