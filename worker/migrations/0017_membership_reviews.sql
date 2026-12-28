-- Private owner decisions share the revision guard with spending plans.
CREATE TRIGGER rev_membership_reviews_insert AFTER INSERT ON kv
WHEN NEW.key = 'membershipReviews'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_membership_reviews_update AFTER UPDATE ON kv
WHEN NEW.key = 'membershipReviews' OR OLD.key = 'membershipReviews'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
CREATE TRIGGER rev_membership_reviews_delete AFTER DELETE ON kv
WHEN OLD.key = 'membershipReviews'
BEGIN
  UPDATE kv SET value = CAST(value AS INTEGER) + 1 WHERE key = 'rev';
END;
