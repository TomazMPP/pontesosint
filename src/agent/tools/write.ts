/**
 * W1: pending rows for a person to review. No schema here has `fact`, and the
 * repositories and triggers refuse it again.
 */
import { z } from "zod";
import {
  ATTRIBUTE_PROPS,
  entityName,
  ENTITY_TYPES,
  NOTE_KINDS,
  RELATION_TYPES,
  STANCES,
  STATUS_LABEL,
} from "@/domain/model";
import { dataFromLabel } from "@/domain/normalize";
import { normalizeScheme } from "@/domain/platform-id";
import type { SqlDriver } from "@/lib/db/driver";
import { isAgentPending, mustGetRun, setPlan } from "@/repo/agent";
import { createEntity, mustGetEntity } from "@/repo/entities";
import { cite, getEvidence } from "@/repo/evidence";
import { addToInvestigation } from "@/repo/investigations";
import { createNote } from "@/repo/notes";
import { addAttribute, addRelation } from "@/repo/statements";
import { formatQuantity } from "../numbers";
import { agentTool, PLAN_STATES, type ToolDef, type ToolOutput } from "../types";

const id = z.string().min(1).max(64);
const machineStatus = z
  .enum(["claim", "inference", "hypothesis"])
  .describe("claim: uma fonte afirma; inference: você deduziu; hypothesis: ainda a testar");
const confidence = z.int().min(0).max(100).describe("0 a 100");
const evidenceIds = z.array(id).min(1).max(10).describe("evidências que sustentam a afirmação");

function pending(summary: string, rowId: string): ToolOutput {
  return { summary, forModel: JSON.stringify({ id: rowId, review_state: "pending" }), untrusted: false };
}

async function liveEntity(db: SqlDriver, entityId: string): Promise<void> {
  const entity = await mustGetEntity(db, entityId);
  if (entity.deleted_at) throw new Error(`A entidade ${entityId} foi excluída.`);
}

async function liveEvidence(db: SqlDriver, ids: string[]): Promise<void> {
  for (const evidenceId of ids) {
    const evidence = await getEvidence(db, evidenceId);
    if (!evidence || evidence.deleted_at) throw new Error(`A evidência ${evidenceId} não existe.`);
  }
}

const proposeEntity = agentTool({
  name: "propose_entity",
  description:
    "Propõe uma entidade, que entra como pendente. Se o seletor já existir, devolve a que existe. Uma conta precisa de plataforma e de nome de usuário ou ID na plataforma.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    type: z.enum(ENTITY_TYPES),
    label: z.string().trim().min(1).max(300).describe("nome, endereço, número ou domínio"),
    platform: z.string().trim().max(60).optional().describe("só para conta"),
    handle: z.string().trim().max(100).optional().describe("só para conta, sem @"),
    url: z.string().trim().max(2000).optional().describe("só para conta: endereço do perfil"),
    platformId: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe("só para conta: o ID que a própria plataforma dá à conta, quando a fonte o mostra"),
    idScheme: z.string().trim().max(100).optional().describe("só para conta: tipo do ID, como node_id; omita para deduzir"),
  }),
  async run({ type, label, platform, handle, url, platformId, idScheme }, ctx) {
    if (type === "account" && !(platform && (handle || platformId))) {
      throw new Error("Uma conta precisa de plataforma e de nome de usuário ou ID na plataforma.");
    }
    const scheme = idScheme ? normalizeScheme(idScheme) : undefined;
    if (scheme === null) throw new Error(`Tipo de ID inválido: ${idScheme}`);
    const data =
      type === "account"
        ? { platform, handle, url, platform_id: platformId || undefined, id_scheme: platformId ? scheme : undefined }
        : dataFromLabel(type, label);
    const investigationId = ctx.investigationId ?? undefined;
    const { entity, created } = await createEntity(ctx, { type, label, data, investigationId });
    if (entity.deleted_at) throw new Error("Esta entidade já existiu e foi excluída por uma pessoa.");
    return {
      summary: created ? `Entidade proposta: ${entityName(entity)}` : `A entidade já existia: ${entityName(entity)}`,
      forModel: JSON.stringify({ id: entity.id, created, review_state: entity.review_state }),
      untrusted: false,
    };
  },
});

