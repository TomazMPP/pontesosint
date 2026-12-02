-- One row per request to the model provider.
CREATE TABLE agent_step (
  id                 TEXT PRIMARY KEY,
  run_id             TEXT NOT NULL REFERENCES agent_run(id) ON DELETE CASCADE,
  step               INTEGER NOT NULL,
  provider           TEXT NOT NULL,
  model              TEXT NOT NULL,
  egress_id          TEXT,              -- agent_egress of the request
  stop_reason        TEXT,
  input_tokens       INTEGER NOT NULL DEFAULT 0,
  output_tokens      INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_micro_usd     INTEGER,           -- from the price table in settings
  error              TEXT,
  started_at         TEXT NOT NULL,
  finished_at        TEXT,
  UNIQUE (run_id, step)
);

-- Everything the agent sends out of this computer. Only Rust writes it: the
-- bridge denies INSERT, UPDATE and DELETE. No foreign key, so the log outlives
-- the run it describes.
CREATE TABLE agent_egress (
  id           TEXT PRIMARY KEY,
  run_id       TEXT,
  tool_call_id TEXT,
  kind         TEXT NOT NULL CHECK (kind IN ('llm','search','fetch','username')),
  host         TEXT NOT NULL,
  method       TEXT NOT NULL,
  path         TEXT NOT NULL,
  body_sha256  TEXT NOT NULL CHECK (length(body_sha256) = 64), -- body in the vault
  bytes_out    INTEGER NOT NULL,
  http_status  INTEGER,
  bytes_in     INTEGER,
  sent_at      TEXT NOT NULL
);
CREATE INDEX agent_egress_run ON agent_egress(run_id);

-- The status of the response is filled in once; what was sent never changes.
CREATE TRIGGER agent_egress_append_only BEFORE UPDATE ON agent_egress
WHEN old.http_status IS NOT NULL OR old.bytes_in IS NOT NULL
  OR new.id IS NOT old.id OR new.run_id IS NOT old.run_id OR new.tool_call_id IS NOT old.tool_call_id
  OR new.kind IS NOT old.kind OR new.host IS NOT old.host OR new.method IS NOT old.method
  OR new.path IS NOT old.path OR new.body_sha256 IS NOT old.body_sha256
  OR new.bytes_out IS NOT old.bytes_out OR new.sent_at IS NOT old.sent_at
BEGIN SELECT RAISE(ABORT, 'egress log is append-only'); END;

ALTER TABLE agent_run ADD COLUMN task TEXT;  -- chosen task; decides which tools exist
ALTER TABLE agent_run ADD COLUMN plan TEXT CHECK (plan IS NULL OR json_valid(plan));
ALTER TABLE agent_run ADD COLUMN budget TEXT CHECK (budget IS NULL OR json_valid(budget));
ALTER TABLE agent_run ADD COLUMN network_calls INTEGER NOT NULL DEFAULT 0;
ALTER TABLE agent_run ADD COLUMN cost_micro_usd INTEGER;

ALTER TABLE agent_tool_call ADD COLUMN result_sha256 TEXT;
