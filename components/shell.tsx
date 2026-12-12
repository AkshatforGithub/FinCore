"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, type Me } from "@/lib/client";
import { useState } from "react";
import { AssistantDrawer } from "@/components/assistant";
import { SimulatedPill } from "@/components/ui";

const customerLinks = [
  { href: "/", label: "Dashboard" },
  { href: "/transfer", label: "Transfer" },
  { href: "/topup", label: "Top up" },
  { href: "/beneficiaries", label: "Beneficiaries" },
  { href: "/transactions", label: "Transactions" },
  { href: "/statements", label: "Statements" },
  { href: "/disputes", label: "Disputes" },
];
const opsLinks = [
  { href: "/ops", label: "Overview" },
  { href: "/ops/transactions", label: "Transactions" },
  { href: "/ops/disputes", label: "Disputes" },
  { href: "/ops/payments", label: "Payments" },
  { href: "/ops/reconciliation", label: "Reconciliation" },
  { href: "/ops/risk", label: "Risk alerts" },
  { href: "/ops/audit", label: "Audit log" },
  { href: "/ops/demo", label: "Capstone demo" },
];

type DemoUsers = { users: { id: string; name: string; role: string }[] };

export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me") });
  const people = useQuery({ queryKey: ["demo-users"], queryFn: () => api<DemoUsers>("/api/demo-user") });
  const isOps = me.data?.user.role === "ops";
  const isCustomer = me.data?.user.role === "customer";
  const [assistantOpen, setAssistantOpen] = useState(false);
  const links = isOps ? opsLinks : customerLinks;

  async function switchUser(userId: string) {
    const { user } = await api<{ user: Me["user"] }>("/api/demo-user", { method: "POST", json: { userId } });
    qc.clear();
    setAssistantOpen(false);
    router.push(user.role === "ops" && opsLinks[0] ? opsLinks[0].href : "/");
    router.refresh();
  }

  const isActive = (href: string) => (href === "/" || href === "/ops" ? pathname === href : pathname.startsWith(href));
  const linkClass = (href: string) =>
    `whitespace-nowrap rounded-lg px-3 py-2.5 text-sm ${
      isActive(href) ? "bg-indigo-50 font-semibold text-indigo-800" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
    }`;

  return (
    <div className="flex min-h-screen">
      <nav aria-label="Main" className="hidden w-[220px] shrink-0 flex-col gap-1 border-r border-slate-200 bg-white px-3.5 py-5 md:flex">
        <Link href={isOps ? "/ops" : "/"} className="px-2.5 pb-5 text-xl font-bold">FinCore</Link>
        {isOps && <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Ops</div>}
        {links.map((l) => (
          <Link key={l.href} href={l.href} className={linkClass(l.href)}>{l.label}</Link>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 md:px-7">
          <div className="flex items-center gap-3">
            <Link href="/" className="text-lg font-bold md:hidden">FinCore</Link>
            <SimulatedPill />
          </div>
          <div className="flex items-center gap-3">
          {isCustomer && (
            <button onClick={() => setAssistantOpen(true)} aria-expanded={assistantOpen}
              className="h-10 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-sm font-semibold text-indigo-800 hover:bg-indigo-100">
              Assistant
            </button>
          )}
          <label className="flex items-center gap-2.5 text-sm text-slate-600">
            <span className="hidden sm:inline">Acting as</span>
            <select
              aria-label="Acting as"
              className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900"
              value={me.data?.user.id ?? ""}
              onChange={(e) => switchUser(e.target.value)}
              disabled={!people.data || !me.data}
            >
              {!me.data && <option value="">Loading…</option>}
              {people.data?.users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.role})</option>
              ))}
            </select>
          </label>
          </div>
        </header>
        <nav aria-label="Main (mobile)" className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:hidden">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className={linkClass(l.href)}>{l.label}</Link>
          ))}
        </nav>
        <main className="mx-auto w-full max-w-[1100px] flex-1 p-4 md:p-7">{children}</main>
        {isCustomer && (
          <AssistantDrawer key={me.data?.user.id} open={assistantOpen} onClose={() => setAssistantOpen(false)} />
        )}
      </div>
    </div>
  );
}
