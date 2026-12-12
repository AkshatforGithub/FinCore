# Simulation and operating notes

FinCore moves **simulated money only**. All data is synthetic.

## What is simulated

| Area | How it works here |
|---|---|
| Money | Every balance is simulated and labelled **SIMULATED MONEY** in the top bar. All wallets are USD. |
| Identity | The **Acting as** menu (Alice, Bob, Ops Analyst) sets a `demo_user` cookie. The server enforces ownership and role on every route: customers can only see and move their own money, and ops routes require the ops user. |
| Payment provider | A test-mode provider built into the app (`/api/provider/simulate`, **Ops → Payments**). It signs events with HMAC-SHA256 and delivers them to the real webhook handler, including duplicate, forged and expired deliveries. |
| Transfer limits | Up to $10,000 per transfer and $5,000 per top-up. |

## Behaviour worth knowing

- **Tests and the demo share one database**, and the tests reset it. Run `npm run db:seed` afterwards, or press **Reset demo data** on `/ops/demo`.
- **Risk scores are decision support, not proof of fraud.** Rules and points: 5 or more transfers within 10 minutes (40), an amount of at least $100 and 5× the customer's average (35), $500 or more to a beneficiary added within the last hour (30), any transfer of $5,000 or more (20). A score of 50 or more (capped at 100) raises an alert for ops; transfers are never blocked.
- **If the Python service is unreachable**, transfers still post with the fee waived (and a log line), the fee preview shows "unavailable", statements return `503 STATEMENT_UNAVAILABLE`, and risk scoring is skipped.
- **A settlement failure after the customer spent the money** is handled without overdrawing the wallet: the reversal is refused, the intent keeps the failure reason, and reconciliation shows a break for ops.
- **The AI assistant is read-only.** It answers questions about the customer's own balances, transactions, disputes and top-ups. Without a Groq key, or with `AI_ENABLED=false`, a deterministic mock model answers instead, and every other page works the same.
- **Refunds are modelled as reversals**: resolving a dispute with **Resolve and reverse** posts the mirrored ledger legs.
- **Statements cover one calendar month in UTC.**
- **Latency.** In production a transfer completes in about one second. From a development machine far from the database each round trip is slower, so local transfers take several seconds.
