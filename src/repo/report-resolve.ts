/** Turns a report document into `ReportIR`: values from the database, numbered citations and the appendix. */
import type { SqlDriver } from "@/lib/db/driver";
import {
  ACCOUNT_STATUS_LABEL,
  ENTITY_TYPE_LABEL,
  entityName,
  EVIDENCE_KIND_LABEL,
  ORIGIN_LABEL,
  platformLabel,
  propLabel,
  relationLabel,
  RELIABILITY_LABEL,
  type AccountStatus,
  type Attribute,
  type Entity,
  type Note,
  type Relation,
  type StatementBase,
  type Status,
} from "@/domain/model";
import { wmnAttribution } from "@/domain/report/attribution";
import {
  CONFIDENCE_LABEL,
  EVIDENCE_COLUMN_LABEL,
  LIKELIHOOD,
  REQUIRED_SECTIONS,
  SECTION_LABEL,
  walk,
  webUrl,
  type BlockNode,
  type CitationNode,
  type EntityCardNode,
  type EvidenceColumn,
  type EvidenceTableNode,
  type InlineNode,
  type ReportDoc,
  type SectionNode,
  type StatementRef,
  type TextNode,
  type TimelineItem,
  type TimelineNode,
} from "@/domain/report/doc";
import {
  cleanText,
  formatMoment,
  plain,
  type IRBlock,
  type IRInline,
  type IRSection,
  type IRSource,
  type IRTable,
  type ReportIR,
  type TextMark,
} from "@/domain/report/ir";
import type { Origin, ReviewState } from "./core";
import { acceptedSections, loadReportData, statementKey, type ReportData, type SourcedEvidence } from "./report-data";
import { fromRun, wmnEvidence, wmnEvidenceRuns, wmnRunIds } from "./report-wmn";
import { wmnOverrides } from "./tools";

/**
 * Origin in the running text of a report, in lower case. The screens' words,
 * except where a reader of the report needs others: "Você" would mean the
 * reader, so a row the person wrote is "manual"; "importação" names where the
 * row came from, as the other origins do.
 */
export const ORIGIN_TEXT: Record<Origin, string> = {
  user: "manual",
  agent: ORIGIN_LABEL.agent.toLowerCase(),
  tool: ORIGIN_LABEL.tool.toLowerCase(),
  import: "importação",
};

/**
 * Review state in the running text of a report. Not the screens' words on
 * purpose: it follows "afirmação" and "entidade" (feminine), and "pendente de
 * revisão" reads as a state of the row, not as something the reader waits for.
 */
export const REVIEW_TEXT: Record<ReviewState, string> = {
  pending: "pendente de revisão",
  accepted: "aceita",
  rejected: "rejeitada",
};

/** What is gathered while the text is numbered. */
interface Scope {
  data: ReportData;
  /** Evidence id → n. */
  numbers: Map<string, number>;
  /** Evidence id → statements of the report that rest on it. */
  statements: Map<string, Set<string>>;
}

// ------------------------------------------------------------------ statements

/** The value as people read it. */
export function attributeValue(a: Pick<Attribute, "prop" | "value">): string {
  return a.prop === "account_status" ? (ACCOUNT_STATUS_LABEL[a.value as AccountStatus] ?? a.value) : a.value;
}

/** An account also says its platform: two accounts often share a handle. */
function nameOf(data: ReportData, id: string): string {
  const entity = data.entity.get(id);
  return entity ? entityName(entity) : "entidade não encontrada";
}

function attributeText(data: ReportData, a: Attribute): string {
  return `${nameOf(data, a.entity_id)}, ${propLabel(a.prop)}: ${attributeValue(a)}`;
}

function relationText(data: ReportData, r: Relation): string {
  const verb = r.label ?? relationLabel(r.type);
  return `${nameOf(data, r.source_id)} ${verb} ${nameOf(data, r.target_id)}`;
}

export interface StatementView {
  text: string;
  status: Status | null;
  credibility: number | null;
}

function noteStatus(note: Note): Status | null {
  return note.kind === "hypothesis" ? "hypothesis" : null;
}

export function statementView(data: ReportData, ref: StatementRef): StatementView | null {
  if (ref.table === "note") {
    const note = data.note.get(ref.id);
    if (!note) return null;
    return { text: note.title || note.body.slice(0, 120), status: noteStatus(note), credibility: null };
  }
  if (ref.table === "attribute") {
    const row = data.attribute.get(ref.id);
    return row ? { text: attributeText(data, row), status: row.status, credibility: row.credibility } : null;
  }
  const row = data.relation.get(ref.id);
  return row ? { text: relationText(data, row), status: row.status, credibility: row.credibility } : null;
}

