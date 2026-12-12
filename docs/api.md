# API

All routes live under `app/api/*` (Next.js route handlers, Node runtime) except `/api/py/*` (FastAPI).

**Conventions**

- The acting user comes from the `demo_user` cookie set by the **Acting as** menu. This is not authentication. Routes still check ownership and role.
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
| GET | `/api/transactions/:id` | | Includes ledger legs |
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
