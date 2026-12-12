import { Amount, StatusChip } from "@/components/ui";
import type { Txn } from "@/lib/client";

const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "2-digit" });
const time = new Intl.DateTimeFormat("en-US", { hour: "2-digit", minute: "2-digit" });

export function TxnTable({ items, actions }: { items: Txn[]; actions?: (t: Txn) => React.ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-sm">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="px-5 py-2.5 font-medium">Date</th>
            <th className="font-medium">Description</th>
            <th className="font-medium">Status</th>
            <th className="pr-5 text-right font-medium">Amount</th>
            {actions && <th className="pr-5 text-right font-medium"><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((t) => {
            const d = new Date(t.createdAt);
            return (
              <tr key={t.id} className="border-t border-slate-100">
                <td className="px-5 py-3 whitespace-nowrap">
                  {date.format(d)} <span className="text-slate-400">{time.format(d)}</span>
                </td>
                <td>
                  <div>{t.label}{t.note ? <span className="text-slate-500"> · {t.note}</span> : null}</div>
                  <div className="num text-xs text-slate-400">
                    {t.id}
                    {t.reversedById && <> · reversed by {t.reversedById}</>}
                    {t.reversesId && <> · reverses {t.reversesId}</>}
                  </div>
                </td>
                <td><StatusChip status={t.status} /></td>
                <td className="pr-5 text-right whitespace-nowrap"><Amount cents={t.net} status={t.status} /></td>
                {actions && <td className="pr-5 text-right whitespace-nowrap">{actions(t)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
