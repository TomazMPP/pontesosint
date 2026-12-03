/**
 * W2: the agent asks, a person decides, and the action runs as that person.
 * `before` is compared again when the action runs: what changed meanwhile is
 * not what was approved. Every row named must be in the session's scope
 * (`requestInScope`), checked on asking and again before running.
 */
import { z } from "zod";
import {
  ATTRIBUTE_PROP_MAP,
  entityName,
  HYPOTHESIS_STATE_LABEL,
  relationLabel,
  STATUS_LABEL,
  type Attribute,
  type Citation,
  type HypothesisState,
  type Note,
  type Relation,
  type Status,
} from "@/domain/model";
import { factReminder, ofAttribute, statementText } from "@/features/entities/profile/statement";
import type { SqlDriver } from "@/lib/db/driver";
import { ConflictError, mustGet, NotFoundError, type Ctx } from "@/repo/core";
import { deleteEntity, entityInvestigations, entityLabels, mustGetEntity, restoreEntity } from "@/repo/entities";
import {
  citationsFor,
  deleteEvidence,
  evidenceEntities,
  getEvidence,
  restoreEvidence,
  uncite,
  unlinkEvidenceEntity,
} from "@/repo/evidence";
import { removeFromInvestigation } from "@/repo/investigations";
import { deleteNote, restoreNote, updateNote } from "@/repo/notes";
import {
  restoreAttribute,
  restoreRelation,
  retractAttribute,
  retractRelation,
  updateAttribute,
  updateRelation,
} from "@/repo/statements";
import { requestTool, type RequestScope, type ToolDef, type ToolOutput } from "../types";
import { requestInScope, sessionInvestigation } from "./scope";

const id = z.string().min(1).max(64);
const reason = z.string().trim().min(1).max(1000).describe("por quê, para o usuário decidir");
const statement = z.enum(["attribute", "relation"]);

/** What the card shows, label by label. */
type Card = Record<string, string>;

function done(summary: string): ToolOutput {
  return { summary, forModel: "feito", untrusted: false };
}

// ------------------------------------------------------------------ targets

/** Entities by their names on screen (an account says its platform); an id not in the base stays as it is. */
async function namesOf(db: SqlDriver, ids: string[]) {
  const entities = await entityLabels(db, ids);
  return (id: string) => {
    const entity = entities.get(id);
    return entity ? entityName(entity) : id;
  };
}

/** A statement as the card shows it, and in words as the screen quotes it before it becomes a fact. */
async function statementCard(db: SqlDriver, type: "attribute" | "relation", rowId: string) {
  if (type === "attribute") {
    const row = await mustGet<Attribute>(db, "attribute", rowId);
    const name = await namesOf(db, [row.entity_id]);
    const card: Card = {
      Entidade: name(row.entity_id),
      Propriedade: ATTRIBUTE_PROP_MAP.get(row.prop)?.label ?? row.prop,
      Valor: row.value,
    };
    return { row, card, words: statementText(ofAttribute(row)) };
  }
  const row = await mustGet<Relation>(db, "relation", rowId);
  const name = await namesOf(db, [row.source_id, row.target_id]);
  const card: Card = {
    De: name(row.source_id),
    Relação: relationLabel(row.type),
    Para: name(row.target_id),
  };
  return { row, card, words: `${card.De} ${card.Relação} ${card.Para}` };
}

/**
 * What the screen says before something becomes a fact: the reminder, the
 * statement and the evidence against and for, as they are now. Evidence in
 * the trash does not count, as on the screen.
 */
async function factNotice(db: SqlDriver, type: "attribute" | "relation", rowId: string): Promise<string> {
  const { row, words } = await statementCard(db, type, rowId).catch((error: unknown) => {
    if (error instanceof NotFoundError) throw new ConflictError(GONE);
    throw error;
  });
  // A statement rejected or retracted since the model asked does not become a fact. The request stays open.
  if (row.status !== "fact") {
    if (row.retracted_at) throw new ConflictError(RETRACTED_SINCE);
    if (row.review_state !== "accepted") throw new ConflictError(REJECTED_SINCE);
  }
  const citations = await citationsFor(db, type, [rowId]);
  return factReminder(words, citations.filter((c) => !c.evidence_deleted_at));
}

