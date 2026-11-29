-- Phase 3 (2026-11-29): PMS-grade audit log.
-- 1) pgcrypto for sha256. 2) Chain columns. 3) Backfill existing rows.
-- 4) BEFORE INSERT trigger chains every future write (ALL writers covered).
-- 5) UPDATE/DELETE blocked at the database (append-only).
-- 6) audit_verify_chain() recomputes the chain in SQL (same engine as the
--    trigger - no cross-language hash parity risk).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS entry_hash TEXT;

DO $$
DECLARE r RECORD; prev TEXT := ''; h TEXT;
BEGIN
  FOR r IN
    SELECT id, action, entity, COALESCE("entityId", '') eid,
           COALESCE("userId", '') uid, COALESCE("ipAddress", '') ip,
           COALESCE(metadata::text, '') md
    FROM audit_logs ORDER BY "createdAt" ASC, id ASC
  LOOP
    h := encode(digest(prev || '|' || r.action || '|' || r.entity || '|' ||
                       r.eid || '|' || r.uid || '|' || r.ip || '|' || r.md, 'sha256'), 'hex');
    UPDATE audit_logs SET prev_hash = NULLIF(prev, ''), entry_hash = h WHERE id = r.id;
    prev := h;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION audit_log_chain_trg() RETURNS trigger AS $$
DECLARE prev TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(727272); -- serialize the chain
  SELECT entry_hash INTO prev FROM audit_logs ORDER BY "createdAt" DESC, id DESC LIMIT 1;
  NEW.prev_hash := prev;
  NEW.entry_hash := encode(digest(
    COALESCE(prev, '') || '|' || NEW.action || '|' || NEW.entity || '|' ||
    COALESCE(NEW."entityId", '') || '|' || COALESCE(NEW."userId", '') || '|' ||
    COALESCE(NEW."ipAddress", '') || '|' || COALESCE(NEW.metadata::text, ''), 'sha256'), 'hex');
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_chain ON audit_logs;
CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_log_chain_trg();

CREATE OR REPLACE FUNCTION audit_log_immutable_trg() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % are forbidden', TG_OP;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_immutable ON audit_logs;
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_log_immutable_trg();

CREATE OR REPLACE FUNCTION audit_verify_chain(p_limit INT DEFAULT 100000)
RETURNS TABLE(verified BOOLEAN, checked INT, total INT, broken_id TEXT) AS $$
DECLARE r RECORD; prev TEXT := ''; h TEXT; n INT := 0;
BEGIN
  FOR r IN
    SELECT id, action, entity, COALESCE("entityId", '') eid,
           COALESCE("userId", '') uid, COALESCE("ipAddress", '') ip,
           COALESCE(prev_hash, '') ph, COALESCE(entry_hash, '') eh,
           COALESCE(metadata::text, '') md
    FROM audit_logs ORDER BY "createdAt" ASC, id ASC LIMIT p_limit
  LOOP
    n := n + 1;
    h := encode(digest(prev || '|' || r.action || '|' || r.entity || '|' ||
                       r.eid || '|' || r.uid || '|' || r.ip || '|' || r.md, 'sha256'), 'hex');
    IF r.eh <> h OR r.ph <> prev THEN
      SELECT count(*)::int INTO total FROM audit_logs;
      verified := false; checked := n; broken_id := r.id;
      RETURN NEXT; RETURN;
    END IF;
    prev := r.eh;
  END LOOP;
  SELECT count(*)::int INTO total FROM audit_logs;
  verified := true; checked := n; broken_id := NULL;
  RETURN NEXT;
END $$ LANGUAGE plpgsql;
