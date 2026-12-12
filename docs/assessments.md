# Assessment coverage

How the FinCore brief's assessments are met, with the code, tests and evidence for each.

| | |
|---|---|
| Repository | https://github.com/AkshatforGithub/FinCore |
| Live application | https://fincore-beryl-six.vercel.app |
| Test report | [testing.md](testing.md) |

## Assessment 01: Financial customer frontend

**Built:** customer pages for Dashboard, Transfer, Top up, Beneficiaries, Transactions, Statements and Disputes; ops pages for Overview, Transactions, Disputes, Payments, Reconciliation, Risk alerts, Audit log and Capstone demo. A **SIMULATED MONEY** pill is always visible; transaction states use colour-coded chips (posted, pending, failed, reversed with the amount struck through). Every list has loading, empty and error states; forms validate inline; the sidebar collapses on small screens.

**AI extension:** a streaming assistant drawer with Stop, loading and error/retry states, per-user conversation history and chips that show which records each answer used. The app works fully without it. See [ai-assistant.md](ai-assistant.md).

**Code:** `app/*` (customer pages), `app/ops/*`, `components/*` · **Evidence:** live URL

## Assessment 02: Financial REST APIs

**Built:** wallets, beneficiaries, transfers, transactions, payment intents (top-ups), reversals, disputes and statements, with Zod validation on every route, one error shape (`{ error: { code, message, requestId } }`), request ids, idempotency keys on money-moving routes and cursor pagination.

**AI extension:** `POST /api/assistant` keeps the provider key on the server, makes provider and model configurable (`AI_MODEL`, `AI_FALLBACK_MODEL`), validates input, bounds the tool loop and falls back between models.

**Code:** `app/api/*`, `lib/api.ts`, `lib/transfers.ts` · **Tests:** `tests/api.test.ts` · **Docs:** [api.md](api.md)

## Assessment 03: Double-entry ledger database

**Built:** `transactions` and `ledger_entries` with signed `BIGINT` cents, an insert-only trigger on ledger entries, a non-zero amount check, foreign keys, unique idempotency keys, a reverse-once partial unique index, a `wallet_balances` view, settlement fields on payment intents and an `audit_log` written in the same transaction as each change. Four versioned migrations in `db/migrations`.

**Code:** `db/schema.ts`, `db/migrations/*` · **Tests:** `tests/ledger.test.ts` ("database guarantees") · **Docs:** [er-diagram.md](er-diagram.md)

## Assessment 05: Python financial calculations

**Built:** fees (0.3%, min $0.10, max $5.00, half-up rounding), simple daily interest (banker's rounding), statement totals and CSV, all with `Decimal` and integer cents; Pydantic validation with the same error shape as the main API.

**Code:** `api/py/calc.py`, `api/py/index.py` · **Tests:** `api/py/tests/test_calc.py` (rounding boundaries), `test_api.py` · **Evidence:** live Swagger UI at `/api/py/docs`

## Assessment 06: FastAPI risk analytics

**Built:** rule-based scoring for transaction velocity, amount spikes against the customer's average, large transfers to new beneficiaries and large absolute amounts. Flagged transfers create risk alerts that ops review on **Ops → Risk alerts**, labelled "decision support, not proof of fraud". Scoring runs after the response, so it never delays or blocks a transfer.

**Code:** `api/py/risk.py`, `lib/transfers.ts` (`scoreRisk`) · **Tests:** `api/py/tests/test_api.py`, `tests/python-integration.test.ts`

## Assessment 07: Transfer consistency engine

**Built:** `postTransaction` runs in one DB transaction: idempotency lookup, `SELECT … FOR UPDATE` on every involved wallet in id order (pessimistic locking, chosen because transfers on the same wallet must serialise and id order rules out deadlocks), balance check, then transaction, entries and audit row. Unique constraints settle simultaneous retries.

**Code:** `lib/ledger.ts` · **Tests:** `tests/ledger.test.ts` (20 concurrent transfers), `tests/api.test.ts` · **Docs:** [architecture.md](architecture.md#posting-a-transfer)

## Assessment 08: Payment integration

**Built:** a test-mode payment provider with HMAC-SHA256 signed webhooks, timestamp tolerance, deduplication by provider event id, an intent state machine (created → succeeded → settled / failed), settlement-failure reversals and reconciliation of provider events against the ledger.

**Code:** `lib/provider.ts`, `lib/payments.ts`, `app/api/webhooks/provider`, `app/api/provider/simulate` · **Tests:** `tests/provider.test.ts`

## Assessment 12: Ledger and payment testing

**Built:** tests for insufficient funds, duplicate requests, concurrent transfers, reversals, webhook replay, rounding boundaries, failed settlement and ledger balance invariants.

**Tests:** all suites; see the mapping in [testing.md](testing.md#brief-7-scenarios-and-where-they-are-proven) · **Latest run:** Vitest 56/56, pytest 21/21

## Assessment 13: Financial API contracts

**Built:** documentation of the transaction lifecycle, ledger semantics, idempotency, error codes, webhook signatures, pagination, statement exports and test-mode setup; generated OpenAPI for the Python service.

**Docs:** [api.md](api.md), [architecture.md](architecture.md), [er-diagram.md](er-diagram.md) · **Evidence:** `/api/py/openapi.json`

## Assessment 14: Deployment

**Built:** production deployment on Vercel with managed HTTPS and HSTS, per-environment configuration with secrets stored as sensitive variables, TLS-only database connections, health endpoint and structured request logs.

**Docs:** [deployment.md](deployment.md) · **Evidence:** live URL, production check table

## Assessment 15: Financial incident scenarios

**Built:** each scenario can be reproduced on demand and inspected with the ops tools:

| Scenario | Reproduce | Investigate | Recovery / proof |
|---|---|---|---|
| Duplicate payment events | **Ops → Payments**, *Succeed* with 3 deliveries or *Replay last event* | Webhook log shows `duplicate ignored`; audit log `webhook.duplicate_ignored` | Wallet credited once; reconciliation matched |
| Mismatched provider settlement | *Settle short* on an intent | Reconciliation shows a break with the expected and actual amounts | Break stays visible until handled |
| Settlement failed after spending | `/ops/demo` → Failed settlement | Intent's failure reason; reconciliation break | Wallet never goes negative; ledger total 0 |
| Unbalanced ledger attempt | Direct unbalanced insert (`tests/ledger.test.ts`) or unbalanced legs | `UNBALANCED` error; DB rejects the commit | Nothing written |
| Suspicious activity | Several quick transfers, or a large one to a new beneficiary | **Ops → Risk alerts** with reasons and score | Ops review; transfer can be reversed |
| Latency | Request logs carry `ms` per request | Vercel runtime logs by request id | Production transfer ~1 s |

## Capstone (§7)

Concurrent transfers, duplicate payment webhooks, failed settlement and reversal are each one click on **Ops → Capstone demo** (`/ops/demo`). Every run reports its steps and invariant checks, including that the ledger still sums to zero and that no retry debited or credited twice. Covered by `tests/demo.test.ts` and verified on production.