const GONE = "Esta afirmação não existe mais. O pedido só pode ser rejeitado.";
const RETRACTED_SINCE = "Esta afirmação foi retratada depois do pedido. Restaure-a para aprová-lo, ou rejeite o pedido.";
const REJECTED_SINCE =
  "Esta afirmação foi rejeitada na revisão depois do pedido. Aceite-a de novo para aprová-lo, ou rejeite o pedido.";

/** A proposal becomes a fact in two decisions, as on the screen: accepting it, then promoting it. */
const NOT_ACCEPTED: Record<"pending" | "rejected", string> = {
  pending: "Esta afirmação ainda espera revisão: o usuário precisa aceitá-la antes de promovê-la a fato.",
  rejected: "Esta afirmação foi rejeitada na revisão.",
};

const statusOf = (row: { status: Status; confidence: number | null }): Card => ({
  Status: STATUS_LABEL[row.status],
  Confiança: row.confidence === null ? "não informada" : `${row.confidence}%`,
});

async function setStatus(ctx: Ctx, type: "attribute" | "relation", rowId: string, status: Status): Promise<void> {
  if (type === "attribute") await updateAttribute(ctx, rowId, { status });
  else await updateRelation(ctx, rowId, { status });
}

/**
 * How a note without a title is named: the start of its body, cut between
 * characters. Half a character cannot reach the native dialog.
 */
const opening = (body: string) => Array.from(body).slice(0, 200).join("");

/** A row that can be deleted and brought back, and how it reads. */
async function removable(db: SqlDriver, type: "entity" | "evidence" | "note", rowId: string) {
  if (type === "entity") {
    const row = await mustGetEntity(db, rowId);
    return { deleted: row.deleted_at !== null, card: { Entidade: entityName(row) } as Card };
  }
  if (type === "evidence") {
    const row = await getEvidence(db, rowId);
    if (!row) throw new Error("Evidência não encontrada.");
    return { deleted: row.deleted_at !== null, card: { Evidência: row.title } as Card };
  }
  const row = await mustGet<Note>(db, "note", rowId);
  return { deleted: row.deleted_at !== null, card: { Nota: row.title ?? opening(row.body) } as Card };
}

// ------------------------------------------------------------------ status

const requestFact = requestTool({
  name: "request_fact",
  description: "Pede ao usuário que promova um atributo ou uma relação a fato. Só ele decide.",
  permission: "W2",
  dbPermission: "sensitive",
  input: z.object({ targetType: statement, id, reason }),
  async request(input, db, scope) {
    await requestInScope(db, scope, input.targetType, input.id);
    const { row, card } = await statementCard(db, input.targetType, input.id);
    if (row.retracted_at) throw new Error("Esta afirmação foi retratada.");
    if (row.status === "fact") throw new Error("Esta afirmação já é fato.");
    if (row.review_state !== "accepted") throw new Error(NOT_ACCEPTED[row.review_state]);
    const before = { ...card, ...statusOf(row) };
    return {
      kind: "promote_fact",
      title: "Promover a fato",
      why: "class",
      critical: true,
      diff: { before, after: { ...before, Status: STATUS_LABEL.fact } },
    };
  },
  reminder: (input, db) => factNotice(db, input.targetType, input.id),
  async execute(input, ctx) {
    await setStatus(ctx, input.targetType, input.id, "fact");
    return done("Promovido a fato pelo usuário");
  },
});

const requestStatus = requestTool({
  name: "request_status",
  description:
    "Pede ao usuário que mude o status de um atributo ou de uma relação. Para fato, use request_fact.",
  permission: "W2",
  dbPermission: "sensitive",
  input: z.object({ targetType: statement, id, status: z.enum(["claim", "inference", "hypothesis"]), reason }),
  async request(input, db, scope) {
    await requestInScope(db, scope, input.targetType, input.id);
    const { row, card } = await statementCard(db, input.targetType, input.id);
    if (row.retracted_at) throw new Error("Esta afirmação foi retratada.");
    if (row.status === input.status) throw new Error("Esta afirmação já tem esse status.");
    const before = { ...card, ...statusOf(row) };
    return {
      kind: "promote_status",
      title: "Mudar o status de uma afirmação",
      why: "class",
      critical: false,
      diff: { before, after: { ...before, Status: STATUS_LABEL[input.status] } },
    };
  },
  async execute(input, ctx) {
    await setStatus(ctx, input.targetType, input.id, input.status);
    return done("Status mudado pelo usuário");
  },
});

