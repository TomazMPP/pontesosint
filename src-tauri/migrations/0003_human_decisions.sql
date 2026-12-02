-- Decisions only a person makes, held by the schema and not just by the
-- repositories: who two accounts belong to, and whether an approval was given.

CREATE TRIGGER match_judgement_human_ins BEFORE INSERT ON match_judgement
WHEN new.judgement IN ('positive','negative') AND new.decided_by IS NOT 'user'
BEGIN SELECT RAISE(ABORT, 'only a person decides a match'); END;
CREATE TRIGGER match_judgement_human_upd BEFORE UPDATE ON match_judgement
WHEN new.judgement IN ('positive','negative') AND new.decided_by IS NOT 'user'
BEGIN SELECT RAISE(ABORT, 'only a person decides a match'); END;

ALTER TABLE approval ADD COLUMN decided_by TEXT;
ALTER TABLE approval ADD COLUMN decision_note TEXT;
-- The person may approve a corrected version of the request.
ALTER TABLE approval ADD COLUMN edited_payload TEXT
  CHECK (edited_payload IS NULL OR json_valid(edited_payload));

CREATE TRIGGER approval_starts_pending BEFORE INSERT ON approval
WHEN new.status <> 'pending'
BEGIN SELECT RAISE(ABORT, 'an approval starts pending'); END;
CREATE TRIGGER approval_human BEFORE UPDATE ON approval
WHEN new.status IN ('approved','rejected') AND new.decided_by IS NOT 'user'
BEGIN SELECT RAISE(ABORT, 'only a person decides an approval'); END;
-- What was asked never changes, and neither does what was decided.
CREATE TRIGGER approval_request_immutable BEFORE UPDATE ON approval
WHEN new.kind IS NOT old.kind OR new.title IS NOT old.title OR new.payload IS NOT old.payload
  OR new.run_id IS NOT old.run_id OR new.tool_call_id IS NOT old.tool_call_id
  OR new.created_at IS NOT old.created_at
BEGIN SELECT RAISE(ABORT, 'an approval request is immutable'); END;
CREATE TRIGGER approval_decided_once BEFORE UPDATE ON approval
WHEN old.status <> 'pending'
BEGIN SELECT RAISE(ABORT, 'an approval is decided once'); END;
