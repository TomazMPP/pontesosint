-- Filters, level of detail and default layout of each canvas.
ALTER TABLE canvas ADD COLUMN description TEXT;
ALTER TABLE canvas ADD COLUMN settings TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings));

-- Stacking order and who placed the node.
ALTER TABLE canvas_node ADD COLUMN z INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canvas_node ADD COLUMN added_by TEXT NOT NULL DEFAULT 'user';

-- A drawn link between nodes. It asserts nothing: it stays out of search,
-- review and reports.
CREATE TABLE canvas_annotation (
  id         TEXT PRIMARY KEY,
  canvas_id  TEXT NOT NULL REFERENCES canvas(id) ON DELETE CASCADE,
  from_node  TEXT NOT NULL REFERENCES canvas_node(id) ON DELETE CASCADE,
  to_node    TEXT NOT NULL REFERENCES canvas_node(id) ON DELETE CASCADE,
  label      TEXT,
  style      TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(style)),
  created_by TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (from_node <> to_node)
);
CREATE INDEX canvas_annotation_canvas ON canvas_annotation(canvas_id);

-- Optimistic concurrency: a structural change writes version = expected + 1.
-- When another writer got there first the whole batch rolls back.
CREATE TRIGGER canvas_version_guard BEFORE UPDATE OF version ON canvas
WHEN new.version <> old.version + 1
BEGIN SELECT RAISE(ABORT, 'canvas version conflict'); END;
