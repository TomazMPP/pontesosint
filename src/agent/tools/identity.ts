/**
 * Identity resolution (docs/agente.md, "Identidades"). The agent puts a pair
 * up for decision with what speaks for and against it, and may ask for the
 * merge. Only a person decides: the merge runs as the person who approved.
 */
import { z } from "zod";
import { entityName, JUDGEMENT_LABEL, MATCH_TIER_LABEL } from "@/domain/model";
import type { SqlDriver } from "@/lib/db/driver";
import {
  decideMatch,
  getPair,
  isClosed,
  mergePreview,
  proposeMatch,
  signalStrength,
  type MergePreview,
  type Signal,
} from "@/repo/matches";
import {
  agentTool,
  requestTool,
  type ApprovalSpec,
  type MergeSignal,
  type RequestScope,
  type ToolDef,
  type ToolOutput,
} from "../types";
import { entityNames } from "./names";
import { entitiesInScope, evidenceInScope, sessionInvestigation } from "./scope";

const id = z.string().min(1).max(64);

const percent = (p: number) => `${Math.round(p * 100)}%`;

// ------------------------------------------------------------------ propose_match

const signal = z.strictObject({
  kind: z.enum(["username", "other"]).describe("username quando o sinal é um nome de usuário igual ou parecido"),
  strength: z.enum(["medium", "weak"]).describe("nome de usuário é sempre weak"),
  detail: z.string().trim().min(1).max(500).describe("o que foi visto, em uma frase"),
  evidenceId: id.nullable().describe("evidência desta investigação que mostra o sinal, ou null"),
});

const proposeInput = z.strictObject({
  aId: id,
  bId: id,
  rationale: z.string().trim().min(1).max(2000).describe("por que o par merece a decisão da pessoa"),
  for: z.array(signal).min(1).max(10).describe("o que indica a mesma pessoa"),
  against: z.array(signal).max(10).describe("o que indica pessoas diferentes; procure antes de propor"),
});
type ProposedSignal = z.infer<typeof signal>;

/** A username is never more than weak, whatever the model says. */
const toSignalInput = (direction: "for" | "against") => (s: ProposedSignal) => ({
  direction,
  strength: s.kind === "username" ? ("weak" as const) : s.strength,
  detail: s.detail,
  evidenceId: s.evidenceId,
  signal: s.kind === "username" ? "same_username" : undefined,
});

/** Tiers the agent may ask for, by the written rule, strongest first. */
const askable = (allowed: string[]) => allowed.filter((t) => t !== "verified");

const proposeMatchTool = agentTool({
  name: "propose_match",
  description: [
    "Propõe que dois registros do mesmo tipo desta investigação podem ser a mesma pessoa ou conta. O par fica a decidir: só a pessoa une ou separa identidades.",
    "Traga os sinais a favor e contra, cada um com a evidência quando houver. Nome de usuário igual não prova que é a mesma pessoa: conta como sinal fraco, e sozinho não basta.",
    "A resposta traz a probabilidade pela regra escrita e os níveis que request_merge pode pedir. Se o par já está para decisão, nada muda.",
  ].join(" "),
  permission: "W1",
  dbPermission: "write",
  input: proposeInput,
  async run(input, ctx): Promise<ToolOutput> {
    const investigationId = sessionInvestigation(ctx);
    await entitiesInScope(ctx.db, investigationId, [input.aId, input.bId]);
    const cited = [...input.for, ...input.against].flatMap((s) => (s.evidenceId ? [s.evidenceId] : []));
    await evidenceInScope(ctx.db, investigationId, cited);

    const current = (await getPair(ctx.db, input.aId, input.bId)).judgement;
    if (current && isClosed(current)) {
      throw new Error(`Uma pessoa já decidiu este par: ${JUDGEMENT_LABEL[current.judgement]}.`);
    }
    const row =
      current ??
      (await proposeMatch(ctx, {
        aId: input.aId,
        bId: input.bId,
        rationale: input.rationale,
        investigationId,
        signals: [...input.for.map(toSignalInput("for")), ...input.against.map(toSignalInput("against"))],
      }));
    const { assessment } = await mergePreview(ctx.db, input.aId, input.bId);
    return {
      summary: current ? "O par já estava para decisão" : "Par proposto para a decisão da pessoa",
      forModel: JSON.stringify({
        judgementId: row.id,
        created: !current,
        judgement: row.judgement,
        ...(current && { note: "O par já estava para decisão; os sinais desta chamada não foram acrescentados." }),
        probability: Number(assessment.probability.toFixed(3)),
        tiers: askable(assessment.allowed),
      }),
      untrusted: false,
    };
  },
});

// ------------------------------------------------------------------ request_merge

