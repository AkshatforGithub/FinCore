# Testing

Two suites run locally against real dependencies: Vitest drives the Next.js route handlers and library code against a real Neon Postgres database, and pytest covers the FastAPI service.

```bash
npm test                              # Vitest (all suites)
npx vitest run tests/ledger.test.ts   # one suite
.venv/bin/pytest api/py/tests -q      # Python
npm run db:seed                       # the Vitest suites reset the database; reseed afterwards
```

Each Vitest suite reseeds the database before every test, so tests are independent and can be run one file at a time. Vitest forces the mock AI model and points the Python service URL at a closed port, so results never depend on a live model or network service; tests that need the Python service mock `fetch`.

## Latest run (2026-12-12)

| Suite | Result | Duration |
|---|---|---|
| Vitest: 7 files | **56 passed** | 710 s |
| pytest | **21 passed** | 0.5 s |
| `next build` | passed | |

```
 Test Files  7 passed (7)
      Tests  56 passed (56)
   Duration  710.10s

21 passed, 1 warning in 0.47s
```

The Vitest run is long because every test talks to a hosted Postgres over the network and the concurrency tests deliberately queue on row locks.

## What is covered

### `tests/ledger.test.ts`: double-entry core
- moves money and keeps the ledger balanced
- rejects an overdraft and writes nothing
- rejects unbalanced or invalid legs
- returns the original result for a repeated idempotency key
- never overdraws under 20 concurrent transfers
- reversal restores balances once and rejects a second reversal
- the database blocks UPDATE and DELETE on ledger entries
- the database refuses to commit an unbalanced transaction written directly

### `tests/api.test.ts`: customer REST API
- a transfer is created, and a retry with the same key replays it
- the `Idempotency-Key` header is required
- the body is validated
- `422` on insufficient funds
- a customer cannot spend from someone else's wallet
- the ops user cannot make customer transfers
- idempotency keys are scoped per user
- transactions are labelled from each side and paginate; a bad status filter is rejected
- beneficiaries reject duplicates and own wallets

### `tests/provider.test.ts`: payments, webhooks, reconciliation
- webhook signatures: fresh and correct accepted; tampered body, stale timestamp and missing header rejected
- the HTTP route rejects unsigned events with `401` and accepts a signed event
- simulated bad signatures change nothing
- creating a top-up intent is idempotent and does not touch the ledger
- top-ups into someone else's wallet are rejected
- credits once when the success webhook is delivered three times at once
- a failed payment posts nothing, and a late success for it is ignored; it reconciles as matched
- customers can drive the provider only for their own intents
- settlement matches; a short settlement is flagged as a break
- a failed settlement reverses the top-up exactly once
- if the money was already spent, the reversal is blocked and reconciliation shows a break
- ops endpoints are ops-only

### `tests/disputes.test.ts`: disputes, reversals, audit
- a customer can dispute their own transaction, once while it is open
- customers cannot dispute other people's transactions; ops cannot open disputes
- resolving with reversal restores balances in one step, exactly once
- if the reversal can't post, the dispute stays open and nothing changes
- rejecting needs a note and moves no money; customers can't decide
- ops can reverse a transfer; customers can't
- the audit log records every change and pages with a cursor without skipping rows

### `tests/python-integration.test.ts`: Next.js ↔ FastAPI
- the quoted fee is charged into the fee wallet
- the fee is waived when the service is down
- a risk alert is stored when a transfer is flagged
- statements return `503` when the service is down
- a customer cannot read another customer's statement

### `tests/assistant.test.ts`: AI assistant (mock model)
- looks up balances with a tool and answers with the real numbers
- only sees the acting customer's data
- lists transactions and explains what it can do otherwise
- customers only; the body is validated
- moves to the next model when one fails

### `tests/demo.test.ts`: capstone scenarios
- ops only; the scenario name is validated
- concurrent transfers, duplicate webhooks, failed settlement and reversal: every invariant check passes and the ledger sums to zero
- reset restores the seeded balances

### `api/py/tests`: calculations and risk (pytest)
- health endpoint
- transfer fee across boundaries (minimum, rounding half-up, maximum), parametrised
- non-positive amounts rejected
- interest uses banker's rounding
- statement totals, CSV output, commas quoted in CSV, bad period rejected
- invalid input returns `422` with the standard error shape
- cents-to-string conversion is exact
- risk: a quiet transfer is not flagged; velocity and spikes are flagged; transfers outside the window are ignored

## Brief §7 scenarios and where they are proven

| Requirement | Tests | Live demonstration |
|---|---|---|
| Concurrent transfers | `ledger.test.ts` (20-way), `demo.test.ts` | `/ops/demo` → Concurrent transfers |
| Duplicate payment webhooks | `provider.test.ts` (3 deliveries at once), `demo.test.ts` | `/ops/demo` → Duplicate payment webhooks; **Ops → Payments** |
| Failed settlement | `provider.test.ts` (reversed; blocked when spent), `demo.test.ts` | `/ops/demo` → Failed settlement |
| Reversal | `ledger.test.ts`, `disputes.test.ts`, `demo.test.ts` | `/ops/demo` → Reversal; **Ops → Transactions** |
| Ledger stays balanced | `ledger.test.ts`, `provider.test.ts` and every `demo.test.ts` scenario assert the ledger sums to 0 | **Ops → Overview** shows the ledger total |
| Retries never debit or credit twice | idempotency, webhook dedupe and reverse-once tests | Simulator *Replay last event* |
