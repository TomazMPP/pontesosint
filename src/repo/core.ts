/**
 * Repository core: actors, write context, statement builders and the audit
 * trail. Every write goes through `commit()`, which runs the statements and
 * their audit rows in one transaction and then announces the changed tables.
 */
import { monotonicFactory } from "ulid";
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { emitTablesChanged } from "@/lib/db/events";
import { nowIso } from "@/lib/utils";

/** Who is acting. `agent:<runId>` and `tool:<runId>` keep the provenance chain. */
export type Actor = "user" | "system" | `agent:${string}` | `tool:${string}`;
export type Origin = "user" | "agent" | "tool" | "import";
export type ReviewState = "pending" | "accepted" | "rejected";

export interface Ctx {
  db: SqlDriver;
  actor: Actor;
  /** Free-text reason stored in the audit log (required for retractions). */
  reason?: string;
}

export const newId = monotonicFactory();

export function originOf(actor: Actor): Origin {
  if (actor === "user") return "user";
  if (actor === "system") return "import";
  return actor.startsWith("agent:") ? "agent" : "tool";
}

export function isMachine(actor: string): boolean {
  return actor.startsWith("agent:") || actor.startsWith("tool:");
}

/** Rows proposed by the agent or a tool wait for human review. */
export function defaultReviewState(actor: Actor): ReviewState {
  return isMachine(actor) ? "pending" : "accepted";
}

export function originRef(actor: Actor): string | null {
  const i = actor.indexOf(":");
  return i === -1 ? null : actor.slice(i + 1);
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`invalid identifier: ${name}`);
  return name;
}

export type Values = Record<string, SqlParam>;

export function insertStmt(table: string, values: Values): Statement {
  const cols = Object.keys(values).filter((k) => values[k] !== undefined);
  return {
    sql: `INSERT INTO ${ident(table)} (${cols.map(ident).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`,
    params: cols.map((c) => values[c]),
  };
}

export function updateStmt(table: string, where: Values, values: Values): Statement {
  const cols = Object.keys(values).filter((k) => values[k] !== undefined);
  if (cols.length === 0) throw new Error("update with no columns");
  const keys = Object.keys(where);
  return {
    sql: `UPDATE ${ident(table)} SET ${cols.map((c) => `${ident(c)} = ?`).join(", ")} WHERE ${keys
      .map((k) => `${ident(k)} = ?`)
      .join(" AND ")}`,
    params: [...cols.map((c) => values[c]), ...keys.map((k) => where[k])],
  };
}

export function deleteStmt(table: string, where: Values): Statement {
  const keys = Object.keys(where);
  return {
    sql: `DELETE FROM ${ident(table)} WHERE ${keys.map((k) => `${ident(k)} = ?`).join(" AND ")}`,
    params: keys.map((k) => where[k]),
  };
}

export type AuditAction =
  | "create"
  | "update"
  | "retract"
  | "restore"
  | "delete"
  | "review"
  | "link"
  | "unlink"
  | "merge"
  | "unmerge"
  | "promote"
  | "export";

function auditValues(
  ctx: Ctx,
  action: AuditAction,
  table: string,
  rowId: string,
  before: unknown,
  after: unknown,
): Values {
  return {
    ts: nowIso(),
    actor: ctx.actor,
    action,
    tbl: table,
    row_id: rowId,
    before: before == null ? null : JSON.stringify(before),
    after: after == null ? null : JSON.stringify(after),
    reason: ctx.reason ?? null,
  };
}

export function auditStmt(
  ctx: Ctx,
  action: AuditAction,
  table: string,
  rowId: string,
  before: unknown,
  after: unknown,
): Statement {
  return insertStmt("audit_log", auditValues(ctx, action, table, rowId, before, after));
}

/** The audit row of a conditional write: only while the row matches `where`. */
export function auditIfStmt(
  ctx: Ctx,
  action: AuditAction,
  table: string,
  where: Values & { id: string },
  before: unknown,
  after: unknown,
): Statement {
  const values = auditValues(ctx, action, table, where.id, before, after);
  const cols = Object.keys(values);
  const keys = Object.keys(where);
  return {
    sql: `INSERT INTO audit_log (${cols.map(ident).join(", ")}) SELECT ${cols.map(() => "?").join(", ")}
          FROM ${ident(table)} WHERE ${keys.map((k) => `${ident(k)} = ?`).join(" AND ")}`,
    params: [...Object.values(values), ...keys.map((k) => where[k])],
  };
}

/**
 * Schema guards speak English; people read these instead. The raw text is
 * found inside the driver's message, which each driver words differently
 * around it. A third item "conflict" makes it a ConflictError: somebody else
 * got there first, and trying again may work.
 */
