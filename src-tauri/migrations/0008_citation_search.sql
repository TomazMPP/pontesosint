-- The search document of an evidence also carries the quotes of its citations.

CREATE VIEW evidence_search AS
SELECT e.id, e.title,
  trim(coalesce(e.url, '') || ' ' || coalesce(e.description, '') || ' ' || coalesce(e.content_text, '') || ' ' ||
    coalesce((SELECT group_concat(c.quote, ' ') FROM citation c WHERE c.evidence_id = e.id), '')) AS body,
  coalesce(e.sha256, '') AS keys
FROM evidence e WHERE e.deleted_at IS NULL;

DROP TRIGGER evidence_search_ai;
DROP TRIGGER evidence_search_au;
CREATE TRIGGER evidence_search_ai AFTER INSERT ON evidence BEGIN
  INSERT INTO search_doc(kind, ref_id, title, body, keys)
  SELECT 'evidence', id, title, body, keys FROM evidence_search WHERE id = new.id;
END;
CREATE TRIGGER evidence_search_au AFTER UPDATE ON evidence BEGIN
  DELETE FROM search_doc WHERE ref_id = old.id;
  INSERT INTO search_doc(kind, ref_id, title, body, keys)
  SELECT 'evidence', id, title, body, keys FROM evidence_search WHERE id = new.id;
END;

-- A deleted evidence has no document, so its citations change nothing.
CREATE TRIGGER citation_search_ai AFTER INSERT ON citation WHEN new.quote IS NOT NULL BEGIN
  UPDATE search_doc SET body = (SELECT body FROM evidence_search WHERE id = new.evidence_id)
  WHERE ref_id = new.evidence_id;
END;
CREATE TRIGGER citation_search_au AFTER UPDATE OF quote, evidence_id ON citation BEGIN
  UPDATE search_doc SET body = (SELECT v.body FROM evidence_search v WHERE v.id = search_doc.ref_id)
  WHERE ref_id IN (old.evidence_id, new.evidence_id);
END;
CREATE TRIGGER citation_search_ad AFTER DELETE ON citation WHEN old.quote IS NOT NULL BEGIN
  UPDATE search_doc SET body = (SELECT body FROM evidence_search WHERE id = old.evidence_id)
  WHERE ref_id = old.evidence_id;
END;

UPDATE search_doc SET body = (SELECT v.body FROM evidence_search v WHERE v.id = search_doc.ref_id)
WHERE ref_id IN (
  SELECT c.evidence_id FROM citation c JOIN evidence e ON e.id = c.evidence_id
  WHERE c.quote IS NOT NULL AND e.deleted_at IS NULL
);
