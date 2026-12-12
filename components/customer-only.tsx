"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type Me } from "@/lib/client";
import { Card, ErrorBox, Skeleton } from "@/components/ui";

/** Renders children only when acting as a customer; ops sees a short hint instead. */
export function CustomerOnly({ children }: { children: (me: Me) => React.ReactNode }) {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me") });
  if (me.isPending) return <Skeleton className="h-40" />;
  if (me.isError) return <ErrorBox error={me.error} onRetry={() => me.refetch()} />;
  if (me.data.user.role !== "customer") {
    return (
      <Card className="p-6 text-sm text-slate-600">
        You&apos;re acting as <b>{me.data.user.name}</b>. Customer pages need a customer: pick Alice or Bob in the
        Acting as menu.
      </Card>
    );
  }
  return <>{children(me.data)}</>;
}
