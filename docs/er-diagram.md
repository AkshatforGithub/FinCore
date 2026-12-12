# Data model

```mermaid
erDiagram
  users ||--o{ wallets : owns
  users ||--o{ beneficiaries : "adds"
  wallets ||--o{ beneficiaries : "is target of"
  transactions ||--|{ ledger_entries : "has legs"
  wallets ||--o{ ledger_entries : "balance = sum"
  transactions |o--o| transactions : "reverses_id (once)"
  wallets ||--o{ payment_intents : "tops up"
  payment_intents |o--o| transactions : "credited by"
  payment_intents ||--o{ provider_events : "receives"
  transactions ||--o{ disputes : "disputed in"
  users ||--o{ disputes : opens
  wallets ||--o{ risk_alerts : flags
  transactions |o--o{ risk_alerts : about

  users {
    text id PK
    text name
    enum role "customer | ops"
  }
  wallets {
    text id PK
    text user_id FK "null for system wallets"
    enum kind "customer | external_clearing | fees"
    text currency
  }
  beneficiaries {
    text id PK
    text owner_id FK
    text wallet_id FK
    text nickname
  }
  transactions {
    text id PK
    enum type "transfer | topup | refund | reversal"
    enum status "pending | posted | failed | reversed"
    text idempotency_key UK
    text reverses_id UK "partial: when set"
    text initiated_by
  }
  ledger_entries {
    text id PK
    text transaction_id FK
    text wallet_id FK
    bigint amount "signed cents, never 0, insert-only"
  }
  payment_intents {
    text id PK
    text wallet_id FK
    bigint amount
    enum status "created | succeeded | failed | settled"
    text idempotency_key UK
    text transaction_id FK
    bigint settled_amount
    text failure_reason
  }
  provider_events {
    text id PK
    text provider_event_id UK "webhook dedupe"
    text type
    text intent_id
    jsonb payload
    text outcome
  }
  disputes {
    text id PK
    text transaction_id FK "one open per transaction"
    text opened_by FK
    enum status "open | resolved | rejected"
    text reversal_id FK
  }
  risk_alerts {
    text id PK
    text wallet_id FK
    text transaction_id FK
    int score
    jsonb reasons
  }
  audit_log {
    text id PK
    text actor
    text action
    text entity
    text entity_id
    jsonb data
  }
```

## Rules enforced by the database

| Rule | How |
|---|---|
| Ledger is append-only | Trigger rejects UPDATE/DELETE on `ledger_entries` |
| No zero legs | `CHECK (amount <> 0)` |
| Every transaction balances | Deferred constraint trigger checks each transaction's entries sum to 0 at commit |
| A retry never posts twice | `transactions.idempotency_key` unique |
| A transaction is reversed at most once | Partial unique index on `transactions.reverses_id` |
| A webhook is applied at most once | `provider_events.provider_event_id` unique |
| One open dispute per transaction | Partial unique index on `disputes(transaction_id) WHERE status = 'open'` |
| Balance | View `wallet_balances` = sum of a wallet's entries |

Money is `BIGINT` cents everywhere in Postgres and TypeScript, and `Decimal` in Python.

`audit_log` has no foreign keys on purpose: it records actions on any entity (transactions, intents, provider events, disputes) and is written in the same DB transaction as the change it describes.
