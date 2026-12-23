-- Calendar buckets use Asia/Kolkata (UTC+05:30), like the dashboard.
-- Update the projection in the same transaction as each order or review.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS daily (
 day INTEGER NOT NULL, status TEXT NOT NULL, n INTEGER NOT NULL CHECK(n>=0),
 volume INTEGER NOT NULL CHECK(volume>=0), PRIMARY KEY(day,status)
) STRICT;
DELETE FROM daily;
INSERT INTO daily
 SELECT ((created+19800000)/86400000)*86400000-19800000,status,count(*),sum(amount)
 FROM orders GROUP BY 1,2;
CREATE TRIGGER IF NOT EXISTS daily_insert AFTER INSERT ON orders BEGIN
 INSERT INTO daily VALUES(((NEW.created+19800000)/86400000)*86400000-19800000,NEW.status,1,NEW.amount)
 ON CONFLICT(day,status) DO UPDATE SET n=n+1,volume=volume+NEW.amount;
END;
CREATE TRIGGER IF NOT EXISTS daily_change AFTER UPDATE OF status,amount,created ON orders
 WHEN NEW.status<>OLD.status OR NEW.amount<>OLD.amount OR NEW.created<>OLD.created BEGIN
 UPDATE daily SET n=n-1,volume=volume-OLD.amount
 WHERE day=((OLD.created+19800000)/86400000)*86400000-19800000 AND status=OLD.status;
 INSERT INTO daily VALUES(((NEW.created+19800000)/86400000)*86400000-19800000,NEW.status,1,NEW.amount)
 ON CONFLICT(day,status) DO UPDATE SET n=n+1,volume=volume+NEW.amount;
END;
CREATE TRIGGER IF NOT EXISTS daily_delete AFTER DELETE ON orders BEGIN
 UPDATE daily SET n=n-1,volume=volume-OLD.amount
 WHERE day=((OLD.created+19800000)/86400000)*86400000-19800000 AND status=OLD.status;
END;
CREATE INDEX IF NOT EXISTS bank_lookup ON deposits(merchant,provider,amount,received);
CREATE INDEX IF NOT EXISTS bank_date ON deposits(received DESC);
CREATE INDEX IF NOT EXISTS events_by_id ON operations(event);
CREATE INDEX IF NOT EXISTS events_by_op ON operations(op);
PRAGMA user_version=2;
COMMIT;
