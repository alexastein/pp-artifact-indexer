-- Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
-- Prompt Summary: "PA3: membership by token sub (project_members.user_id) and an append-only audit_log table"
-- AI Contribution: 100% AI generated / 0% human refactored
-- Human Modifications: none yet
-- Verification: tests/authz.test.ts, tests/hardening.test.ts, tests/migrations.test.ts
-- Confidence: Medium

-- Step 1: access is decided by user_id (the token "sub"), never by the free-text e-mail (T-S4).
-- Rows without a user_id (old data, or descriptive entries such as an advisor) never grant access.
ALTER TABLE project_members
  ADD COLUMN user_id TEXT CHECK (user_id IS NULL OR (length(user_id) BETWEEN 1 AND 128));
-- e-mail, name and role stay descriptive; the creator row has no e-mail when we only know the sub.
ALTER TABLE project_members ALTER COLUMN email DROP NOT NULL;
CREATE UNIQUE INDEX uq_project_members_user ON project_members (project_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_project_members_user ON project_members (user_id);

-- Step 2: audit log of create / update / delete and of authorization failures. It stores ids only.
CREATE TABLE audit_log (
  id           BIGSERIAL PRIMARY KEY,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_id   TEXT NOT NULL,
  sub          TEXT NOT NULL,
  action       TEXT NOT NULL,
  object_type  TEXT NOT NULL,
  object_id    TEXT NOT NULL,
  outcome      TEXT NOT NULL CHECK (outcome IN ('success', 'denied', 'failure'))
);
CREATE INDEX idx_audit_log_object ON audit_log (object_id);
CREATE INDEX idx_audit_log_sub ON audit_log (sub, created_at);

-- Step 3: append-only. UPDATE, DELETE and TRUNCATE are refused by triggers (no foreign keys point here,
-- so deleting a project never touches the log).
CREATE FUNCTION audit_log_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_log_no_update
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
CREATE TRIGGER trg_audit_log_no_truncate
  BEFORE TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();