// ------------------------------------------------------------------ citations

function refTo(scope: Scope, evidenceId: string, locator: string | null = null): IRInline {
  if (!scope.data.evidence.has(evidenceId)) return plain("[evidência não encontrada]");
  const known = scope.numbers.get(evidenceId);
  const n = known ?? scope.numbers.size + 1;
  scope.numbers.set(evidenceId, n);
  return { type: "ref", n, first: known === undefined, locator: locator ? cleanText(locator) : null };
}

function refsTo(scope: Scope, evidenceIds: string[]): IRInline[] {
  return evidenceIds.flatMap((id, i) => (i === 0 ? [refTo(scope, id)] : [plain(", "), refTo(scope, id)]));
}

function rememberStatement(scope: Scope, evidenceId: string, ref: StatementRef) {
  const keys = scope.statements.get(evidenceId) ?? new Set();
  scope.statements.set(evidenceId, keys.add(statementKey(ref)));
}

/** Evidence that supports a statement and was not deleted. */
function supportsOf(scope: Scope, ref: StatementRef): string[] {
  const ids = (scope.data.links.get(statementKey(ref)) ?? [])
    .filter((link) => link.stance === "supports" && !scope.data.evidence.get(link.evidence_id)?.deleted_at)
    .map((link) => link.evidence_id);
  return [...new Set(ids)];
}

function statementRefs(scope: Scope, ref: StatementRef): IRInline[] {
  const ids = supportsOf(scope, ref);
  for (const id of ids) rememberStatement(scope, id, ref);
  return ids.length > 0 ? refsTo(scope, ids) : [plain("sem fonte")];
}

function citation(scope: Scope, node: CitationNode): IRInline[] {
  const { evidenceId, statement, locator } = node.attrs;
  const ref = refTo(scope, evidenceId, locator ?? null);
  if (!statement) return [ref];
  rememberStatement(scope, evidenceId, statement);
  const status = statementView(scope.data, statement)?.status;
  return status ? [ref, plain(" "), { type: "status", status }] : [ref];
}

// ------------------------------------------------------------------ text

function textInline(node: TextNode): IRInline {
  const marks = node.marks ?? [];
  const link = marks.find((m) => m.type === "link");
  const kinds = marks.map((m) => m.type).filter((t): t is TextMark => t !== "link");
  return { type: "text", text: cleanText(node.text), marks: kinds, href: link ? webUrl(link.attrs.href) : null };
}

function inlines(scope: Scope, nodes: InlineNode[] | undefined): IRInline[] {
  return (nodes ?? []).flatMap((node): IRInline[] => {
    if (node.type === "text") return [textInline(node)];
    return node.type === "citation" ? citation(scope, node) : [{ type: "break" }];
  });
}

function urlInline(url: string): IRInline {
  return { type: "text", text: cleanText(url), marks: [], href: webUrl(url) };
}

// ------------------------------------------------------------------ own nodes

function period(row: StatementBase): string {
  const from = row.valid_from && formatMoment(row.valid_from);
  const to = row.valid_to && formatMoment(row.valid_to);
  if (from && to) return `${from} a ${to}`;
  if (from) return `desde ${from}`;
  return to ? `até ${to}` : `registro em ${formatMoment(row.created_at)}`;
}

function statusCell(row: StatementBase): IRInline[] {
  const notes = [
    row.confidence === null ? null : `confiança ${row.confidence}%`,
    row.credibility === null ? null : `credibilidade ${row.credibility}`,
  ].filter((v) => v !== null);
  return [{ type: "status", status: row.status }, ...(notes.length > 0 ? [plain(`, ${notes.join(", ")}`)] : [])];
}

function originCell(row: StatementBase): IRInline[] {
  return [plain(`${ORIGIN_TEXT[row.origin]}, ${REVIEW_TEXT[row.review_state]}`)];
}

/**
 * The heading of a card: the name, then what it is in one parenthesis. An
 * account says its platform there, as `entityName` would, so equal handles
 * read apart without a second parenthesis: "@ana (conta, GitHub)".
 */
function cardTitle(entity: Entity): string {
  // `entityName` adds the platform only when the label lacks it; then it is a name.
  const platform = entityName(entity) === entity.label ? null : platformLabel(String(entity.data.platform).trim());
  const review = entity.review_state === "accepted" ? null : REVIEW_TEXT[entity.review_state];
  const about = [ENTITY_TYPE_LABEL[entity.type].toLowerCase(), platform, review].filter((v) => v !== null);
  return `${entity.label} (${about.join(", ")})`;
}

