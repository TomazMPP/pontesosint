/**
 * R0: reads of the local base. Rows no person wrote, evidence text and quotes
 * may carry text from outside, so they come back as untrusted.
 */
import { z } from "zod";
import { entityName, NOTE_KINDS, type CitationTarget, type Relation } from "@/domain/model";
import { anyNotByPerson, type ProvenanceTable } from "@/repo/agent";
import { auditPayload, entityHistory } from "@/repo/audit";
import { countEntitiesByType, entityInvestigations, getEntity, listEntities, mustGetEntity } from "@/repo/entities";
import { citationsFor, citationsOfEvidence, evidenceEntities, getEvidence, type CitationUse } from "@/repo/evidence";
import { listNotes } from "@/repo/notes";
import { pendingCounts } from "@/repo/review";
import { formatQuantity } from "../numbers";
import { HL_END, HL_START, search, type SearchHit } from "@/repo/search";
import { listAttributes, listRelations, pendingReview, relationsAmong, type RelationView } from "@/repo/statements";
import { agentTool, type ToolCtx, type ToolDef, type ToolOutput } from "../types";

const MAX_ROWS = 50;
const MAX_HITS = 20;
/** Characters of evidence text the model gets at once. */
export const MAX_TEXT = 24_000;

const id = z.string().min(1).max(64);

/**
 * Citations whose label is the label of an entity (`citationsOfEvidence`): the
 * one cited, the source of a relation, the first end of a pair. That entity is
 * the owner, so the label goes by the owner's name on screen.
 */
const ENTITY_LABELLED = new Set<CitationTarget>(["entity", "relation", "match"]);
const citedLabel = (c: CitationUse) =>
  ENTITY_LABELLED.has(c.target_type) && c.target_label !== null && c.owner_type !== null
    ? entityName({ type: c.owner_type, label: c.target_label, data: { platform: c.owner_platform } })
    : c.target_label;

function json(value: unknown): string {
  return JSON.stringify(value);
}

/** The rows for the model, and their count for people: "1 nota", "3 notas". */
function list(rows: unknown[], one: string, many: string, untrusted: boolean, total = rows.length): ToolOutput {
  const shown = rows.slice(0, MAX_ROWS);
  const body = json(shown);
  return {
    summary: formatQuantity(total, one, many),
    forModel: total > shown.length ? `${body}\n(mostrando ${shown.length} de ${total})` : body,
    untrusted,
  };
}

const byMachine = (rows: { origin: string }[]) => rows.some((r) => r.origin !== "user");

const HIT_TABLES: ProvenanceTable[] = ["entity", "attribute", "relation", "evidence", "note"];

/** Evidence hits show text of the evidence, whoever registered it. A statement comes with the label of its entity. */
async function hitsUntrusted(ctx: ToolCtx, hits: SearchHit[]): Promise<boolean> {
  if (hits.some((h) => h.kind === "evidence")) return true;
  for (const table of HIT_TABLES) {
    const ids = hits.filter((h) => h.kind === table).map((h) => h.refId);
    if (table === "entity") ids.push(...hits.flatMap((h) => h.parentId ?? []));
    if (await anyNotByPerson(ctx.db, table, ids)) return true;
  }
  return false;
}

const plain = (text: string) => text.replaceAll(HL_START, "").replaceAll(HL_END, "");

/** An entity hit goes by its name on screen; the others by their title. */
const hitTitle = (h: SearchHit) =>
  h.entityType ? entityName({ type: h.entityType, label: h.title, data: { platform: h.platform } }) : h.title;

const kbSearch = agentTool({
  name: "kb_search",
  description:
    "Busca na base local por entidades, atributos, relações, evidências e notas. Use antes de propor algo novo. Devolve ids e trechos. Com a consulta vazia e o escopo investigation, lista as entidades da investigação atual.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({
    query: z.string().trim().max(200).describe("o que buscar; vazia para listar as entidades da investigação"),
    scope: z.enum(["investigation", "all"]).describe("investigation: só a investigação atual; all: a base inteira"),
  }),
  async run({ query, scope }, ctx) {
    const investigationId = scope === "investigation" ? (ctx.investigationId ?? undefined) : undefined;
    if (!query) return investigationEntities(ctx, investigationId);
    const hits = await search(ctx.db, query, { investigationId, limit: MAX_HITS });
    // A hit carries the label, type and, for an account, platform of the entity it belongs to.
    const parentName = (h: SearchHit) =>
      h.parentLabel !== null && h.parentType !== null
        ? entityName({ type: h.parentType, label: h.parentLabel, data: { platform: h.parentPlatform } })
        : h.parentLabel;
    const rows = hits.map((h) => ({
      kind: h.kind,
      id: h.refId,
      type: h.entityType,
      title: hitTitle(h),
      of: parentName(h),
      platform: h.platform,
      snippet: plain(h.snippet),
    }));
    return list(rows, "resultado", "resultados", await hitsUntrusted(ctx, hits));
  },
});

