import { randomUUID } from "node:crypto";

// Short, readable ids like txn_3f9a2c1b7d4e, so they can be shown and cited in the UI.
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}
