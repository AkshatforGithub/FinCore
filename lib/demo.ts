import { randomUUID } from "node:crypto";
import { z } from "zod";
import { findUser, type DemoUser } from "@/lib/demo-user";
import { AppError } from "@/lib/errors";
import { ledgerTotal, postTransaction, reverseTransaction, walletBalance } from "@/lib/ledger";
import { createTopup, reconcile, simulate } from "@/lib/payments";
import { formatCents } from "@/lib/money";

// Capstone scenarios (brief §7). Each one drives the real ledger, webhook and reversal code
// and then checks the invariants: the ledger sums to zero, nothing is applied twice,
// and no customer wallet goes negative.

export const scenarioSchema = z.object({
  scenario: z.enum(["concurrent", "webhooks", "settlement", "reversal"]),
});
export type Scenario = z.infer<typeof scenarioSchema>["scenario"];

export type Step = { label: string; ok: boolean; detail: string };
export type Check = { label: string; pass: boolean };
export type ScenarioResult = {
  scenario: Scenario; title: string; steps: Step[]; checks: Check[];
  ledgerBefore: number; ledgerAfter: number; ms: number;
};

const ALICE = "w_alice_main";
const BOB = "w_bob_main";
const CONCURRENT = 6;

async function user(id: string): Promise<DemoUser> {
  const u = await findUser(id);
  if (!u) throw new AppError("NOT_SEEDED", "Demo users are missing; reset the demo data first", 409);
  return u;
}

function errCode(err: unknown) {
  if (err instanceof AppError) return err.code;
  throw err;
}

/** Six transfers race for the same wallet, then one transfer is retried three times at once. */
async function concurrent(steps: Step[], checks: Check[]) {
  const start = await walletBalance(ALICE);
  if (start < 400) throw new AppError("LOW_BALANCE", "Alice's main wallet is nearly empty; reset the demo data first", 409);
  // Sized so at most 3 of the 6 can fit in the balance.
  const amount = Math.floor(start / 4) + 1;
  steps.push({ label: "Starting balance", ok: true, detail: `Alice main wallet ${formatCents(start)}; sending ${CONCURRENT} × ${formatCents(amount)} to Bob at once` });

  const results = await Promise.all(Array.from({ length: CONCURRENT }, (_, i) =>
    postTransaction({
      type: "transfer", idempotencyKey: `demo-race-${randomUUID()}`, description: `Race transfer ${i + 1}`,
      initiatedBy: "alice", legs: [{ walletId: ALICE, amount: -amount }, { walletId: BOB, amount }],
    }).then(() => "posted", errCode)));
  const posted = results.filter((r) => r === "posted").length;
  const refused = results.filter((r) => r === "INSUFFICIENT_FUNDS").length;
  steps.push({ label: "Concurrent transfers", ok: true, detail: `${posted} posted, ${refused} refused with INSUFFICIENT_FUNDS (row locks serialise them)` });

  const end = await walletBalance(ALICE);
  checks.push({ label: `Exactly ${Math.floor(start / amount)} transfers fit and were posted`, pass: posted === Math.floor(start / amount) });
  checks.push({ label: "Alice's balance never went negative", pass: end >= 0 });
  checks.push({ label: "Balance moved by exactly the posted transfers", pass: end === start - posted * amount });

  const key = `demo-retry-${randomUUID()}`;
  const retry = (n: number) => postTransaction({
    type: "transfer", idempotencyKey: key, description: `Retried transfer (attempt ${n})`,
    initiatedBy: "bob", legs: [{ walletId: BOB, amount: -100 }, { walletId: ALICE, amount: 100 }],
  });
  const bobBefore = await walletBalance(BOB);
  const attempts = await Promise.all([1, 2, 3].map(retry));
  const ids = new Set(attempts.map((a) => a.transaction.id));
  steps.push({ label: "Same transfer sent 3 times at once", ok: true, detail: `Idempotency key ${key.slice(0, 20)}…: ${attempts.filter((a) => !a.replayed).length} new, ${attempts.filter((a) => a.replayed).length} replays of ${[...ids][0]}` });
  checks.push({ label: "Retries created one transaction", pass: ids.size === 1 });
  checks.push({ label: "Bob was debited once", pass: (await walletBalance(BOB)) === bobBefore - 100 });
}

/** One top-up's success webhook is delivered three times at once, then replayed again later. */
async function webhooks(steps: Step[], checks: Check[]) {
  const alice = await user("alice");
  const ops = await user("ops");
  const before = await walletBalance(ALICE);
  const { intent } = await createTopup(alice, { walletId: ALICE, amount: 5_000 }, `demo-${randomUUID()}`);
  steps.push({ label: "Top-up intent created", ok: true, detail: `${intent.id} for ${formatCents(intent.amount)}; the ledger has not moved yet` });

  const first = await simulate(ops, { intentId: intent.id, action: "succeed", deliveries: 3, signature: "valid" });
  const applied = first.deliveries.filter((d) => d.ok && !d.duplicate).length;
  const dupes = first.deliveries.filter((d) => d.ok && d.duplicate).length;
  steps.push({ label: "payment.succeeded delivered 3× concurrently", ok: true, detail: `${applied} applied, ${dupes} ignored as duplicates (event ${first.event.id})` });

  const replay = await simulate(ops, { intentId: intent.id, action: "replay", deliveries: 1, signature: "valid" });
  const replayDup = replay.deliveries.every((d) => d.ok && d.duplicate);
  steps.push({ label: "Same event replayed later", ok: replayDup, detail: replayDup ? "Ignored: provider_event_id already stored" : "Unexpectedly applied" });

  const forged = await simulate(ops, { intentId: intent.id, action: "replay", deliveries: 1, signature: "invalid" });
  const rejected = forged.deliveries.every((d) => !d.ok);
  steps.push({ label: "Replay with a forged signature", ok: rejected, detail: rejected ? `Rejected: ${(forged.deliveries[0] as { code: string }).code}` : "Accepted (should not happen)" });

  const after = await walletBalance(ALICE);
  checks.push({ label: "Exactly one delivery was applied", pass: applied === 1 && dupes === 2 });
  checks.push({ label: "Wallet credited once", pass: after === before + intent.amount });
  checks.push({ label: "Replays and forged events changed nothing", pass: replayDup && rejected });
}