const mergeInput = z.object({
  aId: id,
  bId: id,
  tier: z.enum(["possible", "probable"]).describe("o nível que os sinais permitem; veja a resposta de propose_match"),
  reason: z.string().trim().min(1).max(1000).describe("por quê, para o usuário decidir"),
});
type MergeInput = z.infer<typeof mergeInput>;

/** The card names who reported each signal, so a machine's report is never read as checked. */
const mergeSignal = (s: Signal): MergeSignal => ({
  signal: s.signal,
  strength: signalStrength(s),
  detail: s.detail,
  evidenceId: s.evidence_id,
  ...(s.reported_by && { reported_by: s.reported_by }),
});

/** The records of a merge, by their names on screen: an account says its platform. */
async function pairNames(db: SqlDriver, p: MergePreview) {
  const names = await entityNames(db, [p.root.id, ...p.alsoJoins.map((e) => e.id)]);
  const name = (e: { id: string; label: string }) => names.get(e.id) ?? e.label;
  return {
    a: entityName(p.a.entity),
    b: entityName(p.b.entity),
    root: name(p.root),
    alsoJoins: p.alsoJoins.map(name),
  };
}
type PairNames = Awaited<ReturnType<typeof pairNames>>;

/** The pair as the card shows it. What is here is compared again when the person approves. */
function seen(p: MergePreview, names: PairNames) {
  const count = (d: Signal["direction"]) => p.signals.filter((s) => s.direction === d).length;
  return {
    "Registro A": names.a,
    "Registro B": names.b,
    Situação: p.judgement ? JUDGEMENT_LABEL[p.judgement.judgement] : "Sem proposta",
    "Já agrupados com eles": names.alsoJoins.join(", ") || "nenhum",
    Sinais: `${count("for")} a favor, ${count("against")} contra`,
    Probabilidade: percent(p.assessment.probability),
  };
}

async function mergeRequest(input: MergeInput, db: SqlDriver, scope: RequestScope): Promise<ApprovalSpec> {
  const investigationId = sessionInvestigation(scope);
  await entitiesInScope(db, investigationId, [input.aId, input.bId]);
  const p = await mergePreview(db, input.aId, input.bId);
  if (p.judgement?.judgement === "positive") throw new Error("Os dois já são a mesma identidade.");
  if (p.judgement?.judgement === "negative") {
    throw new Error("Uma pessoa já decidiu que são identidades diferentes; só ela desfaz essa decisão.");
  }
  // The conflict names records of other investigations: the model gets none of them.
  if (p.conflict) throw new Error("A união juntaria registros que uma pessoa já decidiu que são diferentes.");
  if (!p.signals.some((s) => s.direction === "for")) {
    throw new Error("Nada sustenta a união ainda. Proponha o par com propose_match, com os sinais, antes de pedir.");
  }
  if (!p.assessment.allowed.includes(input.tier)) {
    throw new Error(
      `Os sinais não permitem ${MATCH_TIER_LABEL[input.tier]}: é preciso 0,9 ou mais, algo além de sinais fracos ` +
        "e nenhum sinal forte contra. Peça Possível ou traga mais sinais.",
    );
  }
  const names = await pairNames(db, p);
  const before = seen(p, names);
  return {
    kind: "merge",
    title: "Unir duas identidades",
    why: "class",
    critical: true,
    diff: {
      before,
      after: {
        ...before,
        Situação: `${JUDGEMENT_LABEL.positive} (${MATCH_TIER_LABEL[input.tier]})`,
        "Responde pelo grupo": names.root,
      },
    },
    merge: {
      ...names,
      tier: input.tier,
      probability: p.assessment.probability,
      for: p.signals.filter((s) => s.direction === "for").map(mergeSignal),
      against: p.signals.filter((s) => s.direction === "against").map(mergeSignal),
      evidence: p.cited.map((e) => ({ id: e.id, title: e.title })),
      proposedBy: p.judgement?.proposed_by ?? null,
    },
  };
}

const requestMerge = requestTool({
  name: "request_merge",
  description: [
    "Pede ao usuário que una dois registros desta investigação numa identidade só. Só ele decide, vendo os sinais a favor e contra.",
    "Proponha o par com propose_match antes, e peça só o nível que os sinais permitem. Nome de usuário igual não prova que é a mesma pessoa.",
  ].join(" "),
  permission: "W2",
  dbPermission: "sensitive",
  input: mergeInput,
  editable: ["tier", "reason"],
  request: mergeRequest,
  async execute(input, ctx): Promise<ToolOutput> {
    const rationale = `${input.reason} (pedido do agente, ${ctx.reason ?? "aprovado pelo usuário"})`;
    await decideMatch(ctx, { aId: input.aId, bId: input.bId, judgement: "positive", tier: input.tier, rationale });
    return { summary: "Identidades unidas pelo usuário", forModel: "feito", untrusted: false };
  },
});

export const IDENTITY_TOOLS: ToolDef[] = [proposeMatchTool, requestMerge];
