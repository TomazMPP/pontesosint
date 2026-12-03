/**
 * Reports: one draft that follows the database, and frozen versions that a
 * person finalized (docs/relatorios.md).
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { canonicalJson, sha256Hex } from "@/domain/report/canonical";
import type { Evidence } from "@/domain/model";
import {
  parseReportDoc,
  walk,
  type CitationNode,
  type GraphImageNode,
  type ReportDoc,
  type SectionKey,
  type SuggestionNode,
} from "@/domain/report/doc";
import { appendBlock, saysNothing } from "@/domain/report/insert";
import { formatMoment, plain, type ReportIR } from "@/domain/report/ir";
import {
  assertHuman,
  auditStmt,
  commit,
  ConflictError,
  deleteStmt,
  insertStmt,
  isMachine,
  mustGet,
  newId,
  one,
  originRef,
  PermissionError,
  type Ctx,
  type Values,
} from "./core";
import { byIds, collectRefs, marks } from "./report-data";
import { buildInitialDoc } from "./report-initial";
import { resolveReport } from "./report-resolve";
import { blockers, ReportBlockedError, validateReport } from "./report-validate";

export const REPORT_TABLES = ["report", "report_version", "report_citation", "report_export"];

/** Version number of the draft. */
export const DRAFT = 0;

export type ReportStatus = "draft" | "final";
export type ReportFormat = "md" | "html" | "pdf";

interface ReportRow {
  id: string;
  investigation_id: string;
  title: string;
  status: ReportStatus;
  /** JSON. */
  doc: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string | null;
}

export interface Report extends Omit<ReportRow, "doc"> {
  doc: ReportDoc;
}

export interface ReportSummary extends Omit<ReportRow, "doc"> {
  investigation_title: string;
  /** Last finalized version; 0 when there is none. */
  last_version: number;
}

export interface ReportVersion {
  id: string;
  report_id: string;
  version: number;
  sha256: string;
  note: string | null;
  created_at: string;
}

/** What `report_version.doc` holds: the document and every value it showed. */
export interface ReportSnapshot {
  schemaVersion: 1;
  doc: ReportDoc;
  resolved: ReportIR;
}

export interface ReportExport {
  id: string;
  report_id: string;
  version: number;
  format: ReportFormat;
  sha256: string;
  created_at: string;
}

// ------------------------------------------------------------------ reading

export interface ReportFilter {
  investigationId?: string;
  includeDeleted?: boolean;
}

export async function listReports(db: SqlDriver, f: ReportFilter = {}): Promise<ReportSummary[]> {
  const where = f.includeDeleted ? [] : ["r.deleted_at IS NULL"];
  if (f.investigationId) where.push("r.investigation_id = ?");
  return db.select<ReportSummary>(
    `SELECT r.id, r.investigation_id, r.title, r.status, r.created_at, r.updated_at, r.updated_by, r.deleted_at,
            i.title AS investigation_title,
            coalesce((SELECT max(v.version) FROM report_version v WHERE v.report_id = r.id), 0) AS last_version
     FROM report r JOIN investigation i ON i.id = r.investigation_id
     ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY r.updated_at DESC, r.id DESC`,
    f.investigationId ? [f.investigationId] : [],
  );
}

export async function getReport(db: SqlDriver, id: string): Promise<Report | null> {
  const row = await one<ReportRow>(db, "SELECT * FROM report WHERE id = ?", [id]);
  return row && { ...row, doc: parseReportDoc(JSON.parse(row.doc)) };
}

export async function listVersions(db: SqlDriver, reportId: string): Promise<ReportVersion[]> {
  return db.select<ReportVersion>(
    `SELECT id, report_id, version, sha256, note, created_at FROM report_version
     WHERE report_id = ? ORDER BY version DESC`,
    [reportId],
  );
}

