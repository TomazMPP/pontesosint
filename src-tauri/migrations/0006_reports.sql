-- A saved version never changes.
CREATE TRIGGER report_version_immutable BEFORE UPDATE ON report_version
BEGIN SELECT RAISE(ABORT, 'report versions are immutable'); END;

-- A final report keeps its content; reopen it as a draft to edit.
CREATE TRIGGER report_final_frozen BEFORE UPDATE OF doc, title ON report
WHEN old.status = 'final' AND new.status = 'final'
  AND (new.doc IS NOT old.doc OR new.title IS NOT old.title)
BEGIN SELECT RAISE(ABORT, 'final report is frozen'); END;

-- A machine neither finalizes nor reopens.
CREATE TRIGGER report_machine_no_status_ins BEFORE INSERT ON report
WHEN new.status = 'final' AND (new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'only a person can finalize or reopen a report'); END;
CREATE TRIGGER report_machine_no_status_upd BEFORE UPDATE OF status ON report
WHEN new.status IS NOT old.status AND (new.updated_by LIKE 'agent%' OR new.updated_by LIKE 'tool%')
BEGIN SELECT RAISE(ABORT, 'only a person can finalize or reopen a report'); END;

-- Evidence cited by each version. version = 0 is the current draft and is
-- rewritten on save; the rows of saved versions stay.
CREATE TABLE report_citation (
  report_id   TEXT NOT NULL REFERENCES report(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  evidence_id TEXT NOT NULL REFERENCES evidence(id) ON DELETE RESTRICT,
  PRIMARY KEY (report_id, version, evidence_id)
);
CREATE INDEX report_citation_evidence ON report_citation(evidence_id);

-- Every exported file.
CREATE TABLE report_export (
  id         TEXT PRIMARY KEY,
  report_id  TEXT NOT NULL REFERENCES report(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,                          -- 0 = draft
  format     TEXT NOT NULL CHECK (format IN ('md','html','pdf')),
  sha256     TEXT NOT NULL CHECK (length(sha256) = 64), -- file in the vault
  created_at TEXT NOT NULL
);
CREATE INDEX report_export_report ON report_export(report_id);
