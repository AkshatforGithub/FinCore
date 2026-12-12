"use client";

import { useQuery } from "@tanstack/react-query";
import { api, type Me } from "@/lib/client";
import { Card, ErrorBox, Skeleton } from "@/components/ui";

/** Renders children only when acting as the ops user; customers see a short hint instead. */
export function OpsOnly({ children }: { children: React.ReactNode }) {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/api/me") });
  if (me.isPending) return <Skeleton className="h-40" />;
  if (me.isError) return <ErrorBox error={me.error} onRetry={() => me.refetch()} />;
  if (me.data.user.role !== "ops") {
    return (
      <Card className="p-6 text-sm text-slate-600">
        Ops pages need the ops user: pick <b>Ops Analyst</b> in the Acting as menu.
      </Card>
    );
  }
  return <>{children}</>;
}
