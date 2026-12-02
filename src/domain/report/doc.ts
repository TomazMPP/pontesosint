/**
 * The report document: ProseMirror-style JSON inside a versioned envelope,
 * kept in `report.doc`. Nodes hold references; names, URLs and dates are read
 * from the database when the report is shown or exported.
 */
import { z } from "zod";

// ------------------------------------------------------------------ vocabularies

/** The ten sections every report has, in order. */
export const REQUIRED_SECTIONS = [
  "summary",
  "profile",
  "identities",
  "networks",
  "interests",
  "timeline",
  "graph",
  "evidence",
  "inconsistencies",
  "unconfirmed",
] as const;
export const SECTION_KEYS = ["cover", "scope", ...REQUIRED_SECTIONS] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTION_LABEL: Record<SectionKey, string> = {
  cover: "Capa",
  scope: "Escopo e método",
  summary: "Sumário executivo",
  profile: "Perfil",
  identities: "Identidades",
  networks: "Redes",
  interests: "Interesses",
  timeline: "Linha do tempo",
  graph: "Grafo",
  evidence: "Evidências principais",
  inconsistencies: "Inconsistências",
  unconfirmed: "Pontos não confirmados",
};

/** What a section without content says. */
export const NOTHING_TO_REPORT = "Nada a relatar.";

/** The seven likelihood terms of ICD 203. The Portuguese wording is ours. */
export const LIKELIHOODS = [
  "almost_no_chance",
  "very_unlikely",
  "unlikely",
  "roughly_even",
  "likely",
  "very_likely",
  "almost_certain",
] as const;
export type Likelihood = (typeof LIKELIHOODS)[number];

/** `lead` opens the judgment and is followed by "que" and the text. */
export const LIKELIHOOD: Record<Likelihood, { term: string; range: string; lead: string }> = {
  almost_no_chance: {
    term: "quase nenhuma chance",
    range: "01 a 05%",
    lead: "Avaliamos que há quase nenhuma chance (01 a 05%) de que",
  },
  very_unlikely: { term: "muito improvável", range: "05 a 20%", lead: "Avaliamos como muito improvável (05 a 20%) que" },
  unlikely: { term: "improvável", range: "20 a 45%", lead: "Avaliamos como improvável (20 a 45%) que" },
  roughly_even: {
    term: "chances praticamente iguais",
    range: "45 a 55%",
    lead: "Avaliamos que há chances praticamente iguais (45 a 55%) de que",
  },
  likely: { term: "provável", range: "55 a 80%", lead: "Avaliamos como provável (55 a 80%) que" },
  very_likely: { term: "muito provável", range: "80 a 95%", lead: "Avaliamos como muito provável (80 a 95%) que" },
  almost_certain: { term: "quase certo", range: "95 a 99%", lead: "Avaliamos como quase certo (95 a 99%) que" },
};

export const CONFIDENCES = ["high", "moderate", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];
export const CONFIDENCE_LABEL: Record<Confidence, string> = { high: "alta", moderate: "moderada", low: "baixa" };

/** Traffic Light Protocol 2.0 (FIRST). */
export const TLP_MARKS = ["TLP:CLEAR", "TLP:GREEN", "TLP:AMBER", "TLP:AMBER+STRICT", "TLP:RED"] as const;
export type Tlp = (typeof TLP_MARKS)[number];

export const EVIDENCE_COLUMNS = [
  "ref",
  "title",
  "url",
  "kind",
  "collected_at",
  "source",
  "reliability",
  "sha256",
] as const;
export type EvidenceColumn = (typeof EVIDENCE_COLUMNS)[number];
export const EVIDENCE_COLUMN_LABEL: Record<EvidenceColumn, string> = {
  ref: "Ref.",
  title: "Título",
  url: "URL",
  kind: "Tipo",
  collected_at: "Coletada em",
  source: "Fonte",
  reliability: "Confiabilidade",
  sha256: "SHA-256",
};

// ------------------------------------------------------------------ nodes

export interface StatementRef {
  table: "attribute" | "relation" | "note";
  id: string;
}

export interface TimelineItem {
  table: "attribute" | "relation" | "evidence" | "entity";
  id: string;
}

export type Mark =
  | { type: "bold" | "italic" | "strike" | "underline" | "code" }
  | { type: "link"; attrs: { href: string } };

export interface TextNode {
  type: "text";
  text: string;
  marks?: Mark[];
}

export interface CitationNode {
  type: "citation";
  attrs: {
    evidenceId: string;
    /** The statement of the database this passage reproduces. */
    statement?: StatementRef | null;
    /** citation.id, when the link already exists in the database. */
    citationId?: string | null;
    /** Page, selector or time. */
    locator?: string | null;
    /** Copied when the citation was inserted. */
    evidenceSha256: string | null;
  };
}

export interface HardBreakNode {
  type: "hardBreak";
}

export type InlineNode = TextNode | CitationNode | HardBreakNode;