function entityCard(scope: Scope, node: EntityCardNode): IRBlock[] {
  const entity = scope.data.entity.get(node.attrs.entityId);
  if (!entity) return [{ type: "paragraph", inlines: [plain("[entidade não encontrada]")] }];
  const title: IRBlock = { type: "heading", level: 1, inlines: [plain(cardTitle(entity))] };
  const rows = (scope.data.cards.get(entity.id) ?? []).filter((a) => node.attrs.fields.includes(a.prop));
  if (rows.length === 0) return [title, { type: "paragraph", inlines: [plain("Nenhum atributo aceito.")] }];
  return [
    title,
    {
      type: "table",
      headers: ["Campo", "Valor", "Status", "Data", "Origem", "Fontes"],
      widths: [3, 5, 4, 3, 3, 2],
      rows: rows.map((a) => [
        [plain(propLabel(a.prop))],
        [plain(attributeValue(a))],
        statusCell(a),
        [plain(period(a))],
        originCell(a),
        statementRefs(scope, { table: "attribute", id: a.id }),
      ]),
    },
  ];
}

export interface TimelineEvent {
  /** ISO, for the order. */
  date: string | null;
  text: string;
  status: IRInline[];
  origin: IRInline[];
  ref: { statement: StatementRef } | { evidenceId: string } | null;
}

export function timelineEvent(data: ReportData, item: TimelineItem): TimelineEvent | null {
  if (item.table === "attribute") {
    const row = data.attribute.get(item.id);
    if (!row) return null;
    const ref = { statement: { table: item.table, id: item.id } };
    const date = row.valid_from ?? (isDate(row.value) ? row.value : null);
    return { date, text: attributeText(data, row), status: statusCell(row), origin: originCell(row), ref };
  }
  if (item.table === "relation") {
    const row = data.relation.get(item.id);
    if (!row) return null;
    const ref = { statement: { table: item.table, id: item.id } };
    return { date: row.valid_from, text: relationText(data, row), status: statusCell(row), origin: originCell(row), ref };
  }
  if (item.table === "evidence") {
    const row = data.evidence.get(item.id);
    if (!row) return null;
    const date = row.published_at ?? row.collected_at;
    return { date, text: row.title, status: [], origin: [plain(ORIGIN_TEXT[row.origin])], ref: { evidenceId: row.id } };
  }
  const row = data.entity.get(item.id);
  if (!row) return null;
  const date = typeof row.data.date === "string" ? row.data.date : null;
  const origin = [plain(`${ORIGIN_TEXT[row.origin]}, ${REVIEW_TEXT[row.review_state]}`)];
  return { date, text: entityName(row), status: [], origin, ref: null };
}

function isDate(value: string): boolean {
  return /^\d{4}(-\d{2}){0,2}(T|$)/.test(value);
}

function timeline(scope: Scope, node: TimelineNode): IRBlock[] {
  const events = node.attrs.items
    .map((item) => timelineEvent(scope.data, item))
    .filter((e) => e !== null)
    // Undated items go last. Text order is date order in ISO-8601.
    .sort((a, b) => ((a.date ?? "~") < (b.date ?? "~") ? -1 : (a.date ?? "~") > (b.date ?? "~") ? 1 : 0));
  if (events.length === 0) return [];
  return [
    {
      type: "table",
      headers: ["Data", "Acontecimento", "Status", "Origem", "Fontes"],
      widths: [3, 7, 4, 3, 2],
      rows: events.map((e) => [
        [plain(e.date ? formatMoment(e.date) : "sem data")],
        [plain(e.text)],
        e.status,
        e.origin,
        eventRefs(scope, e),
      ]),
    },
  ];
}

function eventRefs(scope: Scope, event: TimelineEvent): IRInline[] {
  if (!event.ref) return [];
  return "statement" in event.ref ? statementRefs(scope, event.ref.statement) : [refTo(scope, event.ref.evidenceId)];
}

const COLUMN_WIDTH: Record<EvidenceColumn, number> = {
  ref: 2,
  title: 6,
  url: 6,
  kind: 3,
  collected_at: 3,
  source: 4,
  reliability: 4,
  sha256: 4,
};

function evidenceCell(scope: Scope, ev: SourcedEvidence, column: EvidenceColumn): IRInline[] {
  switch (column) {
    case "ref":
      return [refTo(scope, ev.id)];
    case "title":
      return [plain(ev.title)];
    case "url":
      return ev.url ? [urlInline(ev.url)] : [];
    case "kind":
      return [plain(EVIDENCE_KIND_LABEL[ev.kind])];
    case "collected_at":
      return [plain(formatMoment(ev.collected_at))];
    case "source":
      return [plain(sourceName(ev))];
    case "reliability":
      return [plain(RELIABILITY_LABEL[ev.source_reliability ?? "F"])];
    case "sha256":
      // The whole hash is in the appendix.
      return [plain(ev.sha256 ? `${ev.sha256.slice(0, 16)}…` : "sem hash")];
  }
}

