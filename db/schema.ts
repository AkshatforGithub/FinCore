import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// Money is always stored as integer minor units (cents) in a BIGINT.
const money = (name: string) => bigint(name, { mode: "number" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum("user_role", ["customer", "ops"]);
export const walletKind = pgEnum("wallet_kind", ["customer", "external_clearing", "fees"]);
export const txnType = pgEnum("txn_type", ["transfer", "topup", "refund", "reversal"]);
export const txnStatus = pgEnum("txn_status", ["pending", "posted", "failed", "reversed"]);
export const intentStatus = pgEnum("intent_status", ["created", "succeeded", "failed", "settled"]);
export const disputeStatus = pgEnum("dispute_status", ["open", "resolved", "rejected"]);

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  role: userRole("role").notNull(),
  createdAt: createdAt(),
});

export const wallets = pgTable("wallets", {
  id: text("id").primaryKey(),
  userId: text("user_id").references(() => users.id), // null for system wallets
  name: text("name").notNull(),
  kind: walletKind("kind").notNull().default("customer"),
  currency: text("currency").notNull().default("USD"),
  createdAt: createdAt(),
});

export const beneficiaries = pgTable(
  "beneficiaries",
  {
    id: text("id").primaryKey(),
    ownerId: text("owner_id").notNull().references(() => users.id),
    walletId: text("wallet_id").notNull().references(() => wallets.id),
    nickname: text("nickname").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("beneficiaries_owner_wallet").on(t.ownerId, t.walletId)],
);

export const transactions = pgTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    type: txnType("type").notNull(),
    status: txnStatus("status").notNull(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    description: text("description").notNull().default(""),
    initiatedBy: text("initiated_by").notNull(),
    reversesId: text("reverses_id"),
    createdAt: createdAt(),
  },
  (t) => [
    // A transaction can be reversed at most once.
    uniqueIndex("transactions_reverses_once").on(t.reversesId).where(sql`${t.reversesId} is not null`),
    index("transactions_created_at").on(t.createdAt),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id").notNull().references(() => transactions.id),
    walletId: text("wallet_id").notNull().references(() => wallets.id),
    amount: money("amount").notNull(), // signed: + credit, - debit
    createdAt: createdAt(),
  },
  (t) => [
    check("ledger_entries_amount_nonzero", sql`${t.amount} <> 0`),
    index("ledger_entries_wallet").on(t.walletId),
    index("ledger_entries_txn").on(t.transactionId),
  ],
);

export const paymentIntents = pgTable("payment_intents", {
  id: text("id").primaryKey(),
  walletId: text("wallet_id").notNull().references(() => wallets.id),
  amount: money("amount").notNull(),
  status: intentStatus("status").notNull().default("created"),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  createdBy: text("created_by").notNull(),
  transactionId: text("transaction_id").references(() => transactions.id),
  settledAmount: money("settled_amount"),
  failureReason: text("failure_reason"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("payment_intents_amount_positive", sql`${t.amount} > 0`),
  index("payment_intents_created_at").on(t.createdAt),
]);

export const providerEvents = pgTable("provider_events", {
  id: text("id").primaryKey(),
  providerEventId: text("provider_event_id").notNull().unique(),
  type: text("type").notNull(),
  intentId: text("intent_id").notNull(),
  payload: jsonb("payload").notNull(),
  outcome: text("outcome").notNull(), // what the receiver did with it: applied | ignored: <reason>
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("provider_events_intent").on(t.intentId)]);

export const disputes = pgTable("disputes", {
  id: text("id").primaryKey(),
  transactionId: text("transaction_id").notNull().references(() => transactions.id),
  openedBy: text("opened_by").notNull().references(() => users.id),
  reason: text("reason").notNull(),
  status: disputeStatus("status").notNull().default("open"),
  resolutionNote: text("resolution_note"),
  resolvedBy: text("resolved_by").references(() => users.id),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  reversalId: text("reversal_id").references(() => transactions.id),
  createdAt: createdAt(),
}, (t) => [
  // At most one open dispute per transaction.
  uniqueIndex("disputes_one_open").on(t.transactionId).where(sql`${t.status} = 'open'`),
  index("disputes_created_at").on(t.createdAt),
]);

export const riskAlerts = pgTable("risk_alerts", {
  id: text("id").primaryKey(),
  walletId: text("wallet_id").notNull().references(() => wallets.id),
  transactionId: text("transaction_id").references(() => transactions.id),
  score: integer("score").notNull(),
  reasons: jsonb("reasons").notNull(),
  createdAt: createdAt(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: text("id").primaryKey(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    data: jsonb("data"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_created_at").on(t.createdAt)],
);