interface BlockAttrs {
  id?: string | null;
}
export interface ParagraphNode {
  type: "paragraph";
  attrs?: BlockAttrs;
  content?: InlineNode[];
}
export interface HeadingNode {
  type: "heading";
  attrs: BlockAttrs & { level: number };
  content?: InlineNode[];
}
export interface ListItemNode {
  type: "listItem";
  attrs?: BlockAttrs;
  content: BlockNode[];
}
export interface BulletListNode {
  type: "bulletList";
  attrs?: BlockAttrs;
  content: ListItemNode[];
}
export interface OrderedListNode {
  type: "orderedList";
  attrs?: BlockAttrs & { start?: number };
  content: ListItemNode[];
}
export interface BlockquoteNode {
  type: "blockquote";
  attrs?: BlockAttrs;
  content: BlockNode[];
}
export interface CodeBlockNode {
  type: "codeBlock";
  attrs?: BlockAttrs;
  content?: TextNode[];
}
export interface RuleNode {
  type: "horizontalRule";
  attrs?: BlockAttrs;
}
export interface EntityCardNode {
  type: "entityCard";
  /** `fields` are attribute props. */
  attrs: BlockAttrs & { entityId: string; fields: string[] };
}
export interface TimelineNode {
  type: "timeline";
  attrs: BlockAttrs & { items: TimelineItem[] };
}
export interface GraphImageNode {
  type: "graphImage";
  attrs: BlockAttrs & {
    canvasId: string;
    viewport: { x: number; y: number; zoom: number };
    /** PNG in the vault. */
    assetSha256: string;
    caption: string;
  };
}
export interface EvidenceTableNode {
  type: "evidenceTable";
  attrs: BlockAttrs & { evidenceIds: string[]; columns: EvidenceColumn[] };
}
export interface KeyJudgmentNode {
  type: "keyJudgment";
  attrs: BlockAttrs & { likelihood: Likelihood; confidence: Confidence; basis: string[] };
  content?: InlineNode[];
}

export type BlockNode =
  | ParagraphNode
  | HeadingNode
  | BulletListNode
  | OrderedListNode
  | BlockquoteNode
  | CodeBlockNode
  | RuleNode
  | EntityCardNode
  | TimelineNode
  | GraphImageNode
  | EvidenceTableNode
  | KeyJudgmentNode;

/** Blocks the agent proposes. They are not part of the text until accepted. */
export interface SuggestionNode {
  type: "suggestion";
  attrs: BlockAttrs & { runId: string; createdAt: string; tainted: boolean };
  content: BlockNode[];
}

export interface SectionNode {
  type: "section";
  attrs: BlockAttrs & { key: SectionKey };
  content: (BlockNode | SuggestionNode)[];
}

export interface ReportDoc {
  schemaVersion: 1;
  meta: {
    title: string;
    investigationId: string;
    /** Free text chosen by the person. Never filled in by the app. */
    authorLabel?: string;
    tlp?: Tlp;
  };
  content: { type: "doc"; content: SectionNode[] };
}

// ------------------------------------------------------------------ schemas

/** Longest address that is still a link (Typst refuses longer ones). */
const MAX_URL = 8000;

/** Normalized URL, or `null` when it is not plain http(s). */
export function webUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    const web = url.protocol === "http:" || url.protocol === "https:";
    return web && url.href.length <= MAX_URL ? url.href : null;
  } catch {
    return null;
  }
}

const id = z.string().min(1).max(64);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const blockId = { id: z.string().max(64).nullish() };
const noAttrs = z.object(blockId).optional();

const mark = z.discriminatedUnion("type", [
  z.object({ type: z.enum(["bold", "italic", "strike", "underline", "code"]) }),
  z.object({
    type: z.literal("link"),
    attrs: z.object({ href: z.string().max(2048).refine((h) => webUrl(h) !== null, "só links http ou https") }),
  }),
]);

const text = z.object({ type: z.literal("text"), text: z.string().min(1), marks: z.array(mark).optional() });

const inline = z.discriminatedUnion("type", [
  text,
  z.object({ type: z.literal("hardBreak") }),
  z.object({
    type: z.literal("citation"),
    attrs: z.object({
      evidenceId: id,
      statement: z.object({ table: z.enum(["attribute", "relation", "note"]), id }).nullish(),
      citationId: id.nullish(),
      locator: z.string().max(200).nullish(),
      evidenceSha256: sha256.nullable(),
    }),
  }),
]);
const inlines = z.array(inline).optional();

const blocks: z.ZodType<BlockNode[]> = z.lazy(() => z.array(block).min(1));
const listItems = z.array(z.object({ type: z.literal("listItem"), attrs: noAttrs, content: blocks })).min(1);