function evidenceTable(scope: Scope, node: EvidenceTableNode): IRBlock[] {
  const rows = node.attrs.evidenceIds
    .map((id) => scope.data.evidence.get(id))
    .filter((ev) => ev !== undefined);
  // Without the `ref` column the evidence still has to reach the appendix.
  for (const ev of rows) if (!node.attrs.columns.includes("ref")) refTo(scope, ev.id);
  if (rows.length === 0) return [];
  const table: IRTable = {
    type: "table",
    headers: node.attrs.columns.map((c) => EVIDENCE_COLUMN_LABEL[c]),
    widths: node.attrs.columns.map((c) => COLUMN_WIDTH[c]),
    rows: rows.map((ev) => node.attrs.columns.map((c) => evidenceCell(scope, ev, c))),
  };
  return [table];
}

// ------------------------------------------------------------------ blocks

function block(scope: Scope, node: BlockNode): IRBlock[] {
  switch (node.type) {
    case "paragraph":
      return node.content?.length ? [{ type: "paragraph", inlines: inlines(scope, node.content) }] : [];
    case "heading":
      return [{ type: "heading", level: node.attrs.level, inlines: inlines(scope, node.content) }];
    case "bulletList":
    case "orderedList":
      return [
        {
          type: "list",
          ordered: node.type === "orderedList",
          start: node.type === "orderedList" ? (node.attrs?.start ?? 1) : 1,
          items: node.content.map((item) => blocks(scope, item.content)),
        },
      ];
    case "blockquote":
      return [{ type: "quote", blocks: blocks(scope, node.content) }];
    case "codeBlock":
      return [{ type: "code", text: cleanText((node.content ?? []).map((t) => t.text).join("")) }];
    case "horizontalRule":
      return [{ type: "rule" }];
    case "entityCard":
      return entityCard(scope, node);
    case "timeline":
      return timeline(scope, node);
    case "evidenceTable":
      return evidenceTable(scope, node);
    case "graphImage": {
      const caption = cleanText(node.attrs.caption);
      const alt = caption || "Grafo da investigação";
      return [{ type: "image", sha256: node.attrs.assetSha256, alt, caption }];
    }
    case "keyJudgment":
      return [
        {
          type: "judgment",
          lead: LIKELIHOOD[node.attrs.likelihood].lead,
          inlines: inlines(scope, node.content),
          confidence: CONFIDENCE_LABEL[node.attrs.confidence],
          basis: refsTo(scope, node.attrs.basis),
        },
      ];
  }
}

function blocks(scope: Scope, nodes: BlockNode[]): IRBlock[] {
  return nodes.flatMap((node) => block(scope, node));
}

function section(scope: Scope, node: SectionNode): IRSection {
  const key = node.attrs.key;
  const index = (REQUIRED_SECTIONS as readonly string[]).indexOf(key);
  return {
    key,
    number: index === -1 ? null : index + 1,
    title: SECTION_LABEL[key],
    blocks: blocks(scope, node.content as BlockNode[]),
  };
}

// ------------------------------------------------------------------ appendix

function sourceName(ev: SourcedEvidence): string {
  return ev.source_domain ?? ev.source_name ?? "fonte não informada";
}

function collectionText(ev: SourcedEvidence): string {
  const who = ev.collector === "user" ? "manual" : ev.collector.startsWith("agent") ? "agente" : "ferramenta";
  const tool = [ev.tool, ev.tool_version].filter(Boolean).join(" ");
  return tool ? `${who}, ${tool}` : who;
}

function citedStatements(scope: Scope, evidenceId: string): IRInline[] {
  const views = [...(scope.statements.get(evidenceId) ?? [])].map((key) => {
    const [table, id] = key.split(":") as [StatementRef["table"], string];
    return statementView(scope.data, { table, id });
  });
  return views
    .filter((v) => v !== null)
    .flatMap((v, i): IRInline[] => [
      ...(i > 0 ? [{ type: "break" } as const] : []),
      ...(v.status ? [{ type: "status", status: v.status } as const, plain(" ")] : []),
      plain(v.credibility === null ? v.text : `${v.text} (credibilidade ${v.credibility})`),
    ]);
}

