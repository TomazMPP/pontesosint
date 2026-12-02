-- The username checker tells a partial match apart from a conflicting one.
-- SQLite cannot change a CHECK in place, so the table is rebuilt.
CREATE TABLE tool_result_new (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES tool_run(id) ON DELETE CASCADE,
  site        TEXT NOT NULL,
  category    TEXT,
  url         TEXT,
  outcome     TEXT NOT NULL CHECK (outcome IN (
                'found','not_found','conflicting','partial','blocked','rate_limited','error','skipped')),
  http_status INTEGER,
  detail      TEXT,
  body_sha256 TEXT,
  evidence_id TEXT REFERENCES evidence(id) ON DELETE SET NULL,
  triage      TEXT NOT NULL DEFAULT 'new' CHECK (triage IN ('new','accepted','dismissed')),
  entity_id   TEXT REFERENCES entity(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL
);
INSERT INTO tool_result_new
  (id, run_id, site, category, url, outcome, http_status, detail, body_sha256, evidence_id, triage, entity_id, created_at)
SELECT id, run_id, site, category, url, outcome, http_status, detail, body_sha256, evidence_id, triage, entity_id, created_at
FROM tool_result;
DROP TABLE tool_result;
ALTER TABLE tool_result_new RENAME TO tool_result;
CREATE INDEX tool_result_run ON tool_result(run_id, outcome);
CREATE INDEX tool_result_entity ON tool_result(entity_id);
CREATE INDEX tool_result_evidence ON tool_result(evidence_id);