const block: z.ZodType<BlockNode> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("paragraph"), attrs: noAttrs, content: inlines }),
  z.object({
    type: z.literal("heading"),
    attrs: z.object({ ...blockId, level: z.number().int().min(1).max(6) }),
    content: inlines,
  }),
  z.object({ type: z.literal("bulletList"), attrs: noAttrs, content: listItems }),
  z.object({
    type: z.literal("orderedList"),
    attrs: z.object({ ...blockId, start: z.number().int().min(0).max(1_000_000).optional() }).optional(),
    content: listItems,
  }),
  z.object({ type: z.literal("blockquote"), attrs: noAttrs, content: blocks }),
  z.object({ type: z.literal("codeBlock"), attrs: noAttrs, content: z.array(text).optional() }),
  z.object({ type: z.literal("horizontalRule"), attrs: noAttrs }),
  z.object({
    type: z.literal("entityCard"),
    attrs: z.object({ ...blockId, entityId: id, fields: z.array(z.string().max(64)).max(200) }),
  }),
  z.object({
    type: z.literal("timeline"),
    attrs: z.object({
      ...blockId,
      items: z.array(z.object({ table: z.enum(["attribute", "relation", "evidence", "entity"]), id })).max(1000),
    }),
  }),
  z.object({
    type: z.literal("graphImage"),
    attrs: z.object({
      ...blockId,
      canvasId: id,
      viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number() }),
      assetSha256: sha256,
      caption: z.string().max(2000),
    }),
  }),
  z.object({
    type: z.literal("evidenceTable"),
    attrs: z.object({
      ...blockId,
      evidenceIds: z.array(id).max(1000),
      columns: z.array(z.enum(EVIDENCE_COLUMNS)).min(1),
    }),
  }),
  z.object({
    type: z.literal("keyJudgment"),
    attrs: z.object({
      ...blockId,
      likelihood: z.enum(LIKELIHOODS),
      confidence: z.enum(CONFIDENCES),
      basis: z.array(id).max(200),
    }),
    content: inlines,
  }),
]);

const suggestion = z.object({
  type: z.literal("suggestion"),
  attrs: z.object({ ...blockId, runId: id, createdAt: z.string().max(40), tainted: z.boolean() }),
  content: blocks,
});

const reportDoc = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({
    title: z.string().trim().min(1).max(300),
    investigationId: id,
    authorLabel: z.string().max(300).optional(),
    tlp: z.enum(TLP_MARKS).optional(),
  }),
  content: z.object({
    type: z.literal("doc"),
    content: z
      .array(
        z.object({
          type: z.literal("section"),
          attrs: z.object({ ...blockId, key: z.enum(SECTION_KEYS) }),
          content: z.array(z.union([suggestion, block])),
        }),
      )
      .refine(
        (sections) => sections.every((s, i) => i === 0 || sectionIndex(s.attrs.key) > sectionIndex(sections[i - 1].attrs.key)),
        "seções repetidas ou fora de ordem",
      ),
  }),
});

function sectionIndex(key: SectionKey): number {
  return SECTION_KEYS.indexOf(key);
}

/** Deeper than any real text; keeps recursion over the tree safe. */
const MAX_DEPTH = 20;

function tooDeep(value: unknown, left: number): boolean {
  if (typeof value !== "object" || value === null) return false;
  if (left === 0) return true;
  const children = (value as { content?: unknown }).content;
  return Array.isArray(children) && children.some((c) => tooDeep(c, left - 1));
}

/** Validates a document read from the database or about to be written to it. */
export function parseReportDoc(value: unknown): ReportDoc {
  const { schemaVersion, content } = (value ?? {}) as { schemaVersion?: unknown; content?: unknown };
  if (schemaVersion !== 1) throw new Error("O documento do relatório tem uma versão que este app não conhece");
  if (tooDeep(content, MAX_DEPTH)) throw new Error("O documento do relatório tem níveis demais");
  const parsed = reportDoc.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new Error(`Documento de relatório inválido em ${issue.path.join(".") || "raiz"}: ${issue.message}`);
}

/** One node that came from outside, or `null` when a report cannot hold it. */
export function parseNode(value: unknown): InlineNode | BlockNode | null {
  const parsed = z.union([inline, block]).safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ------------------------------------------------------------------ walking

export type ReportNode = SectionNode | SuggestionNode | BlockNode | ListItemNode | InlineNode;

/** Depth-first, in reading order. `path` holds child indexes from the document root. */
export function walk(
  nodes: readonly ReportNode[],
  visit: (node: ReportNode, path: number[]) => void,
  path: number[] = [],
): void {
  nodes.forEach((node, i) => {
    const here = [...path, i];
    visit(node, here);
    if ("content" in node && node.content) walk(node.content, visit, here);
  });
}

/** Plain text of a run of inline nodes. Citations have none. */
export function inlineText(nodes: readonly InlineNode[] | undefined): string {
  return (nodes ?? []).map((n) => (n.type === "text" ? n.text : n.type === "hardBreak" ? " " : "")).join("");
}
