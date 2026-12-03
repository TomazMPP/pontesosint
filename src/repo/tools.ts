/**
 * Runs of the collection tools. A run keeps what was asked; each result keeps
 * what a site answered. What a run writes enters as `pending` with the actor
 * `tool:<run id>`, at most as a claim: the same username on two sites never
 * means the same person, and only people decide that.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import type { Outcome, WmnInfo, WmnObservation, WmnSummary } from "@/lib/ipc";
import { nowIso } from "@/lib/utils";
import type { AccountData, Entity } from "@/domain/model";
import { dedupeKeys } from "@/domain/normalize";
import { resolvePlatformId } from "@/domain/platform-id";
import { usernameProblem, wmnAccount } from "@/domain/wmn";
import {
  assertHuman,
  auditStmt,
  commit,
  insertStmt,
  mustGet,
  newId,
  one,
  parseJson,
  updateStmt,
  type Ctx,
  type ReviewState,
} from "./core";
import { createEntity, membershipStmts, mustGetEntity, restoreEntity, reviewEntity } from "./entities";
import { cite, createEvidence, evidenceMembershipStmts, linkEvidenceEntity } from "./evidence";
import { addAttribute, reviewAttribute } from "./statements";

export const TOOL_TABLES = ["tool_run", "tool_result"];

const SHA256 = /^[0-9a-f]{64}$/;

export type RunStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type Triage = "new" | "accepted" | "dismissed";

/**
 * Same fields, with the same names, as `ScanInput` in Rust: it reads this
 * column while the run is `running`, and refuses fields it does not know.
 */
export interface WmnInput {
  username: string;
  /** `null` means every category. */
  categories: string[] | null;
  nsfw: boolean;
  /**
   * SHA-256 of the `wmn-overrides.json` that `wmnInfo` gave when the run was
   * opened. Rust refuses the run when its own differs. Absent in runs that
   * did not say it; older runs got it only when they closed.
   */
  overridesSha?: string;
}