const HYPOTHESIS_STATES = Object.keys(HYPOTHESIS_STATE_LABEL) as HypothesisState[];

const requestHypothesisState = requestTool({
  name: "request_hypothesis_state",
  description: "Pede ao usuário que mude o estado de uma hipótese.",
  permission: "W2",
  dbPermission: "sensitive",
  input: z.object({ noteId: id, state: z.enum(HYPOTHESIS_STATES), reason }),
  async request(input, db, scope) {
    await requestInScope(db, scope, "note", input.noteId);
    const note = await mustGet<Note>(db, "note", input.noteId);
    if (note.kind !== "hypothesis" || note.deleted_at) throw new Error("Esta nota não é uma hipótese.");
    const state = note.hypothesis_state ?? "open";
    if (state === input.state) throw new Error("A hipótese já está nesse estado.");
    const before: Card = { Hipótese: note.title ?? opening(note.body), Estado: HYPOTHESIS_STATE_LABEL[state] };
    return {
      kind: "promote_status",
      title: "Mudar o estado de uma hipótese",
      why: "class",
      critical: false,
      diff: { before, after: { ...before, Estado: HYPOTHESIS_STATE_LABEL[input.state] } },
    };
  },
  async execute(input, ctx) {
    await updateNote(ctx, input.noteId, { hypothesisState: input.state });
    return done("Estado da hipótese mudado pelo usuário");
  },
});

// ------------------------------------------------------------------ retract, delete, restore

const requestRetract = requestTool({
  name: "request_retract",
  description: "Pede ao usuário que retrate um atributo ou uma relação. O histórico continua.",
  permission: "W2",
  dbPermission: "destructive",
  input: z.object({ targetType: statement, id, reason }),
  editable: ["reason"],
  async request(input, db, scope) {
    await requestInScope(db, scope, input.targetType, input.id);
    const { row, card } = await statementCard(db, input.targetType, input.id);
    if (row.retracted_at) throw new Error("Esta afirmação já foi retratada.");
    const before = { ...card, ...statusOf(row) };
    return {
      kind: "retract",
      title: "Retratar uma afirmação",
      why: "class",
      critical: false,
      diff: { before, after: { ...before, Situação: "Retratada" } },
    };
  },
  async execute(input, ctx) {
    const why = `${input.reason} (${ctx.reason})`;
    if (input.targetType === "attribute") await retractAttribute(ctx, input.id, why);
    else await retractRelation(ctx, input.id, why);
    return done("Retratado pelo usuário");
  },
});

const requestDelete = requestTool({
  name: "request_delete",
  description: "Pede ao usuário que exclua uma entidade, uma evidência ou uma nota. A exclusão pode ser desfeita.",
  permission: "W2",
  dbPermission: "destructive",
  input: z.object({ targetType: z.enum(["entity", "evidence", "note"]), id, reason }),
  async request(input, db, scope) {
    await requestInScope(db, scope, input.targetType, input.id);
    const { deleted, card } = await removable(db, input.targetType, input.id);
    if (deleted) throw new Error("Isto já foi excluído.");
    return {
      kind: "delete",
      title: "Excluir da base",
      why: "class",
      critical: true,
      diff: { before: card, after: { ...card, Situação: "Excluída, com volta" } },
    };
  },
  async execute(input, ctx) {
    if (input.targetType === "entity") await deleteEntity(ctx, input.id);
    else if (input.targetType === "evidence") await deleteEvidence(ctx, input.id);
    else await deleteNote(ctx, input.id);
    return done("Excluído pelo usuário");
  },
});

