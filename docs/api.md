# API

All routes live under `app/api/*` (Next.js route handlers, Node runtime) except `/api/py/*` (FastAPI).

**API base URL:** `https://fincore-beryl-six.vercel.app/api` (local: `http://localhost:3000/api`).
The FastAPI service publishes a generated OpenAPI spec at [`/api/py/openapi.json`](https://fincore-beryl-six.vercel.app/api/py/openapi.json) with Swagger UI at [`/api/py/docs`](https://fincore-beryl-six.vercel.app/api/py/docs).

**Conventions**

- The acting user comes from the `demo_user` cookie set by the **Acting as** menu (a demo identity: `alice`, `bob` or `ops`). Every route checks ownership and role on the server.
- Amounts are integer cents.
- Errors: `{ "error": { "code": "INSUFFICIENT_FUNDS", "message": "…", "requestId": "…" } }`. Every response carries `x-request-id`.
- Validation failures return `400 VALIDATION_ERROR`, a customer route called as ops (or the reverse) returns `403 FORBIDDEN`.
- Routes marked **Idempotency-Key** require that header. Repeating a key returns the original result with `200` instead of `201` and changes nothing. Keys are scoped per user.
- Cursor pagination (`?cursor=&limit=`, max 100) on transaction lists and the audit log. Responses include `nextCursor`.

## Demo user

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/demo-user` | | Seeded users for the menu |
| POST | `/api/demo-user` | `{ userId }` | Sets the cookie |
| GET | `/api/me` | | Current acting user |

## Customer

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/wallets` | | Own wallets with balances |
| GET | `/api/beneficiaries` | | |
| POST | `/api/beneficiaries` | `{ walletId, nickname }` | Another customer's wallet only |
| DELETE | `/api/beneficiaries/:id` | | |
| POST | `/api/transfers` | `{ fromWalletId, beneficiaryId, amount, note? }` | **Idempotency-Key**. Max $10,000. Fee 0.3%, min $0.10, max $5.00 (waived if the Python service is down). `422 INSUFFICIENT_FUNDS` |
| GET | `/api/transactions` | `status?, cursor?, limit?` | Own wallets only |
| GET | `/api/transactions/:id` | | One own transaction with its label and net effect |
| GET | `/api/statements` | `walletId, period=YYYY-MM` | Totals + CSV from FastAPI; `503 STATEMENT_UNAVAILABLE` if it is down |
| GET | `/api/topups` | | Own payment intents |
| POST | `/api/topups` | `{ walletId, amount }` | **Idempotency-Key**. Creates an intent only; max $5,000 |
| GET | `/api/disputes` | | Own disputes |
| POST | `/api/disputes` | `{ transactionId, reason }` | Own posted, non-reversal transactions; one open dispute each |
| POST | `/api/assistant` | AI SDK UI messages | Streams; read-only tools |

## Payment provider

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/api/webhooks/provider` | provider event (raw JSON) | Header `provider-signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">`. `401 INVALID_SIGNATURE` / `STALE_SIGNATURE` (±300 s). Duplicates return `200` with `duplicate: true` |
| POST | `/api/provider/simulate` | `{ intentId, action, deliveries?, signature? }` | The fake provider. `action`: `succeed`, `fail`, `settle`, `settle_short`, `settlement_failed`, `replay`. `deliveries` 1–3 sends the same event concurrently. `signature`: `valid`, `invalid`, `stale`. Customers can drive only their own intents |

Event types: `payment.succeeded`, `payment.failed`, `payment.settled`, `settlement.failed`.

## Ops (acting as Ops Analyst)

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/ops/overview` | | Ledger total, balances by wallet kind, recon summary, counts |
| GET | `/api/ops/transactions` | `status?, cursor?, limit?` | All transactions |
| POST | `/api/ops/transactions/:id/reverse` | `{ reason }` | `201`; a second attempt is `409 ALREADY_REVERSED`; `422 INSUFFICIENT_FUNDS` if the money is gone |
| GET | `/api/ops/disputes` | `status?` | |
| POST | `/api/ops/disputes/:id` | `{ decision: "resolve" \| "reject", note, reverse? }` | Reversal, dispute update and audit commit together |
| GET | `/api/ops/provider-events` | | Webhook log with outcomes |
| GET | `/api/ops/reconciliation` | | Per intent: matched, pending or break |
| GET | `/api/ops/risk-alerts` | | Decision support, not proof of fraud |
| GET | `/api/ops/audit` | `entity?, cursor?, limit?` | |
| POST | `/api/ops/demo` | `{ scenario }` | Capstone: `concurrent`, `webhooks`, `settlement`, `reversal`. Returns steps and invariant checks |
| POST | `/api/ops/demo/reset` | | Wipes and reseeds the demo data |

## Python (`/api/py/*`)

| Method | Path | Body |
|---|---|---|
| GET | `/api/py/health` | |
| POST | `/api/py/fees` | `{ amount }` |
| POST | `/api/py/interest` | `{ balance, apy, days }` |
| POST | `/api/py/statement` | `{ wallet_id, period, opening_balance, entries[] }` |
| POST | `/api/py/risk/score` | `{ amount, at, recent[], average_amount, beneficiary_added_at }` |

## Transaction lifecycle

| Type | Created by | Legs |
|---|---|---|
| `transfer` | `POST /api/transfers` | sender −(amount + fee), beneficiary +amount, `sys_fees` +fee |
| `topup` | `payment.succeeded` webhook | `sys_clearing` −amount, customer wallet +amount |
| `reversal` | ops reversal, dispute resolved with reversal, or `settlement.failed` | the original legs with signs flipped; `reverses_id` points at the original |

Transactions are written as `posted` in the same DB transaction as their ledger entries. When a reversal posts, the original moves to `reversed`; the UI shows it with the amount struck through. Ledger entries themselves never change.

Payment intents: `created → succeeded → settled`, `created → failed`, `succeeded → failed` (settlement failed). Disputes: `open → resolved | rejected`.

## Idempotency and retries

| Operation | Key | Repeat behaviour |
|---|---|---|
| Transfer | `Idempotency-Key` header, stored as `<userId>:<key>` in `transactions.idempotency_key` (unique) | `200`, `replayed: true`, same transaction, no new entries |
| Top-up intent | `Idempotency-Key` header, stored in `payment_intents.idempotency_key` (unique) | `200`, same intent |
| Webhook event | event `id`, stored in `provider_events.provider_event_id` (unique) | `200`, `duplicate: true`, nothing applied |
| Top-up posting | `topup-<intentId>` | the intent is credited at most once |
| Reversal | `reverse-<transactionId>` plus a unique index on `reverses_id` | `409 ALREADY_REVERSED` |

Two identical requests that arrive at the same moment both reach the database; the unique constraint lets one win and the other returns the winner's result.

## Webhook signatures

Header: `provider-signature: t=<unix seconds>,v1=<hex>` where `hex = HMAC-SHA256(PROVIDER_WEBHOOK_SECRET, "<t>.<raw body>")`. The receiver reads the raw body before parsing, rejects timestamps more than 300 seconds away, and compares signatures in constant time.

## Statement exports

`GET /api/statements?walletId=…&period=YYYY-MM` returns opening and closing balance, totals and a CSV string for the calendar month (UTC). The Python service computes it with `Decimal`; the Statements page downloads the CSV.

## Test mode

The payment provider runs in test mode only: `POST /api/provider/simulate` (or **Ops → Payments**) signs events with the shared secret and delivers them to the real webhook handler, including duplicate, forged (`invalid`) and expired (`stale`) deliveries.

## Error codes

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Body or query failed Zod validation; the message names each field |
| `INVALID_JSON` | 400 | Body is not JSON |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | Missing or over-long `Idempotency-Key` |
| `SAME_WALLET` | 400 | Transfer to the sending wallet |
| `OWN_WALLET` | 400 | Adding one's own wallet as a beneficiary |
| `INVALID_CURSOR` | 400 | Malformed pagination cursor |
| `INVALID_DECISION` | 400 | Reversal requested while rejecting a dispute |
| `INVALID_SIGNATURE` | 401 | Webhook signature missing, malformed or wrong |
| `STALE_SIGNATURE` | 401 | Webhook timestamp outside ±300 s |
| `FORBIDDEN` | 403 | Customer route called as ops, or ops route as a customer |
| `NOT_FOUND`, `WALLET_NOT_FOUND`, `BENEFICIARY_NOT_FOUND`, `INTENT_NOT_FOUND`, `UNKNOWN_USER` | 404 | Unknown id, or one owned by someone else |
| `ALREADY_REVERSED` | 409 | Second reversal of a transaction |
| `NOT_REVERSIBLE` | 409 | Reversing a reversal or a non-posted transaction |
| `NOT_DISPUTABLE`, `DISPUTE_ALREADY_OPEN`, `DISPUTE_CLOSED` | 409 | Dispute rules |
| `DUPLICATE_BENEFICIARY` | 409 | Beneficiary already saved |
| `NOTHING_TO_REPLAY` | 409 | Simulator replay before any event was sent |
| `INSUFFICIENT_FUNDS` | 422 | A customer wallet would go below zero |
| `STATEMENT_UNAVAILABLE` | 503 | Calculation service unreachable |
| `INTERNAL_ERROR` | 500 | Anything unexpected (no details are returned) |