/** The entities of the investigation, the last changed first: what an empty search lists. */
async function investigationEntities(ctx: ToolCtx, investigationId: string | undefined): Promise<ToolOutput> {
  if (!investigationId) {
    throw new Error("A consulta vazia só lista as entidades da investigação atual. Escreva o que buscar.");
  }
  const entities = await listEntities(ctx.db, { investigationId, limit: MAX_ROWS });
  const counts = Object.values(await countEntitiesByType(ctx.db, investigationId));
  const total = counts.reduce((sum, n) => sum + (n ?? 0), 0);
  const rows = entities.map((e) => ({
    kind: "entity",
    id: e.id,
    type: e.type,
    title: entityName(e),
    review_state: e.review_state,
  }));
  const untrusted = await anyNotByPerson(ctx.db, "entity", entities.map((e) => e.id));
  return list(rows, "entidade", "entidades", untrusted, Math.max(total, rows.length));
}

const getEntityTool = agentTool({
  name: "get_entity",
  description: "Lê uma entidade pelo id, com as investigações em que está.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ entityId: id }),
  async run({ entityId }, ctx) {
    const entity = await getEntity(ctx.db, entityId);
    if (!entity) throw new Error("Entidade não encontrada.");
    const investigations = await entityInvestigations(ctx.db, entityId);
    const name = entityName(entity);
    return {
      summary: `Entidade ${name}`,
      forModel: json({
        id: entity.id,
        type: entity.type,
        label: entity.label,
        name,
        summary: entity.summary,
        data: entity.data,
        origin: entity.origin,
        review_state: entity.review_state,
        deleted: entity.deleted_at !== null,
        investigations: investigations.map((i) => ({ id: i.id, title: i.title, role: i.role })),
      }),
      untrusted: entity.origin !== "user",
    };
  },
});

const listAttributesTool = agentTool({
  name: "list_attributes",
  description:
    "Lista os atributos de uma entidade, com status, confiança, estado de revisão e datas. Retratados só aparecem quando pedidos.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ entityId: id, includeRetracted: z.boolean() }),
  async run({ entityId, includeRetracted }, ctx) {
    await mustGetEntity(ctx.db, entityId);
    const rows = await listAttributes(ctx.db, entityId, { includeRetracted });
    const view = rows.map((a) => ({
      id: a.id,
      prop: a.prop,
      value: a.value,
      status: a.status,
      confidence: a.confidence,
      review_state: a.review_state,
      origin: a.origin,
      valid_from: a.valid_from,
      valid_to: a.valid_to,
      retracted_at: a.retracted_at,
    }));
    return list(view, "atributo", "atributos", byMachine(rows));
  },
});

const listRelationsTool = agentTool({
  name: "list_relations",
  description:
    "Com um id, lista as relações da entidade. Com dois ou mais, só as relações entre essas entidades. Relações retratadas não aparecem.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ entityIds: z.array(id).min(1).max(30) }),
  async run({ entityIds }, ctx) {
    const rows: (Relation & Partial<RelationView>)[] =
      entityIds.length === 1 ? await listRelations(ctx.db, entityIds[0]) : await relationsAmong(ctx.db, entityIds);
    const ends = [...new Set(rows.flatMap((r) => [r.source_id, r.target_id]))].slice(0, 200);
    const view = rows.map((r) => ({
      id: r.id,
      type: r.type,
      source_id: r.source_id,
      target_id: r.target_id,
      label: r.label,
      status: r.status,
      confidence: r.confidence,
      review_state: r.review_state,
      origin: r.origin,
      other:
        r.other_label === undefined || r.other_type === undefined
          ? r.other_label
          : entityName({ type: r.other_type, label: r.other_label, data: { platform: r.other_platform } }),
      other_type: r.other_type,
    }));
    return list(view, "relação", "relações", byMachine(rows) || (await anyNotByPerson(ctx.db, "entity", ends)));
  },
});

const getEvidenceTool = agentTool({
  name: "get_evidence",
  description:
    "Lê os metadados de uma evidência, as entidades ligadas e o que a cita. Peça o texto (withText) só quando precisar dele: ele vem de fora e limita a rede no resto da execução.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ evidenceId: id, withText: z.boolean() }),
  async run({ evidenceId, withText }, ctx) {
    const evidence = await getEvidence(ctx.db, evidenceId);
    if (!evidence) throw new Error("Evidência não encontrada.");
    const [entities, citations] = await Promise.all([
      evidenceEntities(ctx.db, evidenceId),
      citationsOfEvidence(ctx.db, evidenceId),
    ]);
    const text = withText ? evidence.content_text : null;
    const byPerson = evidence.origin === "user" && citations.every((c) => c.target_label === null);
    const entityIds = entities.map((e) => e.id);
    return {
      summary: withText ? "Evidência, com texto" : "Evidência, só metadados",
      forModel: json({
        id: evidence.id,
        kind: evidence.kind,
        title: evidence.title,
        url: evidence.final_url ?? evidence.url,
        collected_at: evidence.collected_at,
        published_at: evidence.published_at,
        source: evidence.source_name,
        reliability: evidence.source_reliability,
        sha256: evidence.sha256,
        origin: evidence.origin,
        entities: entities.map((e) => ({ id: e.id, type: e.type, name: entityName(e) })),
        cited_by: citations.map((c) => ({ type: c.target_type, id: c.target_id, stance: c.stance, label: citedLabel(c) })),
        ...(withText && { text: text?.slice(0, MAX_TEXT) ?? null, text_cut: (text?.length ?? 0) > MAX_TEXT }),
      }),
      untrusted: text !== null || !byPerson || (await anyNotByPerson(ctx.db, "entity", entityIds)),
    };
  },
});

