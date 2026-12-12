# AI assistant

Customers can ask a read-only assistant about their own account: balances, recent transactions, disputes and top-ups. It opens from the **Assistant** button in the top bar as a right-side drawer on customer pages.

## Workflow

```mermaid
sequenceDiagram
  participant U as Customer (drawer)
  participant R as POST /api/assistant
  participant M as Model chain
  participant T as Read-only tools
  participant DB as Postgres

  U->>R: chat messages (user/assistant only)
  R->>R: requireCustomer, Zod-validate body
  R->>M: system prompt + messages + tools (max 5 steps)
  M->>T: e.g. getBalances()
  T->>DB: query filtered by the acting user's id
  DB-->>T: rows
  T-->>M: pre-formatted amounts ("$1,450.00")
  M-->>R: streamed answer
  R-->>U: UI message stream (text + tool chips)
```

## Components

| Piece | File | Role |
|---|---|---|
| Drawer UI | `components/assistant.tsx` | `useChat` with streaming, **Stop**, "Thinking…" state, error box with **Try again**, and a chip per tool call ("Checked your balances") so the user sees which data the answer used |
| Route | `app/api/assistant/route.ts` | Customer-only; validates up to 40 messages; refuses client-sent `system` messages; `streamText` with `stopWhen: isStepCount(5)` |
| Tools | `lib/ai/tools.ts` | Four read-only tools, each wrapping a query already filtered by user id |
| Model chain | `lib/ai/model.ts` | Groq `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → mock, moving on when a call fails before streaming starts |
| Mock model | `lib/ai/mock-model.ts` | Deterministic: picks a tool by keyword, then summarises the tool result. Runs the real tool loop and streaming |

The drawer is remounted when the acting user changes, so one customer's conversation never appears for another.

## Tools

| Tool | Input | Returns |
|---|---|---|
| `getBalances` | none | each wallet's id, name and formatted balance, plus the total |
| `recentTransactions` | `limit` 1–20 (default 5), optional `status` | id, date, description, note, type, status, signed formatted amount |
| `myDisputes` | none | up to 20 disputes: amount, status, reason, outcome, whether money was returned |
| `myTopups` | none | up to 20 top-ups: amount, status, failure reason, date |

Inputs are Zod schemas, validated before the tool runs. Amounts are formatted by the server, so the model never does money arithmetic.

## Prompt

The system prompt (built per request in `app/api/assistant/route.ts`) tells the model that it is inside FinCore with simulated money, the customer's name and today's date, to use the tools and never guess numbers, to quote amounts exactly as the tools return them, that it is read-only and should point to the Transfer, Top up or Transactions pages for actions, and that it only knows this customer's data.

## Configuration

| Variable | Effect |
|---|---|
| `GROQ_API_KEY` | Enables the Groq models. Server-side only |
| `AI_ENABLED=false` | Uses the mock model directly |
| `AI_MODEL` | Primary model (default `openai/gpt-oss-120b`) |
| `AI_FALLBACK_MODEL` | Second model (default `openai/gpt-oss-20b`) |

## Safety properties

- **Authorization:** only customers can call the route, and every tool is bound to the acting user's id on the server. The model cannot name a different user or wallet.
- **Read-only:** no tool can move money or change data.
- **Bounded:** at most 5 model steps per request and 40 messages per conversation.
- **Graceful degradation:** if both Groq models fail, the mock answers; if the drawer errors, the rest of the app is unaffected. Every task the assistant helps with can also be done from the normal pages.
- **Logging:** a failed model call logs the model id and a truncated error, not the conversation.

## Tests

`tests/assistant.test.ts` runs with the mock model: it checks that balances come from the tool with the real numbers, that one customer cannot see another's data, that transaction lookups work, that the route is customer-only and validates its body, and that the chain falls through to the next model when one fails.