/** A frozen version, after checking that it is what was frozen. */
export async function getVersion(
  db: SqlDriver,
  reportId: string,
  version: number,
): Promise<ReportVersion & { snapshot: ReportSnapshot }> {
  const row = await one<ReportVersion & { doc: string }>(
    db,
    "SELECT * FROM report_version WHERE report_id = ? AND version = ?",
    [reportId, version],
  );
  if (!row) throw new Error(`A versão ${version} deste relatório não existe`);
  const { doc, ...rest } = row;
  const snapshot = JSON.parse(doc) as ReportSnapshot;
  if ((await sha256Hex(canonicalJson(snapshot))) !== rest.sha256) {
    throw new Error(`A versão ${version} não confere com o hash gravado na finalização`);
  }
  return { ...rest, snapshot };
}

export interface ReportUse {
  report_id: string;
  title: string;
  /** 0 is the draft. */
  version: number;
}

/** The reports an evidence appears in. */
export async function reportsCiting(db: SqlDriver, evidenceId: string): Promise<ReportUse[]> {
  return db.select<ReportUse>(
    `SELECT c.report_id, r.title, c.version FROM report_citation c JOIN report r ON r.id = c.report_id
     WHERE c.evidence_id = ? AND r.deleted_at IS NULL ORDER BY r.title, c.report_id, c.version`,
    [evidenceId],
  );
}

// ------------------------------------------------------------------ writing

function citationStmts(reportId: string, version: number, evidenceIds: Iterable<string>): Statement[] {
  return [...new Set(evidenceIds)].map((evidence_id) =>
    insertStmt("report_citation", { report_id: reportId, version, evidence_id }),
  );
}

/** Rewrites the evidence the draft cites, as the exporter would number it. */
async function draftCitations(db: SqlDriver, reportId: string, doc: ReportDoc): Promise<Statement[]> {
  const ir = await resolveReport(db, doc, { reportId, version: DRAFT, date: nowIso() });
  const ids = ir.sources.map((s) => s.evidenceId);
  return [deleteStmt("report_citation", { report_id: reportId, version: DRAFT }), ...citationStmts(reportId, DRAFT, ids)];
}

/** Citations inserted before their evidence had a hash take it once it exists. */
async function fillHashes(db: SqlDriver, doc: ReportDoc): Promise<void> {
  const open: CitationNode[] = [];
  walk(doc.content.content, (node) => {
    if (node.type === "citation" && !node.attrs.evidenceSha256) open.push(node);
  });
  const rows = await byIds<Evidence>(
    db,
    "evidence",
    open.map((node) => node.attrs.evidenceId),
  );
  for (const { attrs } of open) attrs.evidenceSha256 = rows.get(attrs.evidenceId)?.sha256 ?? null;
}

/** `updated_at` identifies what was read, so it always moves forward. */
function nextMoment(previous: string): string {
  const now = nowIso();
  return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
}

/**
 * Changes the row only if it is still the one read at `seen`. Otherwise the
 * CASE gives NULL, the column refuses it and nothing of the batch is written.
 */
function updateReport(ctx: Ctx, id: string, seen: string, values: Values, at = nextMoment(seen)): Statement {
  const cols = Object.keys(values);
  const set = [...cols.map((c) => `${c} = ?`), "updated_by = ?", "updated_at = CASE WHEN updated_at = ? THEN ? END"];
  return {
    sql: `UPDATE report SET ${set.join(", ")} WHERE id = ?`,
    params: [...cols.map((c): SqlParam => values[c]), ctx.actor, seen, at, id],
  };
}

async function commitReport(ctx: Ctx, statements: Statement[]): Promise<void> {
  try {
    await commit(ctx, statements, REPORT_TABLES);
  } catch (e) {
    if (String(e).includes("NOT NULL constraint failed: report.updated_at")) {
      throw new ConflictError("O relatório mudou em outro lugar; recarregue e tente de novo");
    }
    throw e;
  }
}

async function mustGetOpen(db: SqlDriver, id: string): Promise<ReportRow> {
  const row = await mustGet<ReportRow>(db, "report", id);
  if (row.deleted_at) throw new Error("Este relatório foi excluído");
  return row;
}

async function mustGetDraft(db: SqlDriver, id: string): Promise<ReportRow> {
  const row = await mustGetOpen(db, id);
  if (row.status !== "draft") throw new PermissionError("Este relatório é final; reabra como rascunho para editar");
  return row;
}