export interface ToolRun {
  id: string;
  tool: string;
  tool_version: string | null;
  dataset_sha: string | null;
  input: WmnInput;
  investigation_id: string | null;
  status: RunStatus;
  initiated_by: string;
  stats: Partial<Record<Outcome, number>>;
  error: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

export interface ToolResult {
  id: string;
  run_id: string;
  site: string;
  category: string | null;
  url: string | null;
  outcome: Outcome;
  http_status: number | null;
  detail: string | null;
  body_sha256: string | null;
  evidence_id: string | null;
  triage: Triage;
  entity_id: string | null;
  created_at: string;
}

type RunRow = Omit<ToolRun, "input" | "stats"> & { input: string; stats: string };

function parseRun(row: RunRow): ToolRun {
  return {
    ...row,
    input: parseJson<WmnInput>(row.input, { username: "", categories: null, nsfw: false }),
    stats: parseJson<ToolRun["stats"]>(row.stats, {}),
  };
}

/** Outcomes whose body is kept, and that a person can turn into an account. */
export const KEPT_OUTCOMES: readonly Outcome[] = ["found", "conflicting", "partial"];

// ------------------------------------------------------------------ reads

export async function getRun(db: SqlDriver, id: string): Promise<ToolRun | null> {
  const row = await one<RunRow>(db, "SELECT * FROM tool_run WHERE id = ?", [id]);
  return row ? parseRun(row) : null;
}

export interface RunFilter {
  investigationId?: string;
  limit?: number;
}

/**
 * The overrides SHA each WhatsMyName run recorded, `null` where it did not,
 * in no set order. Reports summarize the overrides from these.
 */
export async function wmnOverrides(db: SqlDriver, runIds: Iterable<string>): Promise<(string | null)[]> {
  const ids = [...new Set(runIds)];
  if (ids.length === 0) return [];
  const rows = await db.select<{ sha: string | null }>(
    `SELECT json_extract(input, '$.overridesSha') AS sha FROM tool_run
     WHERE tool = 'wmn' AND id IN (${ids.map(() => "?").join(", ")})`,
    ids,
  );
  return rows.map((r) => (typeof r.sha === "string" && SHA256.test(r.sha) ? r.sha : null));
}

/** Newest first. */
export async function listRuns(db: SqlDriver, f: RunFilter = {}): Promise<ToolRun[]> {
  const where = f.investigationId ? "WHERE investigation_id = ?" : "";
  const params: SqlParam[] = f.investigationId ? [f.investigationId] : [];
  const rows = await db.select<RunRow>(`SELECT * FROM tool_run ${where} ORDER BY created_at DESC, id DESC LIMIT ?`, [
    ...params,
    f.limit ?? 100,
  ]);
  return rows.map(parseRun);
}

/** A result with the account it points to, if there is one. */
export interface ToolResultView extends ToolResult {
  entity_label: string | null;
  entity_review_state: ReviewState | null;
  entity_deleted_at: string | null;
}

export async function listResults(db: SqlDriver, runId: string): Promise<ToolResultView[]> {
  return db.select<ToolResultView>(
    `SELECT r.*, e.label AS entity_label, e.review_state AS entity_review_state, e.deleted_at AS entity_deleted_at
     FROM tool_result r LEFT JOIN entity e ON e.id = r.entity_id
     WHERE r.run_id = ? ORDER BY r.site COLLATE NOCASE, r.id`,
    [runId],
  );
}

// ------------------------------------------------------------------ runs

export interface NewWmnRun {
  username: string;
  categories?: string[] | null;
  nsfw?: boolean;
  investigationId?: string | null;
  info: Pick<WmnInfo, "version" | "datasetSha"> & Partial<Pick<WmnInfo, "overridesSha">>;
}

/** Opens a run. Rust only scans what a `running` row describes. */
export async function startWmnRun(ctx: Ctx, input: NewWmnRun): Promise<ToolRun> {
  const username = input.username.trim();
  const problem = usernameProblem(username);
  if (problem) throw new Error(problem);
  const sha = input.info.overridesSha;
  const now = nowIso();
  const row: ToolRun = {
    id: newId(),
    tool: "wmn",
    tool_version: input.info.version,
    dataset_sha: input.info.datasetSha,
    input: {
      username,
      categories: input.categories ?? null,
      nsfw: input.nsfw ?? false,
      ...(sha && SHA256.test(sha) ? { overridesSha: sha } : {}),
    },
    investigation_id: input.investigationId ?? null,
    status: "running",
    initiated_by: ctx.actor,
    stats: {},
    error: null,
    started_at: now,
    finished_at: null,
    created_at: now,
  };
  await commit(
    ctx,
    [
      insertStmt("tool_run", row as unknown as Record<string, SqlParam>),
      auditStmt(ctx, "create", "tool_run", row.id, null, row),
    ],
    ["tool_run"],
  );
  return row;
}

/**
 * Closes the run. `overridesSha` joins its input only when the run was opened
 * without one: the one written at the start is what Rust checked.
 */
function closeStmts(ctx: Ctx, run: ToolRun, values: Record<string, SqlParam>, overridesSha?: string): Statement[] {
  const late = !run.input.overridesSha && overridesSha && SHA256.test(overridesSha);
  const input = late ? { input: JSON.stringify({ ...run.input, overridesSha }) } : {};
  const after = { finished_at: nowIso(), ...values, ...input };
  return [
    updateStmt("tool_run", { id: run.id }, after),
    auditStmt(ctx, "update", "tool_run", run.id, { status: "running" }, after),
  ];
}

/**
 * Closes a run that did not get to the end. Its requests are not undone.
 * `overridesSha` is the one `wmnInfo` gave when the run started.
 */
export async function failRun(ctx: Ctx, runId: string, error: string, overridesSha?: string): Promise<void> {
  const run = await getRun(ctx.db, runId);
  if (run?.status !== "running") return;
  await commit(ctx, closeStmts(ctx, run, { status: "failed", error }, overridesSha), ["tool_run"]);
}

const INTERRUPTED = "Interrompida: o app foi fechado ou recarregado durante a busca.";

/**
 * True for a run that an agent run still in progress drives. The agent opens
 * its scans as `agent:<run id>`; while that run is `running` the scan is its
 * own, and only the agent or its recovery closes it.
 */
const DRIVEN_BY_AGENT = `EXISTS (SELECT 1 FROM agent_run a WHERE a.status = 'running' AND t.initiated_by = 'agent:' || a.id)`;

/**
 * Runs left open by a closed or reloaded window. `exceptId` is the one in
 * progress. A scan of an agent run that is still running is left alone.
 */
export async function failOrphanRuns(ctx: Ctx, exceptId?: string): Promise<void> {
  const rows = await ctx.db.select<{ id: string }>(
    `SELECT t.id FROM tool_run t WHERE t.status = 'running' AND NOT ${DRIVEN_BY_AGENT}`,
  );
  for (const { id } of rows) {
    if (id !== exceptId) await failRun(ctx, id, INTERRUPTED);
  }
}

/** Whether an agent run in progress is scanning now. Rust has one scan slot. */
export async function agentScanning(db: SqlDriver): Promise<boolean> {
  const row = await one(db, `SELECT 1 FROM tool_run t WHERE t.status = 'running' AND ${DRIVEN_BY_AGENT} LIMIT 1`);
  return row !== null;
}

/**
 * Scans of agent runs that no longer run: the agent's recovery failed them,
 * or they ended without closing their scan. Returns how many were closed.
 */
export async function failAgentOrphanRuns(ctx: Ctx): Promise<number> {
  const rows = await ctx.db.select<{ id: string }>(
    `SELECT t.id FROM tool_run t
     WHERE t.status = 'running' AND t.initiated_by LIKE 'agent:%' AND NOT ${DRIVEN_BY_AGENT}`,
  );
  for (const { id } of rows) await failRun(ctx, id, INTERRUPTED);
  return rows.length;
}

/** Props a run states about an account it found. */
const CLAIMED_PROPS = ["account_status", "platform_id"] as const;

interface Claim {
  prop: (typeof CLAIMED_PROPS)[number];
  value: string;
  /** Scheme of an id: the same value in another scheme is another claim. */
  scheme?: string;
}

const EXISTS: Claim = { prop: "account_status", value: "active" };

/**
 * States a claim about the account, citing what was collected. Finding it
 * again adds a citation to the claim already there.
 */
async function claim(
  ctx: Ctx,
  run: ToolRun,
  result: ToolResult,
  entityId: string,
  evidenceId: string,
  c: Claim,
): Promise<void> {
  const scheme = c.scheme ?? null;
  const known = await one<{ id: string }>(
    ctx.db,
    `SELECT id FROM attribute WHERE entity_id = ? AND prop = ? AND value = ?
       AND (? IS NULL OR json_extract(qualifiers, '$.scheme') = ?)
       AND retracted_at IS NULL AND review_state <> 'rejected' ORDER BY created_at LIMIT 1`,
    [entityId, c.prop, c.value, scheme, scheme],
  );
  if (known) {
    const cited = await one(
      ctx.db,
      "SELECT 1 FROM citation WHERE target_type = 'attribute' AND target_id = ? AND evidence_id = ?",
      [known.id, evidenceId],
    );
    if (!cited) await cite(ctx, { evidenceId, targetType: "attribute", targetId: known.id });
    return;
  }
  await addAttribute(ctx, {
    entityId,
    prop: c.prop,
    value: c.value,
    investigationId: run.investigation_id,
    qualifiers: {
      ...(c.scheme ? { scheme: c.scheme } : {}),
      tool: run.tool,
      site: result.site,
      tool_result: result.id,
      dataset_sha: run.dataset_sha,
    },
    evidenceIds: [evidenceId],
  });
}

interface FoundId {
  data: Pick<AccountData, "platform_id" | "id_scheme">;
  claim: Claim;
}

/**
 * The id a found profile's answer gave, as an account keeps it, or `null`
 * when it cannot be compared. The data names the scheme only when the id
 * alone would not tell it.
 */
function foundId(platform: string | undefined, o: WmnObservation): FoundId | null {
  if (o.outcome !== "found" || !o.platformId) return null;
  const ref = resolvePlatformId(platform, o.platformId, o.idScheme ?? undefined);
  if (!ref) return null;
  const implied = resolvePlatformId(platform, ref.id)?.scheme === ref.scheme;
  return {
    data: implied ? { platform_id: ref.id } : { platform_id: ref.id, id_scheme: ref.scheme },
    claim: { prop: "platform_id", value: ref.id, scheme: ref.scheme },
  };
}

/**
 * Writes what a scan found: the manifest and the kept bodies as evidence, one
 * result per site, and a pending account for each profile found. An id the
 * site's answer gave keys a new account and is claimed on any account, never
 * written into one that exists. `overridesSha` is the one `wmnInfo` gave when
 * the run started.
 */
export async function recordWmnRun(
  db: SqlDriver,
  runId: string,
  observations: WmnObservation[],
  summary: WmnSummary,
  overridesSha?: string,
): Promise<void> {
  const run = await getRun(db, runId);
  if (run?.status !== "running") throw new Error("Esta execução não existe ou já terminou.");
  const ctx: Ctx = { db, actor: `tool:${run.id}` };
  const { username } = run.input;
  const asked = observations.filter((o) => o.outcome !== "skipped").length;
  const common = { tool: run.tool, toolVersion: run.tool_version };

  const manifest = await createEvidence(ctx, {
    ...common,
    kind: "tool_output",
    title: `Busca pelo nome de usuário "${username}" em ${asked} ${asked === 1 ? "site" : "sites"}`,
    sha256: summary.manifestSha256,
    size: summary.manifestSize,
    mime: "application/json",
    filename: `wmn-${run.id}.json`,
    collectedAt: summary.finishedAt,
    investigationId: run.investigation_id ?? undefined,
  });

  const rows: ToolResult[] = [];
  // Answers with an id first, so the account they make is keyed by it
  // whichever answer arrived first.
  const withIdFirst = [...observations].sort((a, b) => Number(!!b.platformId) - Number(!!a.platformId));
  // The account an answer with an id went to, by its handle key. An answer
  // without one about the same name joins it, not an older record that still
  // holds the handle under another id.
  const withId = new Map<string, Entity>();
  for (const o of withIdFirst) {
    const row: ToolResult = {
      id: newId(),
      run_id: run.id,
      site: o.site,
      category: o.category,
      url: o.url,
      outcome: o.outcome,
      http_status: o.httpStatus,
      detail: o.detail,
      body_sha256: o.bodySha256,
      evidence_id: null,
      triage: "new",
      entity_id: null,
      created_at: nowIso(),
    };
    rows.push(row);
    if (!KEPT_OUTCOMES.includes(o.outcome)) continue;

    let evidenceId = manifest.id;
    if (o.bodyStored && o.bodySha256) {
      const body = await createEvidence(ctx, {
        ...common,
        kind: o.isApi ? "api_response" : "webpage",
        title: `${o.site}: ${username}`,
        url: o.requestUrl ?? o.url,
        sha256: o.bodySha256,
        size: o.bodySize,
        mime: o.bodyMime,
        derivedFrom: manifest.id,
        collectedAt: o.collectedAt ?? undefined,
      });
      evidenceId = body.id;
    }
    row.evidence_id = evidenceId;

    const account = o.outcome === "found" ? wmnAccount(o.site, o.category, o.url, username) : null;
    if (!account) continue;
    const id = foundId(account.platform, o);
    const [handleKey] = dedupeKeys("account", "", { ...account });
    const joined = !id && handleKey ? withId.get(handleKey) : undefined;
    const entity = joined ?? (await createEntity(ctx, { type: "account", data: { ...account, ...id?.data } })).entity;
    if (id && handleKey && !withId.has(handleKey)) withId.set(handleKey, entity);
    row.entity_id = entity.id;
    // An account somebody deleted stays deleted until somebody accepts the result.
    if (entity.deleted_at) continue;
    await linkEvidenceEntity(ctx, evidenceId, entity.id);
    await claim(ctx, run, row, entity.id, evidenceId, EXISTS);
    if (id) await claim(ctx, run, row, entity.id, evidenceId, id.claim);
  }

  await commit(
    ctx,
    [
      ...rows.map((r) => insertStmt("tool_result", r as unknown as Record<string, SqlParam>)),
      ...closeStmts(
        ctx,
        run,
        {
          status: summary.stopped ? "cancelled" : "completed",
          error: summary.stopped === "run_timeout" ? "Tempo máximo da execução atingido." : null,
          stats: JSON.stringify(summary.stats),
          started_at: summary.startedAt,
          finished_at: summary.finishedAt,
        },
        overridesSha,
      ),
    ],
    TOOL_TABLES,
  );
}

// ------------------------------------------------------------------ triage

async function setTriage(ctx: Ctx, result: ToolResult, triage: Triage, entityId: string | null): Promise<void> {
  const before = { triage: result.triage, entity_id: result.entity_id };
  const after = { triage, entity_id: entityId };
  await commit(
    ctx,
    [
      updateStmt("tool_result", { id: result.id }, after),
      auditStmt(ctx, "review", "tool_result", result.id, before, after),
    ],
    ["tool_result"],
  );
}

/**
 * Claims of one prop the run wrote about the account, in the given review
 * states. Every answer about the account says it exists; an id belongs to
 * the answer that read it, `resultId`.
 */
async function runClaims(
  ctx: Ctx,
  runId: string,
  entityId: string,
  prop: Claim["prop"],
  states: ReviewState[],
  resultId: string | null = null,
): Promise<string[]> {
  const rows = await ctx.db.select<{ id: string }>(
    `SELECT id FROM attribute WHERE entity_id = ? AND prop = ? AND origin = 'tool' AND origin_ref = ?
       AND (? IS NULL OR json_extract(qualifiers, '$.tool_result') = ?)
       AND retracted_at IS NULL AND review_state IN (${states.map(() => "?").join(", ")})`,
    [entityId, prop, runId, resultId, resultId, ...states],
  );
  return rows.map((r) => r.id);
}

async function joinInvestigation(ctx: Ctx, investigationId: string, evidenceId: string, entityId: string | null) {
  const stmts: Statement[] = [];
  const linked = await one(
    ctx.db,
    "SELECT 1 FROM investigation_evidence WHERE investigation_id = ? AND evidence_id = ?",
    [investigationId, evidenceId],
  );
  if (!linked) stmts.push(...evidenceMembershipStmts(ctx, investigationId, evidenceId));
  if (entityId) {
    const member = await one(
      ctx.db,
      "SELECT 1 FROM investigation_entity WHERE investigation_id = ? AND entity_id = ?",
      [investigationId, entityId],
    );
    if (!member) stmts.push(...membershipStmts(ctx, investigationId, entityId, "related"));
  }
  if (stmts.length) await commit(ctx, stmts, ["investigation_evidence", "investigation_entity"]);
}

/**
 * A person agrees that the result shows an account, which then joins the
 * investigation of the run. Says nothing about whose account it is.
 */
async function acceptResult(ctx: Ctx, result: ToolResult): Promise<void> {
  const evidenceId = result.evidence_id;
  if (!evidenceId) throw new Error("Este resultado não tem evidência para aceitar.");
  const run = await getRun(ctx.db, result.run_id);
  if (!run) throw new Error("Esta execução não existe mais.");

  let entityId = result.entity_id;
  if (!entityId) {
    const account = wmnAccount(result.site, result.category ?? "", result.url ?? "", run.input.username);
    if (account) entityId = (await createEntity(ctx, { type: "account", data: { ...account } })).entity.id;
  }
  if (entityId) {
    await restoreEntity(ctx, entityId);
    await reviewEntity(ctx, entityId, "accepted");
    for (const id of await runClaims(ctx, run.id, entityId, "account_status", ["pending", "rejected"])) {
      await reviewAttribute(ctx, id, "accepted");
    }
    // Only this answer's id, and only while pending: an id somebody rejected stays rejected.
    for (const id of await runClaims(ctx, run.id, entityId, "platform_id", ["pending"], result.id)) {
      await reviewAttribute(ctx, id, "accepted");
    }
    await linkEvidenceEntity(ctx, evidenceId, entityId);
    await claim(ctx, run, result, entityId, evidenceId, EXISTS);
  }
  if (run.investigation_id) await joinInvestigation(ctx, run.investigation_id, evidenceId, entityId);
  await setTriage(ctx, result, "accepted", entityId);
}

/**
 * Rejects only what this run proposed: the id this answer read, and the
 * account only while no other result of the run backs it.
 */
async function dismissResult(ctx: Ctx, result: ToolResult): Promise<void> {
  if (result.triage === "accepted") {
    throw new Error("Este resultado já foi aceito. Para mudar, edite a conta ou a afirmação.");
  }
  const entityId = result.entity_id;
  if (entityId) {
    for (const id of await runClaims(ctx, result.run_id, entityId, "platform_id", ["pending"], result.id)) {
      await reviewAttribute(ctx, id, "rejected");
    }
  }
  const backed = await one(
    ctx.db,
    "SELECT 1 FROM tool_result WHERE run_id = ? AND entity_id = ? AND id <> ? AND triage <> 'dismissed'",
    [result.run_id, entityId, result.id],
  );
  if (entityId && !backed) {
    for (const id of await runClaims(ctx, result.run_id, entityId, "account_status", ["pending"])) {
      await reviewAttribute(ctx, id, "rejected");
    }
    const entity = await mustGetEntity(ctx.db, entityId);
    const proposed = entity.origin === "tool" && entity.origin_ref === result.run_id;
    if (proposed && entity.review_state === "pending") await reviewEntity(ctx, entityId, "rejected");
  }
  await setTriage(ctx, result, "dismissed", entityId);
}

/** One decision over several results, one at a time: a failure keeps what was already decided. */
export async function triageResults(ctx: Ctx, ids: string[], triage: "accepted" | "dismissed"): Promise<void> {
  assertHuman(ctx, "A triagem é uma decisão humana");
  for (const id of new Set(ids)) {
    const result = await mustGet<ToolResult>(ctx.db, "tool_result", id);
    if (result.triage === triage) continue;
    await (triage === "accepted" ? acceptResult(ctx, result) : dismissResult(ctx, result));
  }
}
