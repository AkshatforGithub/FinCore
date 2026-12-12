import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "@/db/seed";
import { POST as demoPOST } from "@/app/api/ops/demo/route";
import { POST as resetPOST } from "@/app/api/ops/demo/reset/route";
import { pool } from "@/lib/db";
import type { ScenarioResult } from "@/lib/demo";
import { ledgerTotal, walletBalance } from "@/lib/ledger";

function req(path: string, user: string, body?: unknown) {
  return new Request("http://test.local" + path, {
    method: "POST",
    headers: { cookie: `demo_user=${user}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function run(scenario: string) {
  const res = await demoPOST(req("/api/ops/demo", "ops", { scenario }));
  expect(res.status).toBe(200);
  return (await res.json()) as ScenarioResult;
}

beforeEach(async () => { await seed(); });
afterAll(async () => { await pool.end(); });

describe("capstone demo", () => {
  it("is ops only and validates the scenario", async () => {
    expect((await demoPOST(req("/api/ops/demo", "alice", { scenario: "reversal" }))).status).toBe(403);
    expect((await demoPOST(req("/api/ops/demo", "ops", { scenario: "nope" }))).status).toBe(400);
    expect((await resetPOST(req("/api/ops/demo/reset", "bob"))).status).toBe(403);
  });

  it.each(["concurrent", "webhooks", "settlement", "reversal"])("%s: every check passes", async (scenario) => {
    const r = await run(scenario);
    expect(r.checks.filter((c) => !c.pass)).toEqual([]);
    expect(r.ledgerAfter).toBe(0);
    expect(await ledgerTotal()).toBe(0);
  }, 120_000);

  it("reset restores the seeded balances", async () => {
    await run("reversal");
    await run("settlement");
    expect((await resetPOST(req("/api/ops/demo/reset", "ops"))).status).toBe(200);
    expect(await walletBalance("w_alice_main")).toBe(150_000);
    expect(await walletBalance("w_bob_main")).toBe(80_000);
  }, 120_000);
});
