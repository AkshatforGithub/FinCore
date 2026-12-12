# Deployment

| | |
|---|---|
| Live application | https://fincore-beryl-six.vercel.app |
| API base URL | https://fincore-beryl-six.vercel.app/api |
| Python service | https://fincore-beryl-six.vercel.app/api/py (Swagger UI at `/api/py/docs`) |
| Hosting | Vercel (project `fincore`) |
| Database | Neon Postgres, provisioned through the Vercel Marketplace |

## How it is deployed

One Vercel project serves both runtimes:

- **Next.js** builds the pages and the `app/api/*` route handlers as Node.js functions.
- **FastAPI** is deployed as a Vercel Python function from `api/py/index.py`. `vercel.json` rewrites `/api/py/*` to it and excludes the test files from the bundle.
- The Next.js functions find the Python service at the deployment's own URL (`VERCEL_PROJECT_PRODUCTION_URL` in production, `VERCEL_URL` in previews), so no service URL needs configuring.

```bash
npx vercel env pull .env.local --yes   # local copy of the project's environment
npm run db:migrate                     # apply db/migrations to the target database
npm run db:seed                        # demo data
npx vercel deploy                      # preview deployment
npx vercel deploy --prod               # production
```

## Environments and configuration

Configuration lives in Vercel's environment settings per environment (Production, Preview, Development); `npx vercel env pull` writes the Development values to the git-ignored `.env.local`. Only `.env.example` with placeholders is committed.

| Variable | Production / Preview | Development |
|---|---|---|
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` and the related `PG*` / `POSTGRES_*` values | set by the Neon integration | set by the Neon integration |
| `PROVIDER_WEBHOOK_SECRET` | sensitive (write-only) | plain |
| `GROQ_API_KEY` | sensitive (write-only) | plain |

Sensitive variables cannot be read back from the dashboard or CLI once set.

## HTTPS

Vercel terminates TLS with a managed certificate. Plain HTTP is redirected, and HSTS is sent on every response:

```
$ curl -sI http://fincore-beryl-six.vercel.app
HTTP/1.0 308 Permanent Redirect
Location: https://fincore-beryl-six.vercel.app/

$ curl -sI https://fincore-beryl-six.vercel.app
HTTP/2 200
server: Vercel
strict-transport-security: max-age=63072000; includeSubDomains; preload
```

## Database access

- The app connects through Neon's pooled endpoint with `sslmode=require`; migrations use the unpooled endpoint.
- Credentials exist only in Vercel's environment settings and the local git-ignored `.env.local`.
- Only the Next.js server writes to Postgres. The Python service is stateless and has no database credentials.
- Ledger integrity is enforced in the database itself: an insert-only trigger on `ledger_entries`, check constraints and unique indexes (see [Data model](er-diagram.md)).

## Health and logs

| Check | URL | Expected |
|---|---|---|
| App | `GET /` | `200` |
| Python service | `GET /api/py/health` | `{"status":"ok","service":"fincore-py"}` |
| Ledger | **Ops → Overview** or `GET /api/ops/overview` (as ops) | ledger total `0`, `balanced: true` |
| Payments | **Ops → Reconciliation** | breaks listed per intent |

Every API request writes one JSON log line (`level`, `msg`, `requestId`, `method`, `path`, `status`, `ms`), visible in the Vercel dashboard's runtime logs or with `npx vercel logs`. The same request id is returned to the client in the `x-request-id` header and inside every error body, and is forwarded to the Python service, which logs it too.

## Production check (2026-12-12)

After the production deploy, the following were run against the live URL:

| Check | Result |
|---|---|
| `/`, `/ops/demo`, `/api/me`, `/api/wallets`, `/api/py/health` | all `200`, under 1 s |
| Transfer $50.00 Alice → Bob | `201`, fee $0.15 from the Python service, ~1 s |
| `/ops/demo` concurrent transfers | all checks pass, ledger 0 |
| `/ops/demo` duplicate webhooks | all checks pass, ledger 0 |
| `/ops/demo` failed settlement | all checks pass, ledger 0 |
| `/ops/demo` reversal | all checks pass, ledger 0 |
| Assistant "What is my balance?" | answered via Groq using the `getBalances` tool |
| Demo data reset | `200`, seeded balances restored |