const proposeAttribute = agentTool({
  name: "propose_attribute",
  description: "Propõe um atributo de uma entidade, citando pelo menos uma evidência existente. Entra como pendente.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    entityId: id,
    prop: z
      .string()
      .trim()
      .regex(/^[a-z][a-z0-9_]{0,59}$/)
      .describe(`de preferência um destes: ${ATTRIBUTE_PROPS.map((p) => p.prop).join(", ")}`),
    value: z.string().trim().min(1).max(2000),
    status: machineStatus,
    confidence,
    evidenceIds,
  }),
  async run(input, ctx) {
    await liveEntity(ctx.db, input.entityId);
    await liveEvidence(ctx.db, input.evidenceIds);
    const row = await addAttribute(ctx, { ...input, investigationId: ctx.investigationId });
    return pending(`Atributo proposto (${STATUS_LABEL[input.status]})`, row.id);
  },
});

const proposeRelation = agentTool({
  name: "propose_relation",
  description:
    "Propõe uma relação entre duas entidades, citando pelo menos uma evidência existente. Entra como pendente. Nomes de usuário iguais não bastam para ligar contas a uma pessoa.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    sourceId: id,
    targetId: id,
    type: z.enum(RELATION_TYPES.map((r) => r.type)),
    status: machineStatus,
    confidence,
    evidenceIds,
  }),
  async run(input, ctx) {
    await liveEntity(ctx.db, input.sourceId);
    await liveEntity(ctx.db, input.targetId);
    await liveEvidence(ctx.db, input.evidenceIds);
    const row = await addRelation(ctx, { ...input, investigationId: ctx.investigationId });
    return pending(`Relação proposta (${STATUS_LABEL[input.status]})`, row.id);
  },
});

const addNote = agentTool({
  name: "add_note",
  description:
    "Escreve uma nota na investigação atual: observação, hipótese ou conclusão. Entra como pendente. Cite as evidências com cite_evidence.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    kind: z.enum(NOTE_KINDS),
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(20_000),
    entityIds: z.array(id).max(20),
  }),
  async run(input, ctx) {
    if (!ctx.investigationId) throw new Error("Esta sessão não tem investigação.");
    for (const entityId of input.entityIds) await liveEntity(ctx.db, entityId);
    const note = await createNote(ctx, { ...input, investigationId: ctx.investigationId });
    return pending(`Nota proposta: ${input.title}`, note.id);
  },
});

const citeEvidence = agentTool({
  name: "cite_evidence",
  description:
    "Cita uma evidência existente em algo que você propôs e ainda está pendente. Diga se ela sustenta, contradiz ou dá contexto.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    evidenceId: id,
    targetType: z.enum(["attribute", "relation", "note"]),
    targetId: id,
    stance: z.enum(STANCES),
    quote: z.string().trim().max(1000).describe("trecho literal, ou vazio"),
  }),
  async run(input, ctx) {
    await liveEvidence(ctx.db, [input.evidenceId]);
    if (!(await isAgentPending(ctx.db, input.targetType, input.targetId))) {
      throw new Error("Só dá para citar em linhas pendentes criadas pelo agente.");
    }
    const citation = await cite(ctx, input);
    return { summary: "Evidência citada", forModel: JSON.stringify({ id: citation.id }), untrusted: false };
  },
});

const addToInvestigationTool = agentTool({
  name: "add_to_investigation",
  description: "Põe uma entidade que já existe na investigação atual.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({ entityId: id }),
  async run({ entityId }, ctx) {
    if (!ctx.investigationId) throw new Error("Esta sessão não tem investigação.");
    await liveEntity(ctx.db, entityId);
    await addToInvestigation(ctx, ctx.investigationId, [entityId]);
    return { summary: "Entidade posta na investigação", forModel: "ok", untrusted: false };
  },
});

const updatePlan = agentTool({
  name: "update_plan",
  description:
    "Escreve o plano desta execução, inteiro a cada vez. O usuário acompanha e pode editar. Atualize quando um passo mudar de estado.",
  permission: "W1",
  dbPermission: "write",
  input: z.object({
    steps: z
      .array(z.object({ text: z.string().trim().min(1).max(200), state: z.enum(PLAN_STATES) }))
      .min(1)
      .max(12),
  }),
  async run({ steps }, ctx) {
    const { plan } = await mustGetRun(ctx.db, ctx.runId);
    if (plan?.edited) throw new Error("O usuário acabou de editar o plano. Veja o aviso e siga o dele.");
    await setPlan(ctx, ctx.runId, { steps, edited: false });
    return { summary: `Plano com ${formatQuantity(steps.length, "passo", "passos")}`, forModel: "ok", untrusted: false };
  },
});

export const WRITE_TOOLS: ToolDef[] = [
  proposeEntity,
  proposeAttribute,
  proposeRelation,
  addNote,
  citeEvidence,
  addToInvestigationTool,
  updatePlan,
];
