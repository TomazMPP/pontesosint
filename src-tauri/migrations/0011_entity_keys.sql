-- Every key that names a record, not just the main one.
--
-- An account is known by its handle until its id turns up. The key of a
-- record with an id is the id's, so the handle stopped naming it: adding the
-- same handle again made a second record of the same account. entity.dedupe_key
-- stays the main key, unique as before; this table holds it and the others,
-- one owner per key. The app writes the rows with the record they belong to.
CREATE TABLE entity_key (
  key       TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entity(id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX entity_key_entity ON entity_key(entity_id);

-- Deleted records keep their keys, as dedupe_key does: adding one again
-- finds it, to be restored.
INSERT INTO entity_key (key, entity_id)
SELECT dedupe_key, id FROM entity WHERE dedupe_key IS NOT NULL;

-- The handle of an account keyed by its id, written as normalize.ts writes
-- it: 'account:' platform ':' handle, trimmed, lower case, without the
-- leading @, twitter as x. Only printable ASCII is taken, where SQL trims
-- and lowers as the app does; any other handle gets its key the next time
-- its record is saved. A key already taken stays with its owner, and when
-- two records share a handle the older one takes it.
INSERT OR IGNORE INTO entity_key (key, entity_id)
SELECT 'account:' ||
       CASE lower(trim(json_extract(data, '$.platform')))
         WHEN 'twitter' THEN 'x'
         ELSE lower(trim(json_extract(data, '$.platform')))
       END || ':' || lower(ltrim(trim(json_extract(data, '$.handle')), '@')),
       id
FROM entity
WHERE type = 'account'
  AND dedupe_key IS NOT NULL
  AND json_type(data, '$.platform') = 'text'
  AND json_type(data, '$.handle') = 'text'
  AND json_extract(data, '$.platform') NOT GLOB '*[^ -~]*'
  AND json_extract(data, '$.handle') NOT GLOB '*[^ -~]*'
  AND trim(json_extract(data, '$.platform')) <> ''
  AND ltrim(trim(json_extract(data, '$.handle')), '@') <> ''
ORDER BY created_at, id;
