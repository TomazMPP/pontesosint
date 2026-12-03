/**
 * Canvases: named views of an investigation's graph. A node points at an
 * entity, a piece of evidence or a note (or is a group or a text), and the
 * edges are the relations between the entities that are on the canvas.
 *
 * Position, size, colour, pin, collapse and viewport are saved here without
 * audit, last writer wins. Everything that changes what is on the canvas goes
 * through `canvas-commands.ts`.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { parseFilters, type CanvasFilters, type ColorToken, type NodeRef } from "@/domain/canvas";
import type { EntityType, EvidenceKind, HypothesisState, NoteKind, Relation } from "@/domain/model";
import {
  assertHuman,
  auditStmt,
  commit,
  insertStmt,
  mustGet,
  nameData,
  newId,
  one,
  parseJson,
  platformSql,
  updateStmt,
  type Ctx,
  type NameData,
  type Origin,
  type ReviewState,
} from "./core";

/** What the canvas queries read; screens pass it to `useDb`. */
export const CANVAS_TABLES = [
  "canvas",
  "canvas_node",
  "canvas_hidden_relation",
  "canvas_annotation",
  "relation",
  "entity",
  "evidence",
  "note",
  "evidence_entity",
  "note_entity",
  "investigation_entity",
];

export interface Canvas {
  id: string;
  investigation_id: string;
  name: string;
  description: string | null;
  viewport_x: number;
  viewport_y: number;
  zoom: number;
  version: number;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export type CanvasNodeKind = NodeRef["kind"] | "group" | "text";

export interface CanvasNode {
  id: string;
  canvas_id: string;
  kind: CanvasNodeKind;
  ref_id: string | null;
  parent_id: string | null;
  /** Groups and texts only; the others take theirs from the knowledge base. */
  label: string | null;
  /** Relative to the group, when the node is in one. */
  x: number;
  y: number;
  w: number | null;
  h: number | null;
  pinned: boolean;
  collapsed: boolean;
  style: { color?: ColorToken };
  z: number;
  added_by: string;
  created_at: string;
  updated_at: string;
}

export interface CanvasAnnotation {
  id: string;
  canvas_id: string;
  from_node: string;
  to_node: string;
  label: string | null;
  style: Record<string, unknown>;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EntityCard {
  type: EntityType;
  label: string;
  /** What its on-screen name needs (`entityName`): the platform of an account. */
  data: NameData;
  origin: Origin;
  review_state: ReviewState;
  deleted_at: string | null;
  /** Part of the canvas's investigation. */
  member: boolean;
  /** Neighbours that are not on this canvas. */
  neighbors: number;
}

export interface EvidenceCard {
  kind: EvidenceKind;
  title: string;
  url: string | null;
  collected_at: string;
  sha256: string | null;
  mime: string | null;
  origin: Origin;
  deleted_at: string | null;
}

export interface NoteCard {
  kind: NoteKind;
  title: string | null;
  /** First characters of the body, as plain text. */
  excerpt: string;
  hypothesis_state: HypothesisState | null;
  origin: Origin;
  review_state: ReviewState;
  deleted_at: string | null;
}

/** A node with what its card shows. A card is null when the row is gone. */
export interface CanvasNodeView extends CanvasNode {
  entity: EntityCard | null;
  evidence: EvidenceCard | null;
  note: NoteCard | null;
}

/** Evidence or note linked to an entity, both on the canvas. */
export interface CanvasLink {
  kind: "evidence" | "note";
  from_node: string;
  to_node: string;
}

export interface CanvasData {
  canvas: Canvas;
  filters: CanvasFilters;
  /** Groups first, so that a parent always comes before its children. */
  nodes: CanvasNodeView[];
  /** Edges: live relations between entities of the canvas, without the hidden ones. */
  relations: Relation[];
  /** The hidden ones with both ends on the canvas. */
  hidden: Relation[];
  hiddenRelationIds: string[];
  links: CanvasLink[];
  annotations: CanvasAnnotation[];
}

// ------------------------------------------------------------------ rows

type Raw<T, J extends keyof T> = Omit<T, J> & Record<J, unknown>;

export function parseCanvas(row: Raw<Canvas, "settings">): Canvas {
  return { ...row, settings: parseJson(row.settings, {}) };
}

export function parseNode(row: Raw<CanvasNode, "style" | "pinned" | "collapsed">): CanvasNode {
  return { ...row, pinned: row.pinned === 1, collapsed: row.collapsed === 1, style: parseJson(row.style, {}) };
}

export function parseAnnotation(row: Raw<CanvasAnnotation, "style">): CanvasAnnotation {
  return { ...row, style: parseJson(row.style, {}) };
}

export async function getCanvas(db: SqlDriver, id: string): Promise<Canvas | null> {
  const row = await one<Raw<Canvas, "settings">>(db, "SELECT * FROM canvas WHERE id = ?", [id]);
  return row && parseCanvas(row);
}

export async function listNodes(db: SqlDriver, canvasId: string): Promise<CanvasNode[]> {
  const rows = await db.select<Raw<CanvasNode, "style" | "pinned" | "collapsed">>(
    "SELECT * FROM canvas_node WHERE canvas_id = ? ORDER BY kind <> 'group', z, created_at, id",
    [canvasId],
  );
  return rows.map(parseNode);
}

export async function listAnnotations(db: SqlDriver, canvasId: string): Promise<CanvasAnnotation[]> {
  const rows = await db.select<Raw<CanvasAnnotation, "style">>(
    "SELECT * FROM canvas_annotation WHERE canvas_id = ? ORDER BY created_at, id",
    [canvasId],
  );
  return rows.map(parseAnnotation);
}

/** The run read content from outside (docs/agente.md): what it wrote needs a closer look. */
export async function runTainted(db: SqlDriver, runId: string): Promise<boolean> {
  const row = await one<{ tainted: number }>(db, "SELECT tainted FROM agent_run WHERE id = ?", [runId]);
  return row?.tainted === 1;
}

export async function hiddenRelationIds(db: SqlDriver, canvasId: string): Promise<string[]> {
  const rows = await db.select<{ relation_id: string }>(
    "SELECT relation_id FROM canvas_hidden_relation WHERE canvas_id = ? ORDER BY relation_id",
    [canvasId],
  );
  return rows.map((r) => r.relation_id);
}

// ------------------------------------------------------------------ canvases

export interface CanvasSummary extends Canvas {
  node_count: number;
}

export async function listCanvases(
  db: SqlDriver,
  investigationId: string,
  f: { includeDeleted?: boolean } = {},
): Promise<CanvasSummary[]> {
  const rows = await db.select<Raw<CanvasSummary, "settings">>(
    `SELECT c.*, (SELECT count(*) FROM canvas_node n WHERE n.canvas_id = c.id) AS node_count
       FROM canvas c
      WHERE c.investigation_id = ? ${f.includeDeleted ? "" : "AND c.deleted_at IS NULL"}
      ORDER BY c.updated_at DESC, c.id DESC`,
    [investigationId],
  );
  return rows.map((r) => ({ ...r, ...parseCanvas(r) }));
}

function newCanvas(investigationId: string, name: string): Canvas {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("O nome do canvas é obrigatório");
  const now = nowIso();
  return {
    id: newId(),
    investigation_id: investigationId,
    name: trimmed,
    description: null,
    viewport_x: 0,
    viewport_y: 0,
    zoom: 1,
    version: 0,
    settings: {},
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
}

const values = (row: object) => row as Record<string, SqlParam>;

export async function createCanvas(ctx: Ctx, investigationId: string, name: string): Promise<Canvas> {
  assertHuman(ctx, "Criar um canvas é uma decisão humana");
  const row = newCanvas(investigationId, name);
  await commit(ctx, [insertStmt("canvas", values(row)), auditStmt(ctx, "create", "canvas", row.id, null, row)], ["canvas"]);
  return row;
}

export async function renameCanvas(ctx: Ctx, id: string, name: string): Promise<void> {
  assertHuman(ctx, "Renomear um canvas é uma decisão humana");
  const current = await mustGet<Canvas>(ctx.db, "canvas", id);
  const next = name.trim();
  if (!next) throw new Error("O nome do canvas é obrigatório");
  if (next === current.name) return;
  await commit(
    ctx,
    [
      updateStmt("canvas", { id }, { name: next, updated_at: nowIso() }),
      auditStmt(ctx, "update", "canvas", id, { name: current.name }, { name: next }),
    ],
    ["canvas"],
  );
}

/** A copy with the same nodes, groups, annotations, hidden relations and settings. */
export async function duplicateCanvas(ctx: Ctx, id: string): Promise<Canvas> {
  assertHuman(ctx, "Duplicar um canvas é uma decisão humana");
  const source = parseCanvas(await mustGet<Raw<Canvas, "settings">>(ctx.db, "canvas", id));
  const [nodes, annotations, hidden] = await Promise.all([
    listNodes(ctx.db, id),
    listAnnotations(ctx.db, id),
    hiddenRelationIds(ctx.db, id),
  ]);
  const { viewport_x, viewport_y, zoom, description, settings } = source;
  const row = {
    ...newCanvas(source.investigation_id, `${source.name} (cópia)`),
    ...{ viewport_x, viewport_y, zoom, description, settings },
  };
  const copyOf = new Map(nodes.map((n) => [n.id, newId()]));
  const stamp = { canvas_id: row.id, created_at: row.created_at, updated_at: row.updated_at };
  await commit(
    ctx,
    [
      insertStmt("canvas", values(row)),
      auditStmt(ctx, "create", "canvas", row.id, null, { ...row, copied_from: id, node_count: nodes.length }),
      ...nodes.map((n) =>
        insertStmt("canvas_node", {
          ...n,
          ...stamp,
          id: copyOf.get(n.id)!,
          parent_id: n.parent_id && copyOf.get(n.parent_id)!,
        }),
      ),
      ...annotations.map((a) =>
        insertStmt("canvas_annotation", {
          ...a,
          ...stamp,
          id: newId(),
          from_node: copyOf.get(a.from_node)!,
          to_node: copyOf.get(a.to_node)!,
        }),
      ),
      ...hidden.map((relation_id) => insertStmt("canvas_hidden_relation", { canvas_id: row.id, relation_id })),
    ],
    ["canvas", "canvas_node", "canvas_annotation", "canvas_hidden_relation"],
  );
  return row;
}

async function setDeleted(ctx: Ctx, id: string, deletedAt: string | null): Promise<void> {
  const current = await mustGet<Canvas>(ctx.db, "canvas", id);
  if (Boolean(current.deleted_at) === Boolean(deletedAt)) return;
  await commit(
    ctx,
    [
      updateStmt("canvas", { id }, { deleted_at: deletedAt, updated_at: nowIso() }),
      auditStmt(
        ctx,
        deletedAt ? "delete" : "restore",
        "canvas",
        id,
        { deleted_at: current.deleted_at },
        { deleted_at: deletedAt },
      ),
    ],
    ["canvas"],
  );
}

/** Soft delete: the canvas leaves the list and can come back. */
export async function deleteCanvas(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Excluir um canvas exige aprovação humana");
  await setDeleted(ctx, id, nowIso());
}

export async function restoreCanvas(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Restaurar um canvas é uma decisão humana");
  await setDeleted(ctx, id, null);
}

// ------------------------------------------------------------------ neighbours

/** Which relations a canvas may show. Retracted ones never appear. */
function relationScope(filters: CanvasFilters, investigationId: string) {
  const where = ["r.retracted_at IS NULL"];
  const params: string[] = [];
  if (!filters.reviewStates.includes("rejected")) where.push("r.review_state <> 'rejected'");
  if (!filters.otherInvestigations) {
    where.push("(r.investigation_id IS NULL OR r.investigation_id = ?)");
    params.push(investigationId);
  }
  return { sql: where.join(" AND "), params };
}

/**
 * Everything one step away from the entities of a canvas, as
 * `near(entity_id, kind, id, label, type, via, platform)`. `type` is the
 * entity type or the kind of evidence or note, `via` the relation type and
 * `platform` that of an account. Deleted items and notes of other
 * investigations stay out.
 */
function nearSql(canvas: Canvas) {
  const scope = relationScope(parseFilters(canvas.settings.filters), canvas.investigation_id);
  const sql = `
    here AS (SELECT ref_id FROM canvas_node WHERE canvas_id = ? AND kind = 'entity'),
    near AS (
      SELECT h.ref_id AS entity_id, 'entity' AS kind, e.id, e.label, e.type, r.type AS via,
             ${platformSql("e")} AS platform
        FROM here h JOIN relation r ON r.source_id = h.ref_id JOIN entity e ON e.id = r.target_id
       WHERE e.deleted_at IS NULL AND ${scope.sql}
      UNION
      SELECT h.ref_id, 'entity', e.id, e.label, e.type, r.type, ${platformSql("e")}
        FROM here h JOIN relation r ON r.target_id = h.ref_id JOIN entity e ON e.id = r.source_id
       WHERE e.deleted_at IS NULL AND ${scope.sql}
      UNION
      SELECT h.ref_id, 'evidence', ev.id, ev.title, ev.kind, NULL, NULL
        FROM here h JOIN evidence_entity ee ON ee.entity_id = h.ref_id JOIN evidence ev ON ev.id = ee.evidence_id
       WHERE ev.deleted_at IS NULL
      UNION
      SELECT h.ref_id, 'note', n.id, coalesce(n.title, ''), n.kind, NULL, NULL
        FROM here h JOIN note_entity ne ON ne.entity_id = h.ref_id JOIN note n ON n.id = ne.note_id
       WHERE n.deleted_at IS NULL AND n.review_state <> 'rejected'
         AND (n.investigation_id IS NULL OR n.investigation_id = ?))`;
  const params = [canvas.id, ...scope.params, ...scope.params, canvas.investigation_id];
  return { sql, params };
}

const OFF_CANVAS = `NOT EXISTS (
  SELECT 1 FROM canvas_node x WHERE x.canvas_id = ? AND x.kind = near.kind AND x.ref_id = near.id)`;

export interface CanvasNeighbor {
  kind: NodeRef["kind"];
  id: string;
  /** Empty for a note without a title. */
  label: string;
  /** Entity type, evidence kind or note kind. */
  type: string;
  /** Relation type; null for evidence and notes. */
  via: string | null;
  /** What the on-screen name of an entity needs (`entityName`). */
  data: NameData;
}

/**
 * What "Expandir" offers for an entity of the canvas and is not on it yet, one
 * row per relation type that leads to it. `relationTypes` keeps only the
 * entities those relations lead to.
 */
export async function canvasNeighbors(
  db: SqlDriver,
  canvasId: string,
  entityId: string,
  f: { relationTypes?: string[] } = {},
): Promise<CanvasNeighbor[]> {
  const canvas = parseCanvas(await mustGet<Raw<Canvas, "settings">>(db, "canvas", canvasId));
  const near = nearSql(canvas);
  const types = f.relationTypes?.length ? f.relationTypes : null;
  const rows = await db.select<Omit<CanvasNeighbor, "data"> & { platform: unknown }>(
    `WITH ${near.sql}
     SELECT kind, id, label, type, via, platform FROM near
      WHERE entity_id = ? AND ${OFF_CANVAS}
        ${types ? `AND via IN (${types.map(() => "?").join(", ")})` : ""}
      ORDER BY CASE kind WHEN 'entity' THEN 0 WHEN 'evidence' THEN 1 ELSE 2 END, via, label, id`,
    [...near.params, entityId, canvasId, ...(types ?? [])],
  );
  return rows.map(({ platform, ...r }) => ({ ...r, data: nameData(platform) }));
}

/**
 * Which of these the agent may put on the canvas: what belongs to the
 * investigation, and what is one step away from something on the canvas.
 */
export async function reachableRefs(db: SqlDriver, canvas: Canvas, refs: NodeRef[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const near = nearSql(canvas);
  const inv = canvas.investigation_id;
  const rows = await db.select<{ key: string }>(
    `WITH ${near.sql},
     wanted AS (SELECT value ->> '$.kind' AS kind, value ->> '$.id' AS id FROM json_each(?)),
     reachable AS (
       SELECT kind, id FROM near
       UNION SELECT 'entity', entity_id FROM investigation_entity WHERE investigation_id = ?
       UNION SELECT 'evidence', evidence_id FROM investigation_evidence WHERE investigation_id = ?
       UNION SELECT 'note', id FROM note WHERE investigation_id = ?
       UNION SELECT 'entity', ee.entity_id FROM canvas_node n JOIN evidence_entity ee ON ee.evidence_id = n.ref_id
              WHERE n.canvas_id = ? AND n.kind = 'evidence'
       UNION SELECT 'entity', ne.entity_id FROM canvas_node n JOIN note_entity ne ON ne.note_id = n.ref_id
              WHERE n.canvas_id = ? AND n.kind = 'note')
     SELECT w.kind || ':' || w.id AS key FROM wanted w JOIN reachable r ON r.kind = w.kind AND r.id = w.id`,
    [...near.params, refs, inv, inv, inv, canvas.id, canvas.id],
  );
  return new Set(rows.map((r) => r.key));
}

/** The refs that exist and are not deleted, as `kind:id`. */
export async function liveRefs(db: SqlDriver, refs: NodeRef[]): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const rows = await db.select<{ key: string }>(
    `WITH wanted AS (SELECT value ->> '$.kind' AS kind, value ->> '$.id' AS id FROM json_each(?))
     SELECT w.kind || ':' || w.id AS key FROM wanted w
      WHERE (w.kind = 'entity'   AND EXISTS (SELECT 1 FROM entity e   WHERE e.id = w.id AND e.deleted_at IS NULL))
         OR (w.kind = 'evidence' AND EXISTS (SELECT 1 FROM evidence e WHERE e.id = w.id AND e.deleted_at IS NULL))
         OR (w.kind = 'note'     AND EXISTS (SELECT 1 FROM note n     WHERE n.id = w.id AND n.deleted_at IS NULL))`,
    [refs],
  );
  return new Set(rows.map((r) => r.key));
}

/** Who is linked to whom among these entities, evidence and notes, for layouts. */
export function linksAmong(db: SqlDriver, canvas: Canvas, refIds: string[]) {
  const scope = relationScope(parseFilters(canvas.settings.filters), canvas.investigation_id);
  return db.select<{ from_id: string; to_id: string; relation_id: string | null }>(
    `WITH here AS (SELECT value AS id FROM json_each(?))
     SELECT r.source_id AS from_id, r.target_id AS to_id, r.id AS relation_id
       FROM here a JOIN relation r ON r.source_id = a.id JOIN here b ON b.id = r.target_id
      WHERE ${scope.sql}
     UNION ALL
     SELECT l.evidence_id, l.entity_id, NULL
       FROM here a JOIN evidence_entity l ON l.evidence_id = a.id JOIN here b ON b.id = l.entity_id
     UNION ALL
     SELECT l.note_id, l.entity_id, NULL
       FROM here a JOIN note_entity l ON l.note_id = a.id JOIN here b ON b.id = l.entity_id`,
    [refIds, ...scope.params],
  );
}

// ------------------------------------------------------------------ load

type NodeRow = Raw<CanvasNode, "style" | "pinned" | "collapsed"> & {
  entity: string | null;
  evidence: string | null;
  note: string | null;
};

async function nodeViews(db: SqlDriver, canvas: Canvas): Promise<CanvasNodeView[]> {
  const near = nearSql(canvas);
  const [rows, counts] = await Promise.all([
    db.select<NodeRow>(
      `SELECT n.*,
         CASE WHEN e.id IS NOT NULL THEN json_object('type', e.type, 'label', e.label,
           'platform', ${platformSql("e")}, 'origin', e.origin,
           'review_state', e.review_state, 'deleted_at', e.deleted_at, 'member', ie.entity_id IS NOT NULL) END AS entity,
         CASE WHEN ev.id IS NOT NULL THEN json_object('kind', ev.kind, 'title', ev.title, 'url', ev.url,
           'collected_at', ev.collected_at, 'sha256', ev.sha256, 'mime', ev.mime, 'origin', ev.origin,
           'deleted_at', ev.deleted_at) END AS evidence,
         CASE WHEN nt.id IS NOT NULL THEN json_object('kind', nt.kind, 'title', nt.title,
           'excerpt', substr(nt.body, 1, 240), 'hypothesis_state', nt.hypothesis_state, 'origin', nt.origin,
           'review_state', nt.review_state, 'deleted_at', nt.deleted_at) END AS note
       FROM canvas_node n
       LEFT JOIN entity e    ON n.kind = 'entity'   AND e.id = n.ref_id
       LEFT JOIN evidence ev ON n.kind = 'evidence' AND ev.id = n.ref_id
       LEFT JOIN note nt     ON n.kind = 'note'     AND nt.id = n.ref_id
       LEFT JOIN investigation_entity ie ON ie.entity_id = e.id AND ie.investigation_id = ?
       WHERE n.canvas_id = ? ORDER BY n.kind <> 'group', n.z, n.created_at, n.id`,
      [canvas.investigation_id, canvas.id],
    ),
    db.select<{ entity_id: string; n: number }>(
      `WITH ${near.sql}
       SELECT entity_id, count(DISTINCT kind || id) AS n FROM near WHERE ${OFF_CANVAS} GROUP BY entity_id`,
      [...near.params, canvas.id],
    ),
  ]);
  const neighbors = new Map(counts.map((c) => [c.entity_id, c.n]));
  return rows.map(({ entity, evidence, note, ...row }) => {
    const card = parseJson<(Omit<EntityCard, "data"> & { platform?: unknown }) | null>(entity, null);
    return {
      ...parseNode(row),
      entity: card && toEntityCard(card, neighbors.get(row.ref_id!) ?? 0),
      evidence: parseJson<EvidenceCard | null>(evidence, null),
      note: parseJson<NoteCard | null>(note, null),
    };
  });
}

/** The platform read by the query moves into `data`, the only place the card type has for it. */
function toEntityCard(
  { platform, ...card }: Omit<EntityCard, "data"> & { platform?: unknown },
  neighbors: number,
): EntityCard {
  return { ...card, data: nameData(platform), member: Boolean(card.member), neighbors };
}

/** The edges of a canvas (docs/canvas.md, section 6.3), hidden ones included. */
async function canvasRelations(db: SqlDriver, canvas: Canvas) {
  const scope = relationScope(parseFilters(canvas.settings.filters), canvas.investigation_id);
  const rows = await db.select<Raw<Relation, "qualifiers">>(
    `SELECT r.* FROM canvas_node a
       JOIN relation r    ON r.source_id = a.ref_id
       JOIN canvas_node b ON b.canvas_id = a.canvas_id AND b.kind = 'entity' AND b.ref_id = r.target_id
      WHERE a.canvas_id = ? AND a.kind = 'entity' AND ${scope.sql}
      ORDER BY r.created_at, r.id`,
    [canvas.id, ...scope.params],
  );
  return rows.map((r): Relation => ({ ...r, qualifiers: parseJson(r.qualifiers, {}) }));
}

function canvasLinks(db: SqlDriver, canvasId: string): Promise<CanvasLink[]> {
  return db.select<CanvasLink>(
    `SELECT a.kind, a.id AS from_node, b.id AS to_node
       FROM canvas_node a
       JOIN evidence_entity l ON a.kind = 'evidence' AND l.evidence_id = a.ref_id
       JOIN canvas_node b     ON b.canvas_id = a.canvas_id AND b.kind = 'entity' AND b.ref_id = l.entity_id
      WHERE a.canvas_id = ?
     UNION ALL
     SELECT a.kind, a.id, b.id
       FROM canvas_node a
       JOIN note_entity l ON a.kind = 'note' AND l.note_id = a.ref_id
       JOIN canvas_node b ON b.canvas_id = a.canvas_id AND b.kind = 'entity' AND b.ref_id = l.entity_id
      WHERE a.canvas_id = ?`,
    [canvasId, canvasId],
  );
}

/** Everything a canvas screen shows. Null when there is no such canvas. */
export async function loadCanvas(db: SqlDriver, id: string): Promise<CanvasData | null> {
  const canvas = await getCanvas(db, id);
  if (!canvas) return null;
  const [nodes, relations, hiddenIds, links, annotations] = await Promise.all([
    nodeViews(db, canvas),
    canvasRelations(db, canvas),
    hiddenRelationIds(db, id),
    canvasLinks(db, id),
    listAnnotations(db, id),
  ]);
  const hidden = new Set(hiddenIds);
  return {
    canvas,
    filters: parseFilters(canvas.settings.filters),
    nodes,
    relations: relations.filter((r) => !hidden.has(r.id)),
    hidden: relations.filter((r) => hidden.has(r.id)),
    hiddenRelationIds: hiddenIds,
    links,
    annotations,
  };
}

// ------------------------------------------------------------------ view state

export interface NodePatch {
  id: string;
  x?: number;
  y?: number;
  w?: number | null;
  h?: number | null;
  pinned?: boolean;
  collapsed?: boolean;
  style?: CanvasNode["style"];
}

export function patchNodeStmt(canvasId: string, { id, ...patch }: NodePatch): Statement {
  return updateStmt("canvas_node", { id, canvas_id: canvasId }, { ...patch, updated_at: nowIso() });
}

/** Debounced by the screen. Neither audited nor versioned. */
export async function saveNodes(ctx: Ctx, canvasId: string, patches: NodePatch[]): Promise<void> {
  assertHuman(ctx, "O agente muda o canvas por comandos");
  if (patches.length === 0) return;
  await commit(ctx, patches.map((p) => patchNodeStmt(canvasId, p)), ["canvas_node"]);
}

export async function saveViewport(ctx: Ctx, canvasId: string, v: { x: number; y: number; zoom: number }) {
  assertHuman(ctx, "O agente muda o canvas por comandos");
  await commit(
    ctx,
    [updateStmt("canvas", { id: canvasId }, { viewport_x: v.x, viewport_y: v.y, zoom: v.zoom })],
    ["canvas"],
  );
}

export async function saveFilters(ctx: Ctx, canvasId: string, filters: CanvasFilters): Promise<void> {
  assertHuman(ctx, "O agente muda o canvas por comandos");
  await commit(
    ctx,
    [
      {
        sql: "UPDATE canvas SET settings = json_set(settings, '$.filters', json(?)) WHERE id = ?",
        params: [{ ...filters }, canvasId],
      },
    ],
    ["canvas"],
  );
}