const requestRestore = requestTool({
  name: "request_restore",
  description: "Pede ao usuário que restaure algo retratado ou excluído.",
  permission: "W2",
  dbPermission: "sensitive",
  input: z.object({ targetType: z.enum(["attribute", "relation", "entity", "evidence", "note"]), id, reason }),
  async request(input, db, scope) {
    await requestInScope(db, scope, input.targetType, input.id);
    const card = await restorableCard(db, input.targetType, input.id);
    return {
      kind: "restore",
      title: "Restaurar",
      why: "class",
      critical: false,
      diff: { before: card, after: { ...card, Situação: "De volta à base" } },
    };
  },
  async execute(input, ctx) {
    const restore = {
      attribute: restoreAttribute,
      relation: restoreRelation,
      entity: restoreEntity,
      evidence: restoreEvidence,
      note: restoreNote,
    }[input.targetType];
    await restore(ctx, input.id);
    return done("Restaurado pelo usuário");
  },
});

async function restorableCard(
  db: SqlDriver,
  type: "attribute" | "relation" | "entity" | "evidence" | "note",
  rowId: string,
): Promise<Card> {
  if (type === "attribute" || type === "relation") {
    const { row, card } = await statementCard(db, type, rowId);
    if (!row.retracted_at) throw new Error("Esta afirmação não foi retratada.");
    return { ...card, Situação: "Retratada" };
  }
  const { deleted, card } = await removable(db, type, rowId);
  if (!deleted) throw new Error("Isto não foi excluído.");
  return { ...card, Situação: "Excluída" };
}

// ------------------------------------------------------------------ unlink

const requestUnlink = requestTool({
  name: "request_unlink",
  description:
    "Pede ao usuário que remova um vínculo: uma citação (id da citação), uma entidade de uma evidência (id da evidência e entityId) ou uma entidade de uma investigação (id da investigação e entityId).",
  permission: "W2",
  dbPermission: "destructive",
  input: z.object({
    link: z.enum(["citation", "evidence", "investigation"]),
    id,
    entityId: id.optional(),
    reason,
  }),
  async request(input, db, scope) {
    const before = await linkCard(db, input, scope);
    return {
      kind: "unlink",
      title: input.link === "citation" ? "Remover uma citação" : "Desfazer um vínculo",
      why: "class",
      critical: false,
      diff: { before, after: { ...before, Situação: "Sem vínculo" } },
    };
  },
  async execute(input, ctx) {
    if (input.link === "citation") await uncite(ctx, input.id);
    else if (input.link === "evidence") await unlinkEvidenceEntity(ctx, input.id, input.entityId ?? "");
    else await removeFromInvestigation(ctx, input.id, input.entityId ?? "");
    return done("Vínculo removido pelo usuário");
  },
});

async function linkCard(
  db: SqlDriver,
  input: { link: "citation" | "evidence" | "investigation"; id: string; entityId?: string },
  scope: RequestScope,
): Promise<Card> {
  if (input.link === "citation") {
    const citation = await mustGet<Citation>(db, "citation", input.id);
    await requestInScope(db, scope, "evidence", citation.evidence_id);
    await requestInScope(db, scope, citation.target_type, citation.target_id);
    const evidence = await getEvidence(db, citation.evidence_id);
    return { Evidência: evidence?.title ?? citation.evidence_id, Citada: citation.quote ?? "sem trecho" };
  }
  if (!input.entityId) throw new Error("Informe entityId.");
  if (input.link === "investigation" && input.id !== sessionInvestigation(scope)) {
    throw new Error(`A investigação ${input.id} não é a desta sessão.`);
  }
  await requestInScope(db, scope, "entity", input.entityId);
  const entity = await mustGetEntity(db, input.entityId);
  if (input.link === "evidence") {
    await requestInScope(db, scope, "evidence", input.id);
    const linked = (await evidenceEntities(db, input.id)).some((e) => e.id === input.entityId);
    if (!linked) throw new Error("Esta entidade não está ligada a essa evidência.");
    const evidence = await getEvidence(db, input.id);
    return { Entidade: entityName(entity), Evidência: evidence?.title ?? input.id };
  }
  const investigation = (await entityInvestigations(db, input.entityId)).find((i) => i.id === input.id);
  if (!investigation) throw new Error("Esta entidade não está nessa investigação.");
  return { Entidade: entityName(entity), Investigação: investigation.title };
}

export const REQUEST_TOOLS: ToolDef[] = [
  requestFact,
  requestStatus,
  requestHypothesisState,
  requestRetract,
  requestDelete,
  requestRestore,
  requestUnlink,
];