const GUARD_MESSAGES: [string, string, "conflict"?][] = [
  ["machine cannot assert facts", "Só uma pessoa pode registrar um fato"],
  ["machine cannot promote to fact", "Só uma pessoa pode promover algo a fato"],
  ["evidence hash is immutable", "O hash de uma evidência não pode ser alterado"],
  ["collection time is immutable", "A data de coleta de uma evidência não pode ser alterada"],
  ["audit log is append-only", "O histórico de alterações não pode ser editado"],
  ["only a person decides a match", "Só uma pessoa decide se duas identidades são a mesma"],
  ["an approval starts pending", "Um pedido de aprovação começa pendente"],
  ["only a person decides an approval", "Só uma pessoa decide um pedido de aprovação"],
  ["an approval request is immutable", "Um pedido de aprovação não pode ser alterado"],
  ["an approval is decided once", "Este pedido já foi decidido"],
  ["canvas version conflict", "O canvas mudou em outro lugar; recarregue e tente de novo", "conflict"],
  ["report versions are immutable", "Uma versão salva do relatório não pode ser alterada"],
  ["final report is frozen", "Este relatório é final; reabra como rascunho para editar"],
  ["only a person can finalize or reopen a report", "Só uma pessoa pode finalizar ou reabrir um relatório"],
  ["egress log is append-only", "O registro de saída não pode ser editado"],
  ["run taint is permanent", "Uma execução que leu conteúdo de fora continua marcada."],
  ["run taint is inherited", "Esta sessão já leu conteúdo de fora; uma execução nova nela começa marcada."],
  ["a session target is immutable", "O canvas e o relatório de uma sessão não mudam depois que ela começa."],
  // The index agent_run_one_open: one open run per session.
  ["UNIQUE constraint failed: agent_run.session_id", "Já existe uma execução em andamento nesta sessão.", "conflict"],
];

/** Replaces a trigger's message with one the person can act on. */
export function humanizeDbError(e: unknown): unknown {
  const text = e instanceof Error ? e.message : String(e);
  const hit = GUARD_MESSAGES.find(([raw]) => text.includes(raw));
  if (!hit) return e;
  return hit[2] === "conflict" ? new ConflictError(hit[1]) : new PermissionError(hit[1]);
}

/** Runs statements atomically and notifies listeners of the touched tables. */
export async function commit(ctx: Ctx, statements: Statement[], tables: string[]) {
  let res: Awaited<ReturnType<SqlDriver["batch"]>>;
  try {
    res = await ctx.db.batch(statements);
  } catch (e) {
    throw humanizeDbError(e);
  }
  emitTablesChanged([...tables, "audit_log"]);
  return res;
}

export async function one<T>(db: SqlDriver, sql: string, params: SqlParam[] = []): Promise<T | null> {
  const rows = await db.select<T>(sql, params);
  return rows[0] ?? null;
}

export async function mustGet<T>(db: SqlDriver, table: string, id: string): Promise<T> {
  const row = await one<T>(db, `SELECT * FROM ${ident(table)} WHERE id = ?`, [id]);
  if (!row) throw new NotFoundError(table, id);
  return row;
}

export class NotFoundError extends Error {
  constructor(table: string, id: string) {
    super(`${table} ${id} não encontrado`);
  }
}

export class PermissionError extends Error {}

/** Somebody else changed the row first. */
export class ConflictError extends Error {}

/** Refuses the agent and tools; they ask for these actions through approval. */
export function assertHuman(ctx: Ctx, message: string) {
  if (isMachine(ctx.actor)) throw new PermissionError(message);
}

/**
 * A machine may only edit a row it created itself and that nobody reviewed
 * yet. Evidence has no review state, so there only the authorship counts.
 */
export function assertEditable(ctx: Ctx, row: { origin?: unknown; origin_ref?: unknown; review_state?: unknown }) {
  if (!isMachine(ctx.actor)) return;
  const own = row.origin === originOf(ctx.actor) && row.origin_ref === originRef(ctx.actor);
  const open = row.review_state === undefined || row.review_state === "pending";
  if (!own || !open) throw new PermissionError("Editar um item que não é proposta própria exige aprovação humana");
}

/** Parses a JSON text column, tolerating NULL and invalid content. */
export function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== "string" || text === "") return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * The part of an entity's data its on-screen name needs (`entityName`): the
 * platform of an account. Readers that list entities by label alone select
 * `platformSql(alias)` next to it, so two accounts with one handle read apart.
 */
export type NameData = { platform?: string };

/** The platform of entity alias `e`, as a column. */
export const platformSql = (e: string) => `json_extract(${e}.data, '$.platform')`;

export const nameData = (platform: unknown): NameData => (typeof platform === "string" && platform ? { platform } : {});

/** Shallow diff used to keep audit rows small. */
export function changed(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const k of Object.keys(after)) {
    if (after[k] === undefined) continue;
    const prev = before[k];
    const next = after[k];
    const same = typeof next === "object" && next !== null ? JSON.stringify(next) === prev : prev === next;
    if (!same) {
      b[k] = prev;
      a[k] = next;
    }
  }
  return { before: b, after: a, any: Object.keys(a).length > 0 };
}
