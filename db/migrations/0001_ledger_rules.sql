-- Ledger entries are append-only: corrections are new reversing entries, never edits.
CREATE OR REPLACE FUNCTION ledger_entries_block_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_update_delete
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_block_change();
--> statement-breakpoint
-- Double-entry check at commit time: every transaction's entries must sum to zero.
CREATE OR REPLACE FUNCTION ledger_entries_check_balanced() RETURNS trigger AS $$
DECLARE total bigint;
BEGIN
  SELECT COALESCE(SUM(amount), 0) INTO total FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF total <> 0 THEN
    RAISE EXCEPTION 'transaction % is unbalanced (sum = %)', NEW.transaction_id, total;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ledger_entries_check_balanced();
--> statement-breakpoint
-- Balance of a wallet = sum of its ledger entries.
CREATE VIEW wallet_balances AS
  SELECT w.id AS wallet_id, w.user_id, w.kind, COALESCE(SUM(e.amount), 0)::bigint AS balance
  FROM wallets w LEFT JOIN ledger_entries e ON e.wallet_id = w.id
  GROUP BY w.id;
