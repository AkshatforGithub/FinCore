# Architecture

FinCore is one Vercel project with two runtimes:

- **Next.js (Node)** serves the UI and every `/api/*` route handler. It is the only thing that writes to Postgres.
- **FastAPI (Python)** at `/api/py/*` is stateless. It computes fees, interest, statement totals/CSV and risk scores.

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js pages<br/>(customer + ops)"]
  end
  subgraph Vercel
    API["Route handlers<br/>app/api/*"]
    LEDGER["lib/ledger.ts<br/>postTransaction / reverse"]
    PROV["lib/provider.ts<br/>verify + apply webhook"]
    AI["lib/ai<br/>assistant + read-only tools"]
    PY["FastAPI<br/>api/py/index.py"]
  end
  DB[("Neon Postgres")]
  GROQ["Groq<br/>gpt-oss-120b / 20b"]
  SIM["Simulated provider<br/>/api/provider/simulate"]

  UI -->|fetch + Acting-as cookie| API
  API --> LEDGER --> DB
  API --> PROV --> LEDGER
  SIM -->|HMAC-signed event| PROV
  API -->|fees, statement, risk| PY
  API --> AI -->|stream| GROQ
  AI -->|tools read| DB
```

## Service boundaries and data ownership

| Service | Owns | Reads | Writes to Postgres |
|---|---|---|---|
| Next.js pages (browser) | UI state only | everything through `/api/*` | never directly |
| Next.js route handlers | users, wallets, beneficiaries, transactions, ledger entries, payment intents, provider events, disputes, risk alerts, audit log | Postgres | yes: the only writer |
| FastAPI (`/api/py/*`) | fee, interest, statement and risk rules | only the request body | no: stateless, no DB credentials |
| Simulated provider | provider event payloads it signs | payment intents | through the webhook handler only |
| Groq (assistant) | nothing | tool results for the acting customer | no |

```mermaid
flowchart TB
  subgraph Customer flows
    T[Transfer] --> LT[postTransaction]
    TU[Top up] --> PI[(payment_intents)]
  end
  subgraph Provider flows
    SIM[Signed event] --> WH[handleWebhook] --> PE[(provider_events)]
    WH --> LT
  end
  subgraph Ops flows
    REV[Reverse / resolve dispute] --> LR[reverseTransaction] --> LT
    REC[Reconciliation] -.reads.-> PE & PI & LE
  end
  LT --> TX[(transactions)] & LE[(ledger_entries)] & AU[(audit_log)]
  T -.fee quote.-> PY[FastAPI]
  T -.after response.-> PY -.flagged.-> RA[(risk_alerts)]
```

All money movement goes through `postTransaction` (`lib/ledger.ts`); apart from the seed script's opening balances, nothing else inserts ledger entries.

## Money movement

Every movement is a transaction with two or more ledger legs that sum to zero. Balances are never stored; a wallet's balance is the sum of its entries (`wallet_balances` view). Ledger entries are insert-only: a trigger rejects UPDATE and DELETE.

System wallets keep the books balanced:

| Wallet | Role |
|---|---|
| `sys_clearing` | The outside world. Top-ups debit it, so it goes negative by the total simulated money brought in. |
| `sys_fees` | Fee income from transfers. |

### Posting a transfer

```mermaid
sequenceDiagram
  participant C as Customer
  participant R as POST /api/transfers
  participant P as FastAPI /fees
  participant L as postTransaction
  participant DB as Postgres

  C->>R: amount, beneficiary, Idempotency-Key
  R->>P: quote fee (fee waived if unreachable)
  R->>L: legs: from −(amount+fee), to +amount, fees +fee
  L->>DB: BEGIN
  L->>DB: idempotency key exists? → return stored result
  L->>DB: SELECT wallets … FOR UPDATE (ordered by id)
  L->>DB: check customer balances stay ≥ 0
  L->>DB: INSERT transaction, entries, audit row
  L->>DB: COMMIT
  R-->>C: 201 transaction (or 200 replay)
  R--)P: risk score after the response (alert if flagged)
```

Why this is safe under concurrency:

- **Row locks in id order.** Two transfers that touch the same wallets queue on the lock instead of both reading the old balance, and the fixed order means they can never deadlock.
- **Idempotency key is unique.** A retry finds the stored transaction; two retries racing each other hit the unique constraint and the loser returns the winner's result.
- **Reversals** post the mirror image of the original legs with `reverses_id` set. A partial unique index on `reverses_id` makes a second reversal impossible.

### Top-ups and webhooks

```mermaid
sequenceDiagram
  participant C as Customer
  participant T as POST /api/topups
  participant S as Simulated provider
  participant W as handleWebhook
  participant DB as Postgres

  C->>T: amount, Idempotency-Key
  T->>DB: INSERT payment_intent (created)
  Note over DB: ledger untouched
  S->>W: payment.succeeded (signed, maybe 3× at once)
  W->>W: verify HMAC + timestamp (±300 s)
  W->>DB: BEGIN, then INSERT provider_event ON CONFLICT DO NOTHING
  alt duplicate event id
    W->>DB: audit "duplicate ignored", then COMMIT
  else first delivery
    W->>DB: lock intent, post topup (clearing → wallet), intent = succeeded, audit, then COMMIT
  end
  S->>W: settlement.failed
  W->>DB: reverse the top-up (savepoint)
  alt customer already spent it
    W->>DB: keep intent's failure reason (reconciliation shows a break)
  end
```

Intent state machine: `created → succeeded → settled`, `created → failed`, `succeeded → failed` (settlement failed). Events that don't fit the current state are stored with an `ignored: …` outcome and change nothing.

**Reconciliation** compares the provider's latest stored event per intent with what the ledger holds for it (top-up minus reversal) and labels each intent matched, pending or break.

## Python service

| Endpoint | Purpose |
|---|---|
| `GET /api/py/health` | Liveness |
| `POST /api/py/fees` | Transfer fee quote (`Decimal`, rounded half-up to cents) |
| `POST /api/py/interest` | Simple interest preview |
| `POST /api/py/statement` | Statement totals and CSV |
| `POST /api/py/risk/score` | Rule-based risk score: decision support, not proof of fraud |

If the service is down, transfers still post: the fee is waived and logged, fee previews show "unavailable" and risk scoring is skipped.

## Assistant

A right-side drawer on customer pages. `POST /api/assistant` runs `streamText` with four read-only tools scoped to the acting user (balances, recent transactions, disputes, top-ups). Tools return pre-formatted amounts so the model never does money arithmetic. Models are tried in order: Groq `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, then a deterministic mock (also used when there is no key or `AI_ENABLED=false`).

## Request handling

Every route is wrapped by `route()` in `lib/api.ts`: it assigns a request id (echoed as `x-request-id`), logs one JSON line per request, validates with Zod, and turns errors into `{ "error": { "code", "message", "requestId" } }`. Unexpected errors return `INTERNAL_ERROR` with no stack trace.
