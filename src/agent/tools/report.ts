/**
 * The draft report of the session (docs/relatorios.md, section 7). The agent
 * reads an outline and appends `suggestion` blocks; it never edits the
 * person's text, and the repository refuses anything else from a machine.
 */
import { z } from "zod";
import {
  CONFIDENCE_LABEL,
  CONFIDENCES,
  EVIDENCE_COLUMNS,
  inlineText,
  LIKELIHOOD,
  LIKELIHOODS,
  parseReportDoc,
  SECTION_KEYS,
  SECTION_LABEL,
  type BlockNode,
  type InlineNode,
  type ListItemNode,
  type SectionKey,
  type SectionNode,
  type SuggestionNode,
} from "@/domain/report/doc";
import { nowIso } from "@/lib/utils";
import { anyNotByPerson, anyTouchedByMachine, mustGetRun } from "@/repo/agent";
import { ConflictError } from "@/repo/core";
import { collectRefs } from "@/repo/report-data";
import { saveDraft, type Report } from "@/repo/reports";
import { formatQuantity } from "../numbers";
import { agentTool, type ToolCtx, type ToolDef, type ToolOutput } from "../types";
import { entitiesInScope, evidenceInScope, sessionInvestigation, sessionReport, statementsInScope } from "./scope";

/** Plain text of one section, past this it is cut. */
export const REPORT_SECTION_TEXT = 3000;

// ------------------------------------------------------------------ report_read

function blockText(node: BlockNode): string {
  switch (node.type) {
    case "paragraph":
    case "heading":
      return inlineText(node.content);
    case "bulletList":
    case "orderedList":
      return node.content.map((item: ListItemNode) => `- ${item.content.map(blockText).join(" ")}`).join("\n");
    case "blockquote":
      return node.content.map(blockText).join("\n");
    case "codeBlock":
      return inlineText(node.content);
    case "horizontalRule":
      return "";
    case "keyJudgment": {
      const { likelihood, confidence } = node.attrs;
      return `${LIKELIHOOD[likelihood].lead} ${inlineText(node.content)} (confiança ${CONFIDENCE_LABEL[confidence]})`;
    }
    case "entityCard":
      return `[cartão da entidade ${node.attrs.entityId}]`;
    case "timeline":
      return `[linha do tempo com ${formatQuantity(node.attrs.items.length, "item", "itens")}]`;
    case "evidenceTable":
      return `[tabela com ${formatQuantity(node.attrs.evidenceIds.length, "evidência", "evidências")}]`;
    case "graphImage":
      return "[imagem do grafo]";
  }
}

/** What the model sees of a section: the accepted text and what it cites, not the suggestions. */
function outline(section: SectionNode) {
  const accepted = section.content.filter((n): n is BlockNode => n.type !== "suggestion");
  const all = accepted.map(blockText).filter(Boolean).join("\n");
  const refs = collectRefs(accepted);
  return {
    key: section.attrs.key,
    label: SECTION_LABEL[section.attrs.key],
    text: all.length > REPORT_SECTION_TEXT ? `${all.slice(0, REPORT_SECTION_TEXT)}…` : all,
    evidenceIds: [...refs.evidence],
    entityIds: [...refs.entity],
    pendingSuggestions: section.content.length - accepted.length,
  };
}

/**
 * The draft copies names and values from the base, so it is outside text as
 * soon as it cites a row no person wrote, holds a suggestion or a machine
 * wrote to it.
 */
async function reportUntrusted(ctx: ToolCtx, report: Report): Promise<boolean> {
  const sections = report.doc.content.content;
  if (sections.some((s) => s.content.some((n) => n.type === "suggestion"))) return true;
  if (await anyTouchedByMachine(ctx.db, "report", [report.id])) return true;
  const refs = collectRefs(sections);
  for (const table of ["entity", "attribute", "relation", "note", "evidence"] as const) {
    if (await anyNotByPerson(ctx.db, table, [...refs[table]])) return true;
  }
  return false;
}

const reportRead = agentTool({
  name: "report_read",
  description:
    "Lê o rascunho do relatório desta sessão: cada seção com o texto aceito, as evidências e entidades que cita e quantas sugestões esperam a pessoa. Leia antes de usar report_suggest, para não repetir o que já está lá.",
  permission: "R0",
  dbPermission: "read",
  input: z.object({}),
  async run(_input, ctx): Promise<ToolOutput> {
    const report = await sessionReport(ctx);
    const sections = report.doc.content.content.map(outline);
    return {
      summary: `Relatório ${report.title}: ${sections.length} seções`,
      forModel: JSON.stringify({ reportId: report.id, title: report.title, sections }),
      untrusted: await reportUntrusted(ctx, report),
    };
  },
});

// ------------------------------------------------------------------ report_suggest

const id = z.string().min(1).max(64);

/** The cover is built from the report itself; it takes no suggestion. */
const SUGGEST_SECTIONS = SECTION_KEYS.filter((k) => k !== "cover") as [SectionKey, ...SectionKey[]];

const sentence = z.strictObject({
  text: z.string().trim().min(1).max(2000),
  evidenceIds: z.array(id).max(10).describe("evidências que sustentam a frase; vazio só em frase de ligação"),
});
const sentences = z.array(sentence).min(1).max(30);