/** Audit rows carry the hash of the document, not the document. */
async function docSummary(doc: ReportDoc) {
  return { title: doc.meta.title, doc_sha256: await sha256Hex(canonicalJson(doc)) };
}

export interface NewReport {
  investigationId: string;
  title: string;
}

/** Creates the report with the sections filled from the investigation. */
export async function createReport(ctx: Ctx, input: NewReport): Promise<Report> {
  assertHuman(ctx, "Só uma pessoa cria um relatório");
  const doc = parseReportDoc(await buildInitialDoc(ctx.db, input.investigationId, input.title));
  const now = nowIso();
  const row: ReportRow = {
    id: newId(),
    investigation_id: input.investigationId,
    title: doc.meta.title,
    status: "draft",
    doc: canonicalJson(doc),
    created_at: now,
    updated_at: now,
    updated_by: ctx.actor,
    deleted_at: null,
  };
  await commitReport(ctx, [
    insertStmt("report", { ...row }),
    ...(await draftCitations(ctx.db, row.id, doc)),
    auditStmt(ctx, "create", "report", row.id, null, {
      investigation_id: row.investigation_id,
      ...(await docSummary(doc)),
    }),
  ]);
  return { ...row, doc };
}

/**
 * Saves the draft. `seen` is the `updated_at` that was read with the document
 * being replaced. Returns the new one.
 */
export async function saveDraft(ctx: Ctx, id: string, next: ReportDoc, seen: string): Promise<string> {
  const row = await mustGetDraft(ctx.db, id);
  const doc = parseReportDoc(next);
  if (doc.meta.investigationId !== row.investigation_id) throw new Error("O documento é de outra investigação");
  const before = parseReportDoc(JSON.parse(row.doc));
  if (isMachine(ctx.actor)) await assertOnlySuggests(ctx, before, doc);
  await fillHashes(ctx.db, doc);
  const was = await docSummary(before);
  const is = await docSummary(doc);
  if (was.doc_sha256 === is.doc_sha256 && seen === row.updated_at) return seen;
  const at = nextMoment(seen);
  await commitReport(ctx, [
    updateReport(ctx, id, seen, { title: doc.meta.title, doc: canonicalJson(doc) }, at),
    ...(await draftCitations(ctx.db, id, doc)),
    auditStmt(ctx, "update", "report", id, was, is),
  ]);
  return at;
}

/** A picture of a canvas, as `insertGraphImage` takes it. */
export type GraphImage = Omit<GraphImageNode["attrs"], "id">;

/**
 * Puts a picture of a canvas at the end of the graph section of a draft, in
 * place of "Nada a relatar.". The draft is read right before the write; when
 * an open editor saves in between, it is read again once. The editor on
 * screen takes the picture in (see `addedBlocks`).
 */
export async function insertGraphImage(ctx: Ctx, id: string, image: GraphImage): Promise<void> {
  const node: GraphImageNode = { type: "graphImage", attrs: { id: newId(), ...image } };
  for (let attempt = 0; ; attempt++) {
    const row = await mustGetDraft(ctx.db, id);
    const doc = parseReportDoc(JSON.parse(row.doc));
    try {
      await saveDraft(ctx, id, appendBlock(doc, "graph", node), row.updated_at);
      return;
    } catch (e) {
      if (!(e instanceof ConflictError) || attempt > 0) throw e;
    }
  }
}

/** Freezes the draft as a new version. Returns its number. */
export async function finalizeReport(ctx: Ctx, id: string, seen: string, note?: string): Promise<number> {
  assertHuman(ctx, "Só uma pessoa pode finalizar ou reabrir um relatório");
  const row = await mustGetDraft(ctx.db, id);
  const doc = parseReportDoc(JSON.parse(row.doc));
  const blocked = blockers(await validateReport(ctx.db, doc));
  if (blocked.length > 0) throw new ReportBlockedError(blocked);

  const last = await one<{ version: number | null }>(
    ctx.db,
    "SELECT max(version) AS version FROM report_version WHERE report_id = ?",
    [id],
  );
  const version = (last?.version ?? 0) + 1;
  const now = nowIso();
  const resolved = await resolveReport(ctx.db, doc, { reportId: id, version, date: now });
  const snapshot = canonicalJson({ schemaVersion: 1, doc, resolved } satisfies ReportSnapshot);
  const sha256 = await sha256Hex(snapshot);
  await commitReport(ctx, [
    updateReport(ctx, id, seen, { status: "final" }),
    insertStmt("report_version", {
      id: newId(),
      report_id: id,
      version,
      doc: snapshot,
      sha256,
      note: note?.trim() || null,
      created_at: now,
    }),
    ...citationStmts(
      id,
      version,
      resolved.sources.map((s) => s.evidenceId),
    ),
    auditStmt(ctx, "update", "report", id, { status: "draft" }, { status: "final", version, sha256 }),
  ]);
  return version;
}

