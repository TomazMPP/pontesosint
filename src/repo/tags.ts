/**
 * Tags: free labels the person puts on entities, evidence, notes and
 * investigations. They carry no epistemic weight, so only people use them.
 */
import type { SqlDriver } from "@/lib/db/driver";
import { assertHuman, auditStmt, commit, deleteStmt, insertStmt, mustGet, newId, one, type Ctx } from "./core";

export const TAG_TABLES = ["tag", "tagging"];

export type TaggableType = "entity" | "evidence" | "note" | "investigation";

export interface Tag {
  id: string;
  name: string;
  color: string | null;
}

export interface TagUse extends Tag {
  uses: number;
}

const COLUMNS = "t.id, t.name, t.color";

export async function listTags(db: SqlDriver): Promise<TagUse[]> {
  return db.select<TagUse>(
    `SELECT ${COLUMNS}, (SELECT count(*) FROM tagging g WHERE g.tag_id = t.id) AS uses
     FROM tag t ORDER BY t.name COLLATE NOCASE`,
  );
}

export async function tagsOf(db: SqlDriver, itemType: TaggableType, itemId: string): Promise<Tag[]> {
  return db.select<Tag>(
    `SELECT ${COLUMNS} FROM tagging g JOIN tag t ON t.id = g.tag_id
     WHERE g.item_type = ? AND g.item_id = ? ORDER BY t.name COLLATE NOCASE`,
    [itemType, itemId],
  );
}

/** Tags of many items at once, for table columns. */
export async function tagsByItem(db: SqlDriver, itemType: TaggableType, ids: string[]): Promise<Map<string, Tag[]>> {
  const out = new Map<string, Tag[]>();
  if (ids.length === 0) return out;
  const rows = await db.select<Tag & { item_id: string }>(
    `SELECT g.item_id, ${COLUMNS} FROM tagging g JOIN tag t ON t.id = g.tag_id
     WHERE g.item_type = ? AND g.item_id IN (${ids.map(() => "?").join(", ")})
     ORDER BY t.name COLLATE NOCASE`,
    [itemType, ...ids],
  );
  for (const { item_id, ...tag } of rows) {
    const list = out.get(item_id);
    if (list) list.push(tag);
    else out.set(item_id, [tag]);
  }
  return out;
}

/** Tags items by name, creating the tag on first use. Items already tagged stay as they are. */
export async function addTag(ctx: Ctx, itemType: TaggableType, itemIds: string[], name: string): Promise<Tag> {
  assertHuman(ctx, "Só uma pessoa etiqueta registros");
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new Error("Informe o nome da etiqueta");
  const found = await one<Tag>(ctx.db, "SELECT id, name, color FROM tag WHERE name = ? COLLATE NOCASE", [clean]);
  const tag: Tag = found ?? { id: newId(), name: clean, color: null };
  const ids = [...new Set(itemIds)];
  const taken = await tagsByItem(ctx.db, itemType, ids);
  const fresh = ids.filter((id) => !taken.get(id)?.some((t) => t.id === tag.id));
  if (fresh.length === 0 && found) return tag;
  await commit(
    ctx,
    [
      ...(found ? [] : [insertStmt("tag", { ...tag }), auditStmt(ctx, "create", "tag", tag.id, null, tag)]),
      ...fresh.flatMap((id) => [
        insertStmt("tagging", { tag_id: tag.id, item_type: itemType, item_id: id }),
        auditStmt(ctx, "link", "tagging", `${tag.id}:${id}`, null, { tag: tag.name, item_type: itemType }),
      ]),
    ],
    TAG_TABLES,
  );
  return tag;
}

export async function removeTag(ctx: Ctx, itemType: TaggableType, itemId: string, tagId: string): Promise<void> {
  assertHuman(ctx, "Só uma pessoa remove etiquetas");
  const tag = await mustGet<Tag>(ctx.db, "tag", tagId);
  const current = await tagsOf(ctx.db, itemType, itemId);
  if (!current.some((t) => t.id === tagId)) return;
  await commit(
    ctx,
    [
      deleteStmt("tagging", { tag_id: tagId, item_type: itemType, item_id: itemId }),
      auditStmt(ctx, "unlink", "tagging", `${tagId}:${itemId}`, { tag: tag.name, item_type: itemType }, null),
    ],
    TAG_TABLES,
  );
}