const citationsForTool = agentTool({
  name: "citations_for",
  description: "Lista as evidências citadas por atributos, relações, notas ou entidades, com postura e trecho.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({
    targetType: z.enum(["attribute", "relation", "note", "entity"]),
    targetIds: z.array(id).min(1).max(30),
  }),
  async run({ targetType, targetIds }, ctx) {
    const rows = await citationsFor(ctx.db, targetType, targetIds);
    const view = rows.map((c) => ({
      id: c.id,
      target_id: c.target_id,
      evidence_id: c.evidence_id,
      evidence: c.evidence_title,
      stance: c.stance,
      locator: c.locator,
      quote: c.quote,
      collected_at: c.evidence_collected_at,
      reliability: c.source_reliability,
    }));
    const evidenceIds = [...new Set(rows.map((c) => c.evidence_id))];
    const untrusted = rows.some((c) => c.quote) || (await anyNotByPerson(ctx.db, "evidence", evidenceIds));
    return list(view, "citação", "citações", untrusted);
  },
});

const listNotesTool = agentTool({
  name: "list_notes",
  description: "Lista as notas da investigação atual: observações, hipóteses e conclusões, com estado e confiança.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ kind: z.enum(["any", ...NOTE_KINDS]) }),
  async run({ kind }, ctx) {
    if (!ctx.investigationId) throw new Error("Esta sessão não tem investigação.");
    const rows = await listNotes(ctx.db, {
      investigationId: ctx.investigationId,
      kind: kind === "any" ? undefined : kind,
    });
    const view = rows.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.title,
      body: n.body.slice(0, 2000),
      hypothesis_state: n.hypothesis_state,
      confidence: n.confidence,
      review_state: n.review_state,
      origin: n.origin,
      entities: n.entityIds,
    }));
    return list(view, "nota", "notas", byMachine(rows));
  },
});

const pendingReviewTool = agentTool({
  name: "pending_review",
  description: "Mostra o que espera revisão humana: contagens da base e os itens da investigação atual.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({}),
  async run(_input, ctx) {
    const [counts, pending] = await Promise.all([
      pendingCounts(ctx.db),
      pendingReview(ctx.db, ctx.investigationId ?? undefined),
    ]);
    const attributes = pending.attributes.slice(0, MAX_ROWS);
    const relations = pending.relations.slice(0, MAX_ROWS);
    return {
      summary: formatQuantity(counts.total, "item pendente", "itens pendentes"),
      forModel: json({
        counts,
        attributes: attributes.map((a) => ({
          id: a.id,
          entity_id: a.entity_id,
          prop: a.prop,
          value: a.value,
          status: a.status,
          origin: a.origin,
        })),
        relations: relations.map((r) => ({
          id: r.id,
          type: r.type,
          source_id: r.source_id,
          target_id: r.target_id,
          status: r.status,
          origin: r.origin,
        })),
      }),
      untrusted: byMachine([...attributes, ...relations]),
    };
  },
});

const entityHistoryTool = agentTool({
  name: "entity_history",
  description: "Lê o histórico de mudanças de uma entidade e do que se afirma dela, da mais nova para a mais antiga.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({ entityId: id }),
  async run({ entityId }, ctx) {
    await mustGetEntity(ctx.db, entityId);
    const rows = await entityHistory(ctx.db, entityId, MAX_ROWS);
    const view = rows.map((h) => ({
      ts: h.ts,
      actor: h.actor,
      action: h.action,
      table: h.tbl,
      id: h.row_id,
      after: h.after?.slice(0, 400) ?? null,
      reason: h.reason,
    }));
    // A quote is text of the evidence, whoever cited it.
    return list(view, "mudança", "mudanças", rows.some((h) => h.actor !== "user" || auditPayload(h).after?.quote));
  },
});

export const READ_TOOLS: ToolDef[] = [
  kbSearch,
  getEntityTool,
  listAttributesTool,
  listRelationsTool,
  getEvidenceTool,
  citationsForTool,
  listNotesTool,
  pendingReviewTool,
  entityHistoryTool,
];