const suggestedBlock = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("paragraph"), sentences }),
  z.strictObject({
    type: z.literal("list"),
    ordered: z.boolean(),
    items: z.array(z.strictObject({ sentences })).min(1).max(30),
  }),
  z.strictObject({
    type: z.literal("keyJudgment"),
    likelihood: z.enum(LIKELIHOODS).describe("termo de probabilidade do ICD 203"),
    confidence: z.enum(CONFIDENCES).describe("confiança na base do julgamento"),
    basis: z.array(id).min(1).max(20).describe("evidências em que o julgamento se apoia"),
    sentences: sentences.describe('o que se avalia; o app escreve antes "Avaliamos como provável que"'),
  }),
  z.strictObject({
    type: z.literal("entityCard"),
    entityId: id,
    fields: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/))
      .max(30)
      .describe("atributos a mostrar no cartão, como full_name ou location"),
  }),
  z.strictObject({
    type: z.literal("evidenceTable"),
    evidenceIds: z.array(id).min(1).max(100),
    columns: z.array(z.enum(EVIDENCE_COLUMNS)).min(1).max(EVIDENCE_COLUMNS.length),
  }),
  z.strictObject({
    type: z.literal("timeline"),
    items: z
      .array(z.strictObject({ table: z.enum(["attribute", "relation", "evidence", "entity"]), id }))
      .min(1)
      .max(100),
  }),
]);
type SuggestedBlock = z.infer<typeof suggestedBlock>;

const suggestInput = z.strictObject({
  section: z.enum(SUGGEST_SECTIONS),
  blocks: z.array(suggestedBlock).min(1).max(20),
});

/** Each sentence followed by the citations of its evidence. */
function inline(list: z.infer<typeof sentences>): InlineNode[] {
  return list.flatMap((s, i): InlineNode[] => [
    { type: "text", text: i > 0 ? ` ${s.text}` : s.text },
    ...s.evidenceIds.map(
      (evidenceId): InlineNode => ({ type: "citation", attrs: { evidenceId, evidenceSha256: null } }),
    ),
  ]);
}

function toBlock(b: SuggestedBlock): BlockNode {
  switch (b.type) {
    case "paragraph":
      return { type: "paragraph", content: inline(b.sentences) };
    case "list":
      return {
        type: b.ordered ? "orderedList" : "bulletList",
        content: b.items.map((item): ListItemNode => ({
          type: "listItem",
          content: [{ type: "paragraph", content: inline(item.sentences) }],
        })),
      };
    case "keyJudgment":
      return {
        type: "keyJudgment",
        attrs: { likelihood: b.likelihood, confidence: b.confidence, basis: b.basis },
        content: inline(b.sentences),
      };
    case "entityCard":
      return { type: "entityCard", attrs: { entityId: b.entityId, fields: b.fields } };
    case "evidenceTable":
      return { type: "evidenceTable", attrs: { evidenceIds: b.evidenceIds, columns: b.columns } };
    case "timeline":
      return { type: "timeline", attrs: { items: b.items } };
  }
}

/** Every id the blocks name must be live and of the investigation; the first that is not stops the call. */
async function assertInScope(ctx: ToolCtx, blocks: BlockNode[]): Promise<void> {
  const investigationId = sessionInvestigation(ctx);
  const refs = collectRefs(blocks);
  await evidenceInScope(ctx.db, investigationId, [...refs.evidence]);
  await entitiesInScope(ctx.db, investigationId, [...refs.entity]);
  await statementsInScope(ctx.db, investigationId, "attribute", [...refs.attribute]);
  await statementsInScope(ctx.db, investigationId, "relation", [...refs.relation]);
}

/** Appends the suggestion to the section. A save by the person in between means read again, once. */
async function append(ctx: ToolCtx, key: SectionKey, suggestion: SuggestionNode): Promise<Report> {
  for (let attempt = 0; ; attempt++) {
    const report = await sessionReport(ctx);
    const doc = structuredClone(report.doc);
    const section = doc.content.content.find((s) => s.attrs.key === key);
    if (!section) throw new Error(`O relatório não tem a seção ${SECTION_LABEL[key]}; escolha outra.`);
    section.content.push(suggestion);
    try {
      await saveDraft(ctx, report.id, parseReportDoc(doc), report.updated_at);
      return report;
    } catch (e) {
      if (!(e instanceof ConflictError) || attempt > 0) throw e;
    }
  }
}

const reportSuggest = agentTool({
  name: "report_suggest",
  description: [
    "Sugere blocos para uma seção do relatório desta sessão. Eles entram no fim da seção como sugestão, que a pessoa aceita, edita ou rejeita; o texto dela não muda.",
    "Blocos: paragraph, list, keyJudgment (julgamento com probabilidade, confiança e base), entityCard, evidenceTable e timeline. Cada frase traz as evidências que a sustentam.",
    "Só ids de evidências, entidades, atributos e relações desta investigação. Diga o que ainda é hipótese.",
  ].join(" "),
  permission: "W1",
  dbPermission: "write",
  input: suggestInput,
  async run(input, ctx): Promise<ToolOutput> {
    const blocks = input.blocks.map(toBlock);
    await assertInScope(ctx, blocks);
    const run = await mustGetRun(ctx.db, ctx.runId);
    const suggestion: SuggestionNode = {
      type: "suggestion",
      attrs: { runId: ctx.runId, createdAt: nowIso(), tainted: run.tainted },
      content: blocks,
    };
    const report = await append(ctx, input.section, suggestion);
    const label = SECTION_LABEL[input.section];
    return {
      summary: `Sugestão em ${label}: ${blocks.length} ${blocks.length === 1 ? "bloco" : "blocos"}`,
      forModel: JSON.stringify({
        reportId: report.id,
        section: input.section,
        blocks: blocks.length,
        review_state: "pending",
      }),
      untrusted: false,
    };
  },
});

export const REPORT_TOOLS: ToolDef[] = [reportRead, reportSuggest];
