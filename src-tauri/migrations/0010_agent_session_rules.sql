-- Two rules of agent sessions, held by the schema and not just by the
-- webview: a run starts tainted when its session already read untrusted
-- content, and the canvas and report a person pointed a session at are
-- columns of the session, fixed when it starts.

-- ------------------------------------------------------------ session target

-- No ON DELETE action: canvases and reports are deleted by setting
-- deleted_at, and a hard delete of an investigation takes its sessions along
-- in the same statement. An action that set NULL would be an UPDATE, which
-- the trigger below refuses.
ALTER TABLE agent_session ADD COLUMN canvas_id TEXT REFERENCES canvas(id);
ALTER TABLE agent_session ADD COLUMN report_id TEXT REFERENCES report(id);

-- Until now the target lived in `setting`, key 'agent.session.<id>', JSON
-- {"canvasId", "reportId"}. Only an id of an existing canvas or report of the
-- session's investigation moves; any other value is dropped with its row.
UPDATE agent_session
SET canvas_id = (SELECT c.id FROM setting AS t
                 JOIN canvas AS c ON c.id = json_extract(t.value, '$.canvasId')
                 WHERE t.key = 'agent.session.' || agent_session.id
                   AND c.investigation_id = agent_session.investigation_id),
    report_id = (SELECT r.id FROM setting AS t
                 JOIN report AS r ON r.id = json_extract(t.value, '$.reportId')
                 WHERE t.key = 'agent.session.' || agent_session.id
                   AND r.investigation_id = agent_session.investigation_id)
WHERE EXISTS (SELECT 1 FROM setting AS t WHERE t.key = 'agent.session.' || agent_session.id);

-- The columns are new, so every session with one set was just moved.
INSERT INTO audit_log (ts, actor, action, tbl, row_id, before, after, reason)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'update', 'agent_session', id,
       json_object('canvas_id', NULL, 'report_id', NULL),
       json_object('canvas_id', canvas_id, 'report_id', report_id),
       'Migração 0010: o alvo da sessão passou para a própria sessão'
FROM agent_session
WHERE canvas_id IS NOT NULL OR report_id IS NOT NULL;

-- Every such row goes, also those of a session that no longer exists.
INSERT INTO audit_log (ts, actor, action, tbl, row_id, before, after, reason)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'delete', 'setting', key, value, NULL,
       'Migração 0010: o alvo da sessão passou para a própria sessão'
FROM setting
WHERE substr(key, 1, 14) = 'agent.session.';

DELETE FROM setting WHERE substr(key, 1, 14) = 'agent.session.';

-- The tools act on this canvas and this report and the model never names
-- one, so the target stays what the person picked.
CREATE TRIGGER agent_session_target_immutable BEFORE UPDATE OF canvas_id, report_id ON agent_session
WHEN new.canvas_id IS NOT old.canvas_id OR new.report_id IS NOT old.report_id
BEGIN SELECT RAISE(ABORT, 'a session target is immutable'); END;

-- ------------------------------------------------------------ taint

-- A run sends the history of its session to the model again, so once a run
-- of the session read untrusted content, every later run starts tainted.
-- createRun sets it; this holds it for any other writer. Any value but 1 is
-- refused, for the reason agent_run_taint_stays gives.
CREATE TRIGGER agent_run_taint_inherited BEFORE INSERT ON agent_run
WHEN new.tainted IS NOT 1
  AND EXISTS (SELECT 1 FROM agent_run WHERE session_id = new.session_id AND tainted IS NOT 0)
BEGIN SELECT RAISE(ABORT, 'run taint is inherited'); END;