/** Back to a draft with the document of the last version. The versions stay. */
export async function reopenReport(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Só uma pessoa pode finalizar ou reabrir um relatório");
  const row = await mustGetOpen(ctx.db, id);
  if (row.status === "draft") return;
  const [last] = await listVersions(ctx.db, id);
  if (!last) throw new Error("O relatório não tem nenhuma versão");
  const { snapshot } = await getVersion(ctx.db, id, last.version);
  const doc = parseReportDoc(snapshot.doc);
  await commitReport(ctx, [
    updateReport(ctx, id, row.updated_at, { status: "draft", title: doc.meta.title, doc: canonicalJson(doc) }),
    ...(await draftCitations(ctx.db, id, doc)),
    auditStmt(ctx, "update", "report", id, { status: "final", version: last.version }, { status: "draft" }),
  ]);
}

export async function deleteReport(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Exclusão exige aprovação humana");
  const row = await mustGet<ReportRow>(ctx.db, "report", id);
  if (row.deleted_at) return;
  const now = nowIso();
  await commitReport(ctx, [
    updateReport(ctx, id, row.updated_at, { deleted_at: now }),
    auditStmt(ctx, "delete", "report", id, { deleted_at: null }, { deleted_at: now }),
  ]);
}

export async function restoreReport(ctx: Ctx, id: string): Promise<void> {
  assertHuman(ctx, "Restauração exige aprovação humana");
  const row = await mustGet<ReportRow>(ctx.db, "report", id);
  if (!row.deleted_at) return;
  await commitReport(ctx, [
    updateReport(ctx, id, row.updated_at, { deleted_at: null }),
    auditStmt(ctx, "restore", "report", id, { deleted_at: row.deleted_at }, { deleted_at: null }),
  ]);
}

// ------------------------------------------------------------------ what a machine may write

export interface AddedSuggestion {
  section: SectionKey;
  node: SuggestionNode;
}

/** What is written into a draft from outside its editor: suggestions of the agent and pictures of a canvas. */
export interface AddedBlock {
  section: SectionKey;
  node: SuggestionNode | GraphImageNode;
}

/**
 * The suggestions and canvas pictures `after` adds to `before`, or `null`
 * when anything else changed. A picture may take the place of a section that
 * said nothing ("Nada a relatar."), as `insertGraphImage` writes it.
 */
export function addedBlocks(before: ReportDoc, after: ReportDoc): AddedBlock[] | null {
  const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
  if (!same(before.meta, after.meta)) return null;
  const old = before.content.content;
  if (old.length !== after.content.content.length) return null;
  const added: AddedBlock[] = [];
  for (const [i, section] of after.content.content.entries()) {
    if (!same(old[i].attrs, section.attrs)) return null;
    const was = old[i].content;
    let kept = 0;
    const nodes: AddedBlock["node"][] = [];
    for (const node of section.content) {
      if (kept < was.length && same(was[kept], node)) kept++;
      else if (node.type === "suggestion" || node.type === "graphImage") nodes.push(node);
      else return null;
    }
    const replaced = kept === 0 && saysNothing(was) && nodes.some((n) => n.type === "graphImage");
    if (kept < was.length && !replaced) return null;
    added.push(...nodes.map((node) => ({ section: section.attrs.key, node })));
  }
  return added;
}

