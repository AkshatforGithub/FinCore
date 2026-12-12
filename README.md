# FinCore

A digital wallet, double-entry ledger and payment-processing demo.

**Live:** https://fincore-beryl-six.vercel.app · **API:** https://fincore-beryl-six.vercel.app/api · **Python service docs:** [/api/py/docs](https://fincore-beryl-six.vercel.app/api/py/docs)

> **All balances and payments are simulated. No real money, cards or credentials are used.**
> Demo users are switched with the **Acting as** menu; the server enforces ownership and roles on every request.

Customers hold wallets, add beneficiaries, send transfers, top up through a simulated card provider, download statements, raise disputes and ask a read-only AI assistant about their account. Ops staff see the ledger's health, payments and webhooks, reconciliation, risk alerts, disputes, reversals and an audit log, and can run the four capstone scenarios from one page.

## What it guarantees

- **The ledger always balances.** Every transaction is two or more legs that sum to zero; balances are the sum of a wallet's entries; entries are insert-only (a DB trigger blocks UPDATE/DELETE).
- **Retries never move money twice.** Transfers and top-ups need an `Idempotency-Key`; webhooks are deduplicated by provider event id; a transaction can be reversed only once. All three are enforced by unique constraints, not just application code.
- **Concurrent transfers can't overdraw a wallet.** Wallet rows are locked with `SELECT … FOR UPDATE` in id order (no deadlocks) before balances are checked.
- **Every change is audited** in the same DB transaction as the change itself.

## Capstone demo

Act as **Ops Analyst** and open **Capstone demo** (`/ops/demo`). Each button runs a scenario against the real code paths and ends with invariant checks:

| Scenario | What happens | What it proves |
|---|---|---|
| Concurrent transfers | 6 transfers race for one wallet sized so only 3 fit; then one transfer is sent 3× at once with the same idempotency key | Exactly 3 post, the rest get `INSUFFICIENT_FUNDS`; the retry creates one transaction |
| Duplicate payment webhooks | `payment.succeeded` delivered 3× concurrently, replayed later, replayed with a forged signature | One delivery applied, the wallet credited once, forged event rejected |
| Failed settlement | A credited top-up's settlement fails (reversed); a second fails after the money was spent | The first is reversed; the second's reversal is refused and reconciliation shows a break |
| Reversal | Ops reverse a transfer, then try again | Balances restored; second attempt `409 ALREADY_REVERSED` |

**Reset demo data** on the same page restores the seeded balances.

## Demo walkthrough

1. **Alice** (Dashboard): $1,500 main wallet and $5,000 savings. Send Bob $50 on **Transfer**: the fee preview comes from the Python service.
2. **Top up** $100: the intent stays *created* until the provider says otherwise.
3. Switch to **Ops Analyst** → **Payments**: open the intent with **Provider…**, set deliveries to 3 and press **Succeed**: one is applied, two are ignored. Try an invalid signature, then **Fail settlement**.
4. **Reconciliation** shows each intent as matched, pending or break. **Overview** shows the ledger total, which is always $0.00.
5. Back as Alice: **Transactions** → *Dispute* a transfer. As Ops: **Disputes** → *Resolve and reverse*.
6. Ask the **Assistant** (top bar, customer pages) "what's my balance?" or "show my recent transactions".

## Stack

| Layer | Choice |
|---|---|
| Frontend | Next.js App Router, TypeScript, Tailwind CSS, TanStack Query, Zod |
| Core API | Next.js route handlers (`app/api/*`, Node runtime) |
| Calculations | FastAPI (`api/py/index.py`) as a Vercel Python function: fees, interest, statements, risk scores, all in `Decimal` |
| Database | Neon Postgres, Drizzle ORM and migrations |
| AI | AI SDK with Groq (`openai/gpt-oss-120b` → `openai/gpt-oss-20b` → deterministic mock) |
| Tests | Vitest against a real Postgres, pytest |
| Hosting | Vercel |

## Docs

- [Assessment coverage](docs/assessments.md): how each assessment is met, with code, tests and evidence
- [Architecture](docs/architecture.md): components, service boundaries and data ownership, transfer and webhook sequence diagrams, concurrency
- [Data model](docs/er-diagram.md): ER diagram and the rules the database enforces
- [API](docs/api.md): every route, transaction lifecycle, idempotency, webhook signatures, error codes
- [AI assistant](docs/ai-assistant.md): workflow, tools, prompt, model configuration and safety
- [Testing](docs/testing.md): how to run the suites, the latest results and what each test covers
- [Deployment](docs/deployment.md): Vercel setup, environments, HTTPS, health checks, production verification
- [Simulation and operating notes](docs/limitations.md): what is simulated and how the system behaves at the edges

## Running locally

Requires Node 22+, Python 3.12+ and a Neon Postgres database (the driver connects over Neon's websocket).

```bash
npm install
cp .env.example .env.local        # set DATABASE_URL and PROVIDER_WEBHOOK_SECRET; GROQ_API_KEY is optional
npm run db:migrate
npm run db:seed                   # Alice $1,500 + $5,000 savings, Bob $800, Ops

python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn index:app --app-dir api/py --port 8787   # in a second terminal

npm run dev                       # http://localhost:3000
```

Next.js proxies `/api/py/*` to uvicorn in development. Without the Python service the app still works: fees are waived, statements are unavailable and risk scoring is skipped.

### Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection string |
| `PROVIDER_WEBHOOK_SECRET` | HMAC secret shared by the simulated provider and the webhook receiver |
| `GROQ_API_KEY` | Optional. Without it the assistant uses the mock model |
| `AI_ENABLED` | `false` forces the mock model |
| `AI_MODEL`, `AI_FALLBACK_MODEL` | Override the Groq models |
| `PY_SERVICE_URL` | FastAPI base URL in development (default `http://127.0.0.1:8787`) |

## Tests

```bash
npm test                              # Vitest: ledger, API, provider, disputes, assistant, Python integration, capstone
.venv/bin/pytest api/py/tests -q      # fees, interest, statements, risk
npm run db:seed                       # the tests wipe the database; reseed afterwards
```

Latest run: **Vitest 56/56, pytest 21/21**, `next build` passing. The ledger suite includes a 20-way concurrent transfer test. Full report: [docs/testing.md](docs/testing.md).

## Deploying

The project deploys to Vercel as-is: Next.js plus the Python function at `api/py/index.py` (routed by `vercel.json`). Set `DATABASE_URL`, `PROVIDER_WEBHOOK_SECRET` and optionally `GROQ_API_KEY` in the project's environment, run `npm run db:migrate` against that database, seed it, then `vercel deploy --prod`. Details and the production check: [docs/deployment.md](docs/deployment.md).
