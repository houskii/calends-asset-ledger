-- Only the private ledger stores salary settings. Share its revision guard.
CREATE TRIGGER rev_salary_insert AFTER INSERT ON kv
WHEN NEW.key = 'salaryProfile'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_salary_update AFTER UPDATE ON kv
WHEN NEW.key = 'salaryProfile' OR OLD.key = 'salaryProfile'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_salary_delete AFTER DELETE ON kv
WHEN OLD.key = 'salaryProfile'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