/** The suggestions `after` adds to `before`, or `null` when anything else changed. */
export function addedSuggestions(before: ReportDoc, after: ReportDoc): AddedSuggestion[] | null {
  const added = addedBlocks(before, after);
  if (!added) return null;
  const suggestions: AddedSuggestion[] = [];
  for (const { section, node } of added) {
    if (node.type !== "suggestion") return null;
    suggestions.push({ section, node });
  }
  return suggestions;
}

async function assertOnlySuggests(ctx: Ctx, before: ReportDoc, after: ReportDoc): Promise<void> {
  const added = addedSuggestions(before, after)?.map((a) => a.node);
  if (!added) throw new PermissionError("O agente só acrescenta sugestões ao relatório");
  if (added.some((s) => s.attrs.runId !== originRef(ctx.actor))) {
    throw new PermissionError("A sugestão não é deste run");
  }
  walk(added, (node) => {
    if (node.type === "graphImage") throw new PermissionError("Uma sugestão não traz imagem do grafo");
  });
  await assertRefsExist(ctx.db, added, before.meta.investigationId);
}

async function assertRefsExist(db: SqlDriver, added: SuggestionNode[], investigationId: string): Promise<void> {
  const refs = collectRefs(added);
  for (const table of ["attribute", "relation", "note", "entity"] as const) {
    const found = await byIds(db, table, refs[table]);
    for (const id of refs[table]) if (!found.has(id)) throw new Error(`${table} ${id} não existe`);
  }
  const ids = [...refs.evidence];
  if (ids.length === 0) return;
  const rows = await db.select<{ id: string }>(
    `SELECT ev.id FROM evidence ev JOIN investigation_evidence ie ON ie.evidence_id = ev.id
     WHERE ie.investigation_id = ? AND ev.deleted_at IS NULL AND ev.id IN (${marks(ids)})`,
    [investigationId, ...ids],
  );
  const known = new Set(rows.map((r) => r.id));
  for (const id of ids) if (!known.has(id)) throw new Error(`evidence ${id} não existe nesta investigação`);
}

// ------------------------------------------------------------------ exporting

/** What was cited and deleted after the version was frozen. */
async function markDeleted(db: SqlDriver, ir: ReportIR): Promise<ReportIR> {
  const rows = await byIds<{ id: string; deleted_at: string | null }>(
    db,
    "evidence",
    ir.sources.map((s) => s.evidenceId),
  );
  const sources = ir.sources.map((s) => {
    const deletedAt = rows.get(s.evidenceId)?.deleted_at;
    if (!deletedAt) return s;
    const value = [plain(`excluída em ${formatMoment(deletedAt)}, depois da finalização`)];
    return { ...s, fields: [...s.fields, { label: "Situação", value }] };
  });
  return { ...ir, sources };
}

/**
 * What the exporters print. The draft is resolved now and must have no blocked
 * citation; a version comes from its snapshot.
 */
export async function exportIr(db: SqlDriver, id: string, version: number): Promise<ReportIR> {
  if (version !== DRAFT) return markDeleted(db, (await getVersion(db, id, version)).snapshot.resolved);
  const row = await mustGetDraft(db, id);
  const doc = parseReportDoc(JSON.parse(row.doc));
  const blocked = blockers(await validateReport(db, doc));
  if (blocked.length > 0) throw new ReportBlockedError(blocked);
  return resolveReport(db, doc, { reportId: id, version: DRAFT, date: nowIso() });
}

export async function recordExport(
  ctx: Ctx,
  input: { reportId: string; version: number; format: ReportFormat; sha256: string },
): Promise<void> {
  assertHuman(ctx, "Só uma pessoa exporta um relatório");
  const row = {
    id: newId(),
    report_id: input.reportId,
    version: input.version,
    format: input.format,
    sha256: input.sha256,
    created_at: nowIso(),
  };
  await commitReport(ctx, [
    insertStmt("report_export", row),
    auditStmt(ctx, "create", "report_export", row.id, null, row),
  ]);
}

export async function listExports(db: SqlDriver, reportId: string): Promise<ReportExport[]> {
  return db.select<ReportExport>("SELECT * FROM report_export WHERE report_id = ? ORDER BY created_at DESC, id DESC", [
    reportId,
  ]);
}