/** Settlement fails after a top-up was credited: once while the money is still there, once after it was spent. */
async function settlement(steps: Step[], checks: Check[]) {
  const bob = await user("bob");
  const ops = await user("ops");

  const before = await walletBalance(BOB);
  const a = await createTopup(bob, { walletId: BOB, amount: 4_000 }, `demo-${randomUUID()}`);
  await simulate(ops, { intentId: a.intent.id, action: "succeed", deliveries: 1, signature: "valid" });
  steps.push({ label: "Top-up A credited", ok: true, detail: `${a.intent.id}: Bob +${formatCents(a.intent.amount)}` });
  const failA = await simulate(ops, { intentId: a.intent.id, action: "settlement_failed", deliveries: 1, signature: "valid" });
  const outA = failA.deliveries[0];
  steps.push({ label: "settlement.failed for A", ok: outA.ok, detail: outA.ok ? outA.outcome : outA.message });
  checks.push({ label: "A was reversed and Bob is back where he started", pass: (await walletBalance(BOB)) === before });

  const b = await createTopup(bob, { walletId: BOB, amount: 3_000 }, `demo-${randomUUID()}`);
  await simulate(ops, { intentId: b.intent.id, action: "succeed", deliveries: 1, signature: "valid" });
  const spend = await walletBalance(BOB);
  await postTransaction({
    type: "transfer", idempotencyKey: `demo-spend-${randomUUID()}`, description: "Bob spends everything",
    initiatedBy: "bob", legs: [{ walletId: BOB, amount: -spend }, { walletId: ALICE, amount: spend }],
  });
  steps.push({ label: "Top-up B credited, then spent", ok: true, detail: `${b.intent.id}: Bob +${formatCents(b.intent.amount)}, then sent all ${formatCents(spend)} to Alice` });
  const failB = await simulate(ops, { intentId: b.intent.id, action: "settlement_failed", deliveries: 1, signature: "valid" });
  const outB = failB.deliveries[0];
  steps.push({ label: "settlement.failed for B", ok: outB.ok, detail: outB.ok ? outB.outcome : outB.message });

  const recon = await reconcile();
  const rowB = recon.items.find((r) => r.intentId === b.intent.id);
  steps.push({ label: "Reconciliation", ok: true, detail: rowB ? `B is "${rowB.status}": ${rowB.note}` : "B not found" });
  checks.push({ label: "B's reversal was refused rather than overdrawing Bob", pass: (await walletBalance(BOB)) === 0 });
  checks.push({ label: "Reconciliation flags B as a break for ops", pass: rowB?.status === "break" });
}

/** A transfer is reversed, and a second reversal of the same transaction is refused. */
async function reversal(steps: Step[], checks: Check[]) {
  const [a0, b0] = await Promise.all([walletBalance(ALICE), walletBalance(BOB)]);
  if (a0 < 2_500) throw new AppError("LOW_BALANCE", "Alice's main wallet is nearly empty; reset the demo data first", 409);
  const { transaction } = await postTransaction({
    type: "transfer", idempotencyKey: `demo-rev-${randomUUID()}`, description: "Transfer to reverse",
    initiatedBy: "alice", legs: [{ walletId: ALICE, amount: -2_500 }, { walletId: BOB, amount: 2_500 }],
  });
  steps.push({ label: "Transfer posted", ok: true, detail: `${transaction.id}: Alice → Bob ${formatCents(2_500)}` });

  const rev = await reverseTransaction(transaction.id, "ops", "Demo reversal");
  steps.push({ label: "Reversed by ops", ok: true, detail: `${rev.transaction.id} posts the mirrored legs (reverses_id = ${transaction.id})` });

  const again = await reverseTransaction(transaction.id, "ops").then(() => "reversed again", errCode);
  steps.push({ label: "Second reversal attempt", ok: again === "ALREADY_REVERSED", detail: again === "ALREADY_REVERSED" ? "Refused: ALREADY_REVERSED (409)" : again });

  const [a1, b1] = await Promise.all([walletBalance(ALICE), walletBalance(BOB)]);
  checks.push({ label: "Both balances are back where they started", pass: a1 === a0 && b1 === b0 });
  checks.push({ label: "A transaction can be reversed only once", pass: again === "ALREADY_REVERSED" });
}

const scenarios: Record<Scenario, { title: string; run: (s: Step[], c: Check[]) => Promise<void> }> = {
  concurrent: { title: "Concurrent transfers", run: concurrent },
  webhooks: { title: "Duplicate payment webhooks", run: webhooks },
  settlement: { title: "Failed settlement", run: settlement },
  reversal: { title: "Reversal", run: reversal },
};

export async function runScenario(scenario: Scenario): Promise<ScenarioResult> {
  const started = Date.now();
  const steps: Step[] = [];
  const checks: Check[] = [];
  const ledgerBefore = await ledgerTotal();
  await scenarios[scenario].run(steps, checks);
  const ledgerAfter = await ledgerTotal();
  checks.push({ label: "Ledger still sums to zero", pass: ledgerAfter === 0 });
  return { scenario, title: scenarios[scenario].title, steps, checks, ledgerBefore, ledgerAfter, ms: Date.now() - started };
}
