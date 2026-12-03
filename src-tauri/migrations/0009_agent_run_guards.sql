-- Two rules of agent runs, held by the schema and not just by the webview:
-- a session has at most one open run, and a run that read untrusted content
-- stays marked.
--
-- createRun and reopenRun already check the first rule, but a base written
-- before them (or by a race) may break it, and a unique index cannot be built
-- over such rows. So the repair comes first: in a session with more than one
-- open run, the newest stays open and every older one ends as a run the app
-- lost ends (failInterruptedRuns): 'failed', 'interrompido'. What it left
-- open is closed the way a stopped run's is, and every change is audited.

-- Older open runs: those with a newer open run in the same session. Ids are
-- ULIDs, so the newest has the greatest id. Each statement below finds them
-- again, so the runs themselves change last.

INSERT INTO audit_log (ts, actor, action, tbl, row_id, before, after, reason)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'update', 'approval', a.id,
       json_object('status', 'pending'),
       json_object('status', 'expired', 'decided_at', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
       'Migração 0009: a sessão seguiu com outra execução'
FROM approval AS a
JOIN agent_run AS r ON r.id = a.run_id
WHERE a.status = 'pending'
  AND r.status IN ('running', 'waiting_approval')
  AND EXISTS (SELECT 1 FROM agent_run AS newer
              WHERE newer.session_id = r.session_id AND newer.id > r.id
                AND newer.status IN ('running', 'waiting_approval'));

UPDATE approval
SET status = 'expired', decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status = 'pending'
  AND run_id IN (SELECT r.id FROM agent_run AS r
                 WHERE r.status IN ('running', 'waiting_approval')
                   AND EXISTS (SELECT 1 FROM agent_run AS newer
                               WHERE newer.session_id = r.session_id AND newer.id > r.id
                                 AND newer.status IN ('running', 'waiting_approval')));

UPDATE agent_tool_call
SET status = CASE status WHEN 'running' THEN 'error' ELSE 'denied' END,
    output = CASE status
      WHEN 'running' THEN json_object('summary', 'Chamada interrompida.', 'text', 'Chamada interrompida.')
      ELSE json_object('summary', 'A execução parou antes desta chamada.',
                       'text', 'A execução parou antes desta chamada.')
    END,
    finished_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE status IN ('running', 'awaiting_approval')
  AND run_id IN (SELECT r.id FROM agent_run AS r
                 WHERE r.status IN ('running', 'waiting_approval')
                   AND EXISTS (SELECT 1 FROM agent_run AS newer
                               WHERE newer.session_id = r.session_id AND newer.id > r.id
                                 AND newer.status IN ('running', 'waiting_approval')));

INSERT INTO audit_log (ts, actor, action, tbl, row_id, before, after, reason)
SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'system', 'update', 'agent_run', r.id,
       json_object('status', r.status),
       json_object('status', 'failed', 'error', coalesce(r.error, 'interrompido'),
                   'finished_at', coalesce(r.finished_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))),
       'Migração 0009: a sessão seguiu com outra execução'
FROM agent_run AS r
WHERE r.status IN ('running', 'waiting_approval')
  AND EXISTS (SELECT 1 FROM agent_run AS newer
              WHERE newer.session_id = r.session_id AND newer.id > r.id
                AND newer.status IN ('running', 'waiting_approval'));

-- The newest open run of a session is never changed, so it stays a witness
-- for every older one, in whatever order the rows are visited.
UPDATE agent_run
SET status = 'failed',
    error = coalesce(error, 'interrompido'),
    finished_at = coalesce(finished_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
WHERE status IN ('running', 'waiting_approval')
  AND EXISTS (SELECT 1 FROM agent_run AS newer
              WHERE newer.session_id = agent_run.session_id AND newer.id > agent_run.id
                AND newer.status IN ('running', 'waiting_approval'));

CREATE UNIQUE INDEX agent_run_one_open ON agent_run(session_id)
WHERE status IN ('running', 'waiting_approval');

-- Taint only rises. A run inherits it from its session and passes it on, so
-- clearing it would let untrusted content reach the model unmarked.
-- The only change allowed is 0 to 1. Readers test the value in different
-- ways (= 1, <> 0, truthiness), so any other value, or a NULL that
-- UPDATE OR REPLACE turns into the default 0, would clear it for some of them.
CREATE TRIGGER agent_run_taint_stays BEFORE UPDATE OF tainted ON agent_run
WHEN new.tainted IS NOT old.tainted AND (old.tainted IS NOT 0 OR new.tainted IS NOT 1)
BEGIN SELECT RAISE(ABORT, 'run taint is permanent'); END;