function source(scope: Scope, evidenceId: string, n: number, wmn: ReadonlySet<string>): IRSource {
  const ev = scope.data.evidence.get(evidenceId)!;
  const fields: IRSource["fields"] = [];
  const add = (label: string, value: string) => fields.push({ label, value: [plain(value)] });
  if (ev.url) fields.push({ label: "URL", value: [urlInline(ev.url)] });
  if (ev.final_url && ev.final_url !== ev.url) fields.push({ label: "URL final", value: [urlInline(ev.final_url)] });
  add("Tipo", EVIDENCE_KIND_LABEL[ev.kind]);
  add("Coletada em", formatMoment(ev.collected_at));
  if (ev.published_at) add("Publicada em", formatMoment(ev.published_at));
  add("Fonte", `${sourceName(ev)}, confiabilidade ${RELIABILITY_LABEL[ev.source_reliability ?? "F"]}`);
  add("Coleta", collectionText(ev));
  add("Integridade", ev.sha256 ? `SHA-256 ${ev.sha256} (cópia no cofre)` : "sem hash");
  const cited = citedStatements(scope, evidenceId);
  if (cited.length > 0) fields.push({ label: "Afirmações", value: cited });
  if (wmn.has(evidenceId)) add("Dataset", "lista de sites da busca de nome de usuário (ver Atribuições): pista a verificar, não fato");
  return {
    n,
    evidenceId,
    title: cleanText(ev.title),
    footnote: cleanText(`${ev.title}. ${sourceName(ev)}. Coletada em ${formatMoment(ev.collected_at)}.`),
    fields,
  };
}

// ------------------------------------------------------------------ report

/** Rows the report shows, besides the evidence. */
function shownRows(data: ReportData): { origin: Origin; origin_ref: string | null }[] {
  return [...data.entity.values(), ...data.attribute.values(), ...data.relation.values()];
}

export interface ResolveOptions {
  reportId: string;
  /** 0 is the draft. */
  version: number;
  /** ISO-8601 UTC. */
  date: string;
}

export async function resolveReport(db: SqlDriver, doc: ReportDoc, options: ResolveOptions): Promise<ReportIR> {
  const sections = acceptedSections(doc);
  const { investigationId, title, authorLabel, tlp } = doc.meta;
  const data = await loadReportData(db, sections, investigationId);
  const [investigation] = await db.select<{ title: string }>("SELECT title FROM investigation WHERE id = ?", [
    investigationId,
  ]);
  const scope: Scope = { data, numbers: new Map(), statements: new Map() };
  const irSections = sections.map((s) => section(scope, s));

  const cited = [...scope.numbers.keys()];
  const wmn = await wmnEvidence(db, cited);
  const runs = await wmnRunIds(db);
  const wrote = shownRows(data).flatMap((row) => (fromRun(row, runs) && row.origin_ref ? [row.origin_ref] : []));
  // The attribution names the overrides each run it reaches recorded.
  const attributions =
    wmn.size > 0 || wrote.length > 0
      ? [wmnAttribution(await wmnOverrides(db, [...(await wmnEvidenceRuns(db, wmn)), ...wrote]))]
      : [];
  return {
    schemaVersion: 1,
    reportId: options.reportId,
    title: cleanText(title),
    investigation: cleanText(investigation?.title ?? ""),
    version: options.version,
    draft: options.version === 0,
    date: options.date,
    authorLabel: authorLabel ? cleanText(authorLabel) : null,
    tlp: tlp ?? null,
    sections: irSections,
    sources: cited.map((id, i) => source(scope, id, i + 1, wmn)),
    attributions,
  };
}

// ------------------------------------------------------------------ editor

export interface ReportPreview {
  data: ReportData;
  /** Evidence id → n. */
  numbers: ReadonlyMap<string, number>;
  /** Block id → what the report shows for it. */
  shown: ReadonlyMap<string, IRBlock[]>;
}

/** What the editor draws. Suggestions are numbered after the text of the report. */
export async function previewReport(db: SqlDriver, doc: ReportDoc): Promise<ReportPreview> {
  const sections = doc.content.content;
  const data = await loadReportData(db, sections, doc.meta.investigationId);
  const scope: Scope = { data, numbers: new Map(), statements: new Map() };
  for (const accepted of acceptedSections(doc)) section(scope, accepted);
  for (const node of sections.flatMap((s) => s.content)) if (node.type === "suggestion") blocks(scope, node.content);
  const shown = new Map<string, IRBlock[]>();
  walk(sections, (node) => {
    if (node.type !== "entityCard" && node.type !== "timeline" && node.type !== "evidenceTable") return;
    if (node.attrs.id) shown.set(node.attrs.id, block(scope, node));
  });
  return { data, numbers: scope.numbers, shown };
}
