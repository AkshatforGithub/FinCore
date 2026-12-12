# Limitations and deliberate omissions

FinCore is a demonstration build. It moves **simulated money only** and should not be used as a real payment system.

## Not built, on purpose

| Area | What a production system would need |
|---|---|
| Authentication | Real login, sessions, MFA and role-based access. Here the **Acting as** menu sets a cookie anyone can change. Ownership checks are real, identity is not. |
| Payment provider | A real acquirer/PSP. The provider here is a route in the same app that signs events with a shared secret. |
| Background work | Queues and workers for webhooks, retries and risk scoring. Here webhooks are handled inline and risk scoring runs after the response (`after()`), best effort. |
| Caching | None. Every page and API call reads Postgres. |
| Notifications | No email or SMS. |
| CI/CD | Tests run locally only. |
| Multi-currency | Every wallet is USD. No FX. |
| Limits and KYC | Fixed per-transfer ($10,000) and per-top-up ($5,000) caps only. No daily limits, KYC or sanctions screening. |
| Monitoring | Structured JSON logs with request ids; no alerting, tracing or backups. |

## Known behaviours worth knowing

- **Tests and the demo share one database**, and the tests wipe it. Run `npm run db:seed` afterwards (or **Reset demo data** on `/ops/demo`).
- **Reset is open to anyone acting as Ops.** That is fine for a demo and obviously not for anything real.
- **Risk scores are decision support, not proof of fraud.** They are simple rules (velocity, amount vs. the customer's average, a large transfer to a new beneficiary, a large absolute amount) and never block a transfer.
- **If the Python service is down**, transfers still post with the fee waived, fee previews show "unavailable", statements return `503`, and risk scoring is skipped.
- **A settlement failure after the money was spent** cannot be reversed without overdrawing the wallet. The reversal is refused, the intent keeps a failure reason and reconciliation reports a break for ops to handle manually. There is no negative-balance or collections flow.
- **The AI assistant is read-only.** It can describe balances, transactions, disputes and top-ups but cannot move money. Without a Groq key it falls back to a keyword-driven mock model.
- **Latency.** Each transfer takes several database round trips under a row lock. From a far-away machine to Neon this is slow (seconds); deployed next to the database it is much faster. Concurrent transfers on the same wallet queue on the lock by design.
- **Statements are built per calendar month (UTC).**
- `refund` exists as a transaction type in the schema but no flow creates one; refunds are modelled as reversals.
