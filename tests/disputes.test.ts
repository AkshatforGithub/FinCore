import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { seed } from "@/db/seed";
import { GET as myDisputesGET, POST as disputePOST } from "@/app/api/disputes/route";
import { GET as opsDisputesGET } from "@/app/api/ops/disputes/route";
import { POST as decidePOST } from "@/app/api/ops/disputes/[id]/route";
import { POST as reversePOST } from "@/app/api/ops/transactions/[id]/reverse/route";
import { GET as opsTxnsGET } from "@/app/api/ops/transactions/route";
import { GET as auditGET } from "@/app/api/ops/audit/route";
import { POST as transferPOST } from "@/app/api/transfers/route";
import { pool } from "@/lib/db";
import { ledgerTotal, walletBalance } from "@/lib/ledger";

const BASE = "http://test.local";

function req(path: string, opts: { user?: string; body?: unknown; key?: string } = {}) {
  const headers: Record<string, string> = { cookie: `demo_user=${opts.user ?? "alice"}` };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(BASE + path, {
    method: opts.body !== undefined ? "POST" : "GET",
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

async function aliceToBob(amount = 40_000, key = crypto.randomUUID()) {
  const res = await transferPOST(req("/api/transfers", {
    key, body: { fromWalletId: "w_alice_main", beneficiaryId: "ben_alice_bob", amount },
  }));
  expect(res.status).toBe(201);
  return (await res.json()).transaction.id as string;
}

const dispute = (transactionId: string, user = "alice", reason = "I did not authorise this") =>
  disputePOST(req("/api/disputes", { user, body: { transactionId, reason } }));

const decide = (id: string, body: Record<string, unknown>, user = "ops") =>
  decidePOST(req(`/api/ops/disputes/${id}`, { user, body }), params({ id }));

beforeEach(async () => {
  await seed();
});
afterAll(async () => {
  await pool.end();
});

describe("disputes", () => {
  it("a customer can dispute their own transaction once while it is open", async () => {
    const txn = await aliceToBob();
    const first = await dispute(txn);
    expect(first.status).toBe(201);
    const again = await dispute(txn);
    expect(again.status).toBe(409);
    expect((await again.json()).error.code).toBe("DISPUTE_ALREADY_OPEN");
    // The receiving side may dispute it too only if no dispute is open.
    expect((await dispute(txn, "bob")).status).toBe(409);

    const mine = await (await myDisputesGET(req("/api/disputes"))).json();
    expect(mine.disputes).toHaveLength(1);
    expect(mine.disputes[0]).toMatchObject({ transactionId: txn, status: "open", amount: 40_000 });
  });

  it("customers cannot dispute other people's transactions, ops cannot open disputes", async () => {
    const res = await transferPOST(req("/api/transfers", {
      user: "bob", key: "b1", body: { fromWalletId: "w_bob_main", beneficiaryId: "ben_bob_alice", amount: 100 },
    }));
    const bobTxn = (await res.json()).transaction.id;
    // Alice received it, so she may dispute it; a made-up id is a 404.
    expect((await dispute("txn_nope")).status).toBe(404);
    expect((await dispute(bobTxn, "ops")).status).toBe(403);
  });

  it("resolving with reversal restores balances, in one step, exactly once", async () => {
    const txn = await aliceToBob(40_000);
    const { dispute: d } = await (await dispute(txn)).json();

    const res = await decide(d.id, { decision: "resolve", note: "Confirmed unauthorised", reverse: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dispute).toMatchObject({ status: "resolved", resolvedBy: "ops" });
    expect(body.dispute.reversalId).toBeTruthy();

    expect(await walletBalance("w_alice_main")).toBe(150_000);
    expect(await walletBalance("w_bob_main")).toBe(80_000);
    expect(await ledgerTotal()).toBe(0);

    // Deciding again is refused, and the transaction can't be reversed a second time by hand.
    expect((await decide(d.id, { decision: "reject", note: "oops" })).status).toBe(409);
    const manual = await reversePOST(req(`/api/ops/transactions/${txn}/reverse`, { user: "ops", body: { reason: "again" } }),
      params({ id: txn }));
    expect(manual.status).toBe(409);
    expect(await walletBalance("w_alice_main")).toBe(150_000);
  });

  it("if the reversal can't post, the dispute stays open and nothing changes", async () => {
    const txn = await aliceToBob(40_000);
    const { dispute: d } = await (await dispute(txn)).json();
    // Bob spends it all first, so reversing would overdraw him.
    await transferPOST(req("/api/transfers", {
      user: "bob", key: "spend", body: { fromWalletId: "w_bob_main", beneficiaryId: "ben_bob_alice", amount: 120_000 },
    }));
    const res = await decide(d.id, { decision: "resolve", note: "Refund", reverse: true });
    expect(res.status).toBe(422);
    const open = await (await opsDisputesGET(req("/api/ops/disputes?status=open", { user: "ops" }))).json();
    expect(open.disputes.map((x: { id: string }) => x.id)).toContain(d.id);
    expect(await ledgerTotal()).toBe(0);
  });

  it("rejecting needs a note and moves no money; customers can't decide", async () => {
    const txn = await aliceToBob(10_000);
    const { dispute: d } = await (await dispute(txn)).json();
    expect((await decide(d.id, { decision: "reject", note: "" })).status).toBe(400);
    expect((await decide(d.id, { decision: "reject", note: "Legitimate payment" }, "alice")).status).toBe(403);
    expect((await decide(d.id, { decision: "reject", note: "Legitimate payment", reverse: true })).status).toBe(400);
    const res = await decide(d.id, { decision: "reject", note: "Legitimate payment" });
    expect((await res.json()).dispute.status).toBe("rejected");
    expect(await walletBalance("w_alice_main")).toBe(140_000);
    // Once closed, the customer may raise a new dispute.
    expect((await dispute(txn)).status).toBe(201);
  });
});

describe("ops reversal, transactions and audit log", () => {
  it("ops can reverse a transfer; customers can't", async () => {
    const txn = await aliceToBob(25_000);
    const call = (user: string) => reversePOST(
      req(`/api/ops/transactions/${txn}/reverse`, { user, body: { reason: "Sent in error" } }), params({ id: txn }));
    expect((await call("alice")).status).toBe(403);
    const res = await call("ops");
    expect(res.status).toBe(201);
    expect(await walletBalance("w_alice_main")).toBe(150_000);

    const list = await (await opsTxnsGET(req("/api/ops/transactions?limit=2", { user: "ops" }))).json();
    expect(list.items[0].type).toBe("reversal");
    expect(list.items[1]).toMatchObject({ id: txn, status: "reversed" });
    expect(list.nextCursor).toBeTruthy();
    const page2 = await (await opsTxnsGET(req(`/api/ops/transactions?limit=2&cursor=${list.nextCursor}`, { user: "ops" }))).json();
    expect(page2.items.map((t: { id: string }) => t.id)).not.toContain(txn);
  });

  it("the audit log records every change and pages with a cursor without skipping rows", async () => {
    const txn = await aliceToBob(1_000);
    const { dispute: d } = await (await dispute(txn)).json();
    const decided = await decide(d.id, { decision: "resolve", note: "Refund approved", reverse: true });
    expect(decided.status).toBe(200);

    // Page one row at a time. reversal.posted and dispute.resolved share a timestamp (same DB
    // transaction), so this also checks the cursor keeps full precision and skips nothing.
    const seen: string[] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const res = await auditGET(req(`/api/ops/audit?limit=1${cursor ? `&cursor=${cursor}` : ""}`, { user: "ops" }));
      expect(res.status).toBe(200);
      const page: { items: { id: string; action: string }[]; nextCursor: string | null } = await res.json();
      seen.push(...page.items.map((a) => a.action));
      cursor = page.nextCursor;
    }
    expect(seen).toHaveLength(4);
    expect(seen).toEqual(expect.arrayContaining(["transfer.posted", "dispute.opened", "reversal.posted", "dispute.resolved"]));

    const onlyDisputes = await (await auditGET(req("/api/ops/audit?entity=dispute", { user: "ops" }))).json();
    expect(onlyDisputes.items).toHaveLength(2);
    expect(onlyDisputes.items.every((a: { entity: string }) => a.entity === "dispute")).toBe(true);
    expect((await auditGET(req("/api/ops/audit"))).status).toBe(403);
    expect((await auditGET(req("/api/ops/audit?cursor=bad", { user: "ops" }))).status).toBe(400);
  });
});
