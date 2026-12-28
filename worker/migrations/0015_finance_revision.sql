-- Include the finance book in the same optimistic concurrency boundary as subscription writes.
CREATE TRIGGER rev_finance_insert AFTER INSERT ON kv
WHEN NEW.key IN ('assets','ledgerEntries','cashPlans')
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_finance_update AFTER UPDATE ON kv
WHEN NEW.key IN ('assets','ledgerEntries','cashPlans') OR OLD.key IN ('assets','ledgerEntries','cashPlans')
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_finance_delete AFTER DELETE ON kv
WHEN OLD.key IN ('assets','ledgerEntries','cashPlans')
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
