/**
 * The first document of a report: the ten sections filled with what the
 * investigation already has. It states nothing new: no judgment is written for
 * the author, and what nobody confirmed goes to "Pontos não confirmados".
 */
import type { SqlDriver } from "@/lib/db/driver";
import {
  ATTRIBUTE_PROP_MAP,
  entityName,
  JUDGEMENT_LABEL,
  MATCH_TIER_LABEL,
  propLabel,
  relationLabel,
  type Attribute,
  type Entity,
  type Judgement,
  type MatchTier,
  type MemberRole,
  type Note,
  type Relation,
  type StatementBase,
  type Stance,
} from "@/domain/model";
import {
  NOTHING_TO_REPORT,
  SECTION_KEYS,
  type BlockNode,
  type CitationNode,
  type InlineNode,
  type ListItemNode,
  type ReportDoc,
  type SectionKey,
  type StatementRef,
  type TimelineItem,
} from "@/domain/report/doc";
import { formatMoment } from "@/domain/report/ir";
import { signalName } from "@/domain/signals";
import { mustGet, type Actor } from "./core";
import { parseEntity } from "./entities";
import { signalReporters } from "./matches";
import { listNotes } from "./notes";
import { marks } from "./report-data";
import { attributeValue } from "./report-resolve";
import { wmnOnlyAccounts } from "./report-wmn";

/** Props with one true value at a time: two values are a contradiction. */
const SINGLE_VALUED = new Set([
  "full_name",
  "birth_date",
  "created_on",
  "platform_id",
  "event_date",
  "account_status",
  "registrar",
]);

const IDENTITY_RELATIONS = new Set(["owns_account", "uses_email"]);
const INTEREST_PROPS = new Set(["interest", "bio"]);

// ------------------------------------------------------------------ reading

interface Link {
  target_type: "attribute" | "relation" | "entity";
  target_id: string;
  stance: Stance;
  evidence_id: string;
  sha256: string | null;
  source_id: string | null;
  source: string | null;
  collected_at: string;
}

interface Match {
  id: string;
  a_id: string;
  b_id: string;
  judgement: Judgement;
  tier: MatchTier | null;
}

interface Signal {
  id: string;
  judgement_id: string;
  signal: string;
  direction: "for" | "against";
  detail: string | null;
  evidence_id: string | null;
  sha256: string | null;
  /** Who wrote it down, from the audit; absent when the audit does not say. */
  reported_by?: Actor;
}

interface Base {
  investigation: { id: string; title: string; purpose: string | null };
  entities: Map<string, Entity>;
  subjects: Entity[];
  members: Set<string>;
  attributes: Attribute[];
  relations: Relation[];
  links: Link[];
  matches: Match[];
  signals: Signal[];
  notes: Note[];
  wmnOnly: Set<string>;
  collection: { total: number; first: string | null; last: string | null };
  runs: { tool: string; total: number }[];
}

async function readEntities(db: SqlDriver, ids: Iterable<string>): Promise<Map<string, Entity>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select<Record<string, unknown>>(
    `SELECT * FROM entity WHERE deleted_at IS NULL AND review_state <> 'rejected' AND id IN (${marks(unique)})`,
    unique,
  );
  return new Map(rows.map(parseEntity).map((e) => [e.id, e]));
}

async function readLinks(db: SqlDriver, ids: string[]): Promise<Link[]> {
  if (ids.length === 0) return [];
  return db.select<Link>(
    `SELECT c.target_type, c.target_id, c.stance, ev.id AS evidence_id, ev.sha256, ev.source_id, ev.collected_at,
            coalesce(s.domain, s.name) AS source
     FROM citation c JOIN evidence ev ON ev.id = c.evidence_id LEFT JOIN source s ON s.id = ev.source_id
     WHERE ev.deleted_at IS NULL AND c.target_type IN ('attribute', 'relation', 'entity')
       AND c.target_id IN (${marks(ids)})
     ORDER BY c.created_at, c.id`,
    ids,
  );
}

async function readMatches(db: SqlDriver, ids: string[]): Promise<{ matches: Match[]; signals: Signal[] }> {
  if (ids.length === 0) return { matches: [], signals: [] };
  const matches = await db.select<Match>(
    `SELECT id, a_id, b_id, judgement, tier FROM match_judgement
     WHERE deleted_at IS NULL AND (a_id IN (${marks(ids)}) OR b_id IN (${marks(ids)})) ORDER BY created_at, id`,
    [...ids, ...ids],
  );
  if (matches.length === 0) return { matches, signals: [] };
  const judgementIds = matches.map((m) => m.id);
  const [signals, reporters] = await Promise.all([
    db.select<Signal>(
      `SELECT ms.id, ms.judgement_id, ms.signal, ms.direction, ms.detail, ev.id AS evidence_id, ev.sha256
       FROM match_signal ms LEFT JOIN evidence ev ON ev.id = ms.evidence_id AND ev.deleted_at IS NULL
       WHERE ms.judgement_id IN (${marks(judgementIds)}) ORDER BY abs(ms.weight) DESC, ms.id`,
      judgementIds,
    ),
    signalReporters(db, judgementIds),
  ]);
  return {
    matches,
    signals: signals.map((s) => {
      const by = reporters.get(s.id);
      return by ? { ...s, reported_by: by } : s;
    }),
  };
}

async function readBase(db: SqlDriver, investigationId: string): Promise<Base> {
  const investigation = await mustGet<Base["investigation"]>(db, "investigation", investigationId);
  const roles = await db.select<{ entity_id: string; role: MemberRole }>(
    "SELECT entity_id, role FROM investigation_entity WHERE investigation_id = ? ORDER BY added_at, entity_id",
    [investigationId],
  );
  const memberIds = roles.map((r) => r.entity_id);
  const inScope = "retracted_at IS NULL AND review_state <> 'rejected' AND (investigation_id IS NULL OR investigation_id = ?)";
  const attributes =
    memberIds.length === 0
      ? []
      : await db.select<Attribute>(
          `SELECT * FROM attribute WHERE ${inScope} AND entity_id IN (${marks(memberIds)}) ORDER BY created_at, id`,
          [investigationId, ...memberIds],
        );
  const relations =
    memberIds.length === 0
      ? []
      : await db.select<Relation>(
          `SELECT * FROM relation WHERE ${inScope}
             AND (source_id IN (${marks(memberIds)}) OR target_id IN (${marks(memberIds)})) ORDER BY created_at, id`,
          [investigationId, ...memberIds, ...memberIds],
        );
  const found = await db.select<{ entity_id: string }>(
    `SELECT DISTINCT r.entity_id FROM tool_result r JOIN tool_run t ON t.id = r.run_id
     WHERE t.investigation_id = ? AND r.entity_id IS NOT NULL AND r.triage <> 'dismissed' ORDER BY r.entity_id`,
    [investigationId],
  );
  const { matches, signals } = await readMatches(db, memberIds);
  const entities = await readEntities(db, [
    ...memberIds,
    ...relations.flatMap((r) => [r.source_id, r.target_id]),
    ...found.map((f) => f.entity_id),
    ...matches.flatMap((m) => [m.a_id, m.b_id]),
  ]);
  const [collection] = await db.select<Base["collection"]>(
    `SELECT count(*) AS total, min(ev.collected_at) AS first, max(ev.collected_at) AS last
     FROM investigation_evidence ie JOIN evidence ev ON ev.id = ie.evidence_id
     WHERE ie.investigation_id = ? AND ev.deleted_at IS NULL`,
    [investigationId],
  );
  const known = (id: string) => entities.has(id);
  return {
    investigation,
    entities,
    subjects: roles.filter((r) => r.role === "subject").flatMap((r) => entities.get(r.entity_id) ?? []),
    members: new Set(memberIds),
    attributes: attributes.filter((a) => known(a.entity_id)),
    relations: relations.filter((r) => known(r.source_id) && known(r.target_id)),
    links: await readLinks(db, [...attributes, ...relations, ...found.map((f) => ({ id: f.entity_id }))].map((r) => r.id)),
    matches: matches.filter((m) => known(m.a_id) && known(m.b_id)),
    signals,
    notes: await listNotes(db, { investigationId, kind: "hypothesis" }),
    wmnOnly: await wmnOnlyAccounts(db, entities.keys()),
    collection,
    runs: await db.select<Base["runs"][number]>(
      `SELECT tool, count(*) AS total FROM tool_run WHERE investigation_id = ? GROUP BY tool ORDER BY tool`,
      [investigationId],
    ),
  };
}

// ------------------------------------------------------------------ writing

function text(value: string): InlineNode {
  return { type: "text", text: value };
}

function paragraph(...content: InlineNode[]): BlockNode {
  return { type: "paragraph", content };
}

function list(items: InlineNode[][]): BlockNode[] {
  if (items.length === 0) return [];
  const content = items.map((item): ListItemNode => ({ type: "listItem", content: [paragraph(...item)] }));
  return [{ type: "bulletList", content }];
}

function subheading(title: string): BlockNode {
  return { type: "heading", attrs: { level: 1 }, content: [text(title)] };
}

function group(title: string, items: InlineNode[][]): BlockNode[] {
  return items.length > 0 ? [subheading(title), ...list(items)] : [];
}

function citation(
  evidence: { evidence_id: string; sha256: string | null },
  statement: StatementRef | null = null,
): InlineNode {
  const attrs: CitationNode["attrs"] = { evidenceId: evidence.evidence_id, evidenceSha256: evidence.sha256 };
  return { type: "citation", attrs: statement ? { ...attrs, statement } : attrs };
}

function spaced(citations: InlineNode[]): InlineNode[] {
  return citations.flatMap((c) => [text(" "), c]);
}

function linksOf(base: Base, ref: StatementRef, stance: Stance): Link[] {
  return base.links.filter((l) => l.target_type === ref.table && l.target_id === ref.id && l.stance === stance);
}

function citations(base: Base, ref: StatementRef, stance: Stance = "supports"): InlineNode[] {
  return spaced(linksOf(base, ref, stance).map((l) => citation(l, ref)));
}

/** An account also says its platform: two accounts often share a handle. */
function name(base: Base, id: string): string {
  const entity = base.entities.get(id);
  return entity ? entityName(entity) : "entidade não encontrada";
}

interface Statement {
  ref: StatementRef;
  row: StatementBase;
  text: string;
}

/**
 * An attribute as a clause, so that each status can lead into it ("inferimos
 * que Ana se interessa por..."). The noun the article agrees with is the
 * property's, never the person's, so nothing guesses anyone's gender.
 */
export const ATTRIBUTE_CLAUSE: Record<string, (who: string, value: string) => string> = {
  full_name: (who, v) => `o nome completo de ${who} é ${v}`,
  alias: (who, v) => `${who} usa o apelido ${v}`,
  birth_date: (who, v) => `a data de nascimento de ${who} é ${v}`,
  nationality: (who, v) => `a nacionalidade de ${who} é ${v}`,
  location: (who, v) => `a localização de ${who} é ${v}`,
  occupation: (who, v) => `a ocupação de ${who} é ${v}`,
  employer: (who, v) => `o empregador de ${who} é ${v}`,
  education: (who, v) => `a formação de ${who} inclui ${v}`,
  language: (who, v) => `${who} usa o idioma ${v}`,
  interest: (who, v) => `${who} se interessa por ${v}`,
  bio: (who, v) => `a bio de ${who} diz ${v}`,
  username: (who, v) => `o nome de usuário de ${who} é ${v}`,
  display_name: (who, v) => `o nome de exibição de ${who} é ${v}`,
  platform_id: (who, v) => `o ID de ${who} na plataforma é ${v}`,
  created_on: (who, v) => `a data de criação de ${who} é ${v}`,
  account_status: (who, v) => `a situação de ${who} é ${v}`,
  website: (who, v) => `o site ${v} é de ${who}`,
  avatar_hash: (who, v) => `o hash do avatar de ${who} é ${v}`,
  description: (who, v) => `a descrição de ${who} é ${v}`,
  event_date: (who, v) => `a data de ${who} é ${v}`,
  address: (who, v) => `o endereço de ${who} é ${v}`,
  registrar: (who, v) => `o registrador de ${who} é ${v}`,
};

function attributeStatement(base: Base, a: Attribute): Statement {
  const [who, value] = [name(base, a.entity_id), `"${attributeValue(a)}"`];
  const clause = ATTRIBUTE_CLAUSE[a.prop];
  const text = clause ? clause(who, value) : `o atributo ${propLabel(a.prop).toLowerCase()} de ${who} é ${value}`;
  return { ref: { table: "attribute", id: a.id }, row: a, text };
}

function relationStatement(base: Base, r: Relation): Statement {
  const verb = r.label ?? relationLabel(r.type);
  const sentence = `${name(base, r.source_id)} ${verb} ${name(base, r.target_id)}`;
  return { ref: { table: "relation", id: r.id }, row: r, text: sentence };
}

/** The wording each status asks for (docs/relatorios.md, section 3). */
function sentence(base: Base, s: Statement): InlineNode[] {
  const sources = [...new Set(linksOf(base, s.ref, "supports").flatMap((l) => l.source ?? []))];
  const lead = {
    fact: "",
    claim: `segundo ${sources.length > 0 ? sources.join(", ") : "fonte não informada"}, `,
    inference: "inferimos que ",
    hypothesis: "hipótese: ",
  }[s.row.status];
  const all = `${lead}${s.text}.`;
  return [text(all.charAt(0).toUpperCase() + all.slice(1)), ...citations(base, s.ref)];
}

/** Ready for the body of the report: accepted, and not a hypothesis. */
function settled(row: StatementBase): boolean {
  return row.review_state === "accepted" && row.status !== "hypothesis";
}

// ------------------------------------------------------------------ sections

function scopeSection(base: Base): BlockNode[] {
  const { purpose } = base.investigation;
  const { total, first, last } = base.collection;
  const [from, to] = [first && formatMoment(first), last && formatMoment(last)];
  // One evidence, or several collected in the same minute, have a moment and not a span.
  const collected = total === 1 ? "coletada" : "coletadas";
  const period = !from || !to ? "" : from === to ? `, ${collected} em ${from}` : `, coletadas de ${from} a ${to}`;
  const runs = base.runs.map((r) => {
    const tool = r.tool === "wmn" ? "busca de nome de usuário" : r.tool;
    return `${tool}, ${r.total} ${r.total === 1 ? "execução" : "execuções"}`;
  });
  return [
    paragraph(text(purpose ? `Finalidade: ${purpose}` : "A finalidade não foi registrada na investigação.")),
    paragraph(text(`Material: ${total} ${total === 1 ? "evidência" : "evidências"} na investigação${period}.`)),
    paragraph(text(runs.length > 0 ? `Ferramentas: ${runs.join("; ")}.` : "Nenhuma ferramenta de coleta foi usada.")),
    paragraph(
      text(
        "Limites: só material público ou fornecido por quem investiga. Nomes de usuário iguais não provam que é a " +
          "mesma pessoa. O status de cada afirmação é o registrado na base na data deste relatório.",
      ),
    ),
  ];
}

function summarySection(base: Base): BlockNode[] {
  const who = base.subjects.map(entityName).join(", ");
  const about = who ? ` sobre ${who}` : "";
  return [paragraph(text(`Este relatório reúne o que a investigação "${base.investigation.title}" registrou${about}.`))];
}

function profileSection(base: Base): BlockNode[] {
  return base.subjects.map((subject): BlockNode => {
    const props = base.attributes
      .filter((a) => a.entity_id === subject.id && settled(a) && !INTEREST_PROPS.has(a.prop))
      .map((a) => a.prop);
    return { type: "entityCard", attrs: { entityId: subject.id, fields: [...new Set(props)] } };
  });
}

/**
 * The name of a signal mid-sentence, as the review names it (`signalName`):
 * "mesmo avatar", and what a machine reported nobody checked, so the name says
 * so ("relatado pelo agente", not the "manual" it is stored as).
 */
function signalText(s: Signal): string {
  const name = signalName(s);
  // An acronym ("IDs de plataforma diferentes") keeps its case.
  return /^\p{Lu}{2}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);
}

function signalItem(title: string, s: Signal): InlineNode[] {
  const detail = s.detail ? `: ${s.detail}` : "";
  const evidence = s.evidence_id ? [citation({ evidence_id: s.evidence_id, sha256: s.sha256 })] : [];
  return [text(`${title}, ${signalText(s)}${detail}.`), ...spaced(evidence)];
}

function matchItems(base: Base, m: Match): InlineNode[][] {
  const level = m.tier ? `, nível: ${MATCH_TIER_LABEL[m.tier].toLowerCase()}` : "";
  const pair = `${name(base, m.a_id)} e ${name(base, m.b_id)}`;
  const signals = base.signals.filter((s) => s.judgement_id === m.id);
  return [
    [text(`${pair}: ${JUDGEMENT_LABEL[m.judgement].toLowerCase()}${level}.`)],
    ...signals.filter((s) => s.direction === "for").map((s) => signalItem("A favor", s)),
    ...signals.filter((s) => s.direction === "against").map((s) => signalItem("Contra", s)),
  ];
}

function identitiesSection(base: Base): BlockNode[] {
  const subjects = new Set(base.subjects.map((s) => s.id));
  const relations = base.relations.filter(
    (r) => settled(r) && IDENTITY_RELATIONS.has(r.type) && subjects.has(r.source_id) && !base.wmnOnly.has(r.target_id),
  );
  const aliases = base.attributes.filter((a) => settled(a) && a.prop === "alias" && subjects.has(a.entity_id));
  const statements = [
    ...relations.map((r) => relationStatement(base, r)),
    ...aliases.map((a) => attributeStatement(base, a)),
  ];
  const matches = base.matches.filter((m) => !base.wmnOnly.has(m.a_id) && !base.wmnOnly.has(m.b_id));
  return [
    ...list(statements.map((s) => sentence(base, s))),
    ...group("Comparações de identidade", matches.flatMap((m) => matchItems(base, m))),
  ];
}

function networksSection(base: Base): BlockNode[] {
  const social = (id: string) => ["person", "organization"].includes(base.entities.get(id)?.type ?? "");
  const relations = base.relations.filter(
    (r) => settled(r) && !IDENTITY_RELATIONS.has(r.type) && social(r.source_id) && social(r.target_id),
  );
  return list(relations.map((r) => sentence(base, relationStatement(base, r))));
}

function interestsSection(base: Base): BlockNode[] {
  const subjects = new Set(base.subjects.map((s) => s.id));
  const rows = base.attributes.filter((a) => settled(a) && INTEREST_PROPS.has(a.prop) && subjects.has(a.entity_id));
  return list(rows.map((a) => sentence(base, attributeStatement(base, a))));
}

function timelineSection(base: Base): BlockNode[] {
  const dated = (a: Attribute) => a.valid_from !== null || ATTRIBUTE_PROP_MAP.get(a.prop)?.temporal === true;
  const items: TimelineItem[] = [
    ...base.attributes
      .filter((a) => settled(a) && dated(a) && !base.wmnOnly.has(a.entity_id))
      .map((a) => ({ table: "attribute" as const, id: a.id })),
    ...base.relations
      .filter((r) => settled(r) && r.valid_from !== null && !base.wmnOnly.has(r.target_id))
      .map((r) => ({ table: "relation" as const, id: r.id })),
    ...[...base.entities.values()]
      .filter((e) => e.type === "event" && base.members.has(e.id) && e.review_state === "accepted")
      .map((e) => ({ table: "entity" as const, id: e.id })),
  ];
  return items.length > 0 ? [{ type: "timeline", attrs: { items } }] : [];
}

/** The evidence the sections above rest on. */
function evidenceSection(base: Base): BlockNode[] {
  const statements = new Set([...base.attributes, ...base.relations].filter(settled).map((r) => r.id));
  const ids = new Set(
    base.links.filter((l) => l.stance === "supports" && statements.has(l.target_id)).map((l) => l.evidence_id),
  );
  if (ids.size === 0) return [];
  return [
    {
      type: "evidenceTable",
      attrs: { evidenceIds: [...ids], columns: ["ref", "title", "kind", "collected_at", "source", "reliability"] },
    },
  ];
}

function conflictingValues(base: Base): InlineNode[][] {
  const groups = new Map<string, Attribute[]>();
  for (const a of base.attributes) {
    if (!SINGLE_VALUED.has(a.prop) || a.rank === "deprecated") continue;
    const key = `${a.entity_id}:${a.prop}`;
    groups.set(key, [...(groups.get(key) ?? []), a]);
  }
  return [...groups.values()]
    .filter((rows) => new Set(rows.map((a) => a.value_norm ?? a.value)).size > 1)
    .map((rows) => [
      text(`${name(base, rows[0].entity_id)} tem valores diferentes para ${propLabel(rows[0].prop).toLowerCase()}:`),
      ...rows.flatMap((a, i) => [
        text(`${i > 0 ? ";" : ""} "${attributeValue(a)}"`),
        ...citations(base, { table: "attribute", id: a.id }),
      ]),
    ]);
}

function inconsistenciesSection(base: Base): BlockNode[] {
  const statements = [
    ...base.attributes.map((a) => attributeStatement(base, a)),
    ...base.relations.map((r) => relationStatement(base, r)),
  ];
  const contradicted = statements.filter((s) => linksOf(base, s.ref, "contradicts").length > 0);
  const against = base.signals.filter((s) => s.direction === "against");
  const pairOf = (s: Signal) => base.matches.find((m) => m.id === s.judgement_id);
  return list([
    ...contradicted.map((s) => [
      text(`Há evidência contra a afirmação: ${s.text}.`),
      ...citations(base, s.ref, "contradicts"),
    ]),
    ...conflictingValues(base),
    ...against.flatMap((s) => {
      const match = pairOf(s);
      return match ? [signalItem(`Sinal contra ${name(base, match.a_id)} e ${name(base, match.b_id)}`, s)] : [];
    }),
    ...base.notes
      .filter((n) => n.hypothesis_state === "refuted" && n.review_state === "accepted")
      .map((n) => [text(`Hipótese refutada: ${noteTitle(n)}`)]),
  ]);
}

function noteTitle(note: Note): string {
  return note.title?.trim() || note.body.trim().slice(0, 300) || "sem título";
}

/** Sources that do not depend on each other, as far as the database knows. */
function sourceCount(base: Base, ref: StatementRef): number {
  return new Set(linksOf(base, ref, "supports").map((l) => l.source_id ?? l.evidence_id)).size;
}

function wmnItems(base: Base): InlineNode[][] {
  return [...base.wmnOnly].map((id) => {
    const account = base.entities.get(id)!;
    const statements = base.attributes.filter((a) => a.entity_id === id).map((a) => a.id);
    const links = base.links.filter((l) => l.stance === "supports" && (statements.includes(l.target_id) || l.target_id === id));
    const unique = [...new Map(links.map((l) => [l.evidence_id, l])).values()];
    return [
      text(`Conta ${entityName(account)}: a única base é a busca de nome de usuário. É uma pista a verificar, não um fato.`),
      ...spaced(unique.map((l) => citation(l))),
    ];
  });
}

function unconfirmedSection(base: Base): BlockNode[] {
  const statements = [
    ...base.attributes.filter((a) => !base.wmnOnly.has(a.entity_id)).map((a) => attributeStatement(base, a)),
    ...base.relations
      .filter((r) => !base.wmnOnly.has(r.source_id) && !base.wmnOnly.has(r.target_id))
      .map((r) => relationStatement(base, r)),
  ];
  const accepted = statements.filter((s) => s.row.review_state === "accepted");
  const pending = statements.filter((s) => s.row.review_state === "pending");
  const alone = accepted.filter((s) => s.row.status === "claim" && sourceCount(base, s.ref) < 2);
  const open = base.notes.filter((n) => n.hypothesis_state === "open" && n.review_state === "accepted");
  return [
    ...group("Hipóteses", [
      ...accepted.filter((s) => s.row.status === "hypothesis").map((s) => sentence(base, s)),
      ...open.map((n) => [text(`Hipótese em aberto: ${noteTitle(n)}`)]),
    ]),
    ...group("Alegações sem corroboração", alone.map((s) => sentence(base, s))),
    ...group(
      "Itens ainda não revisados",
      pending.map((s) => sentence(base, s)),
    ),
    ...group("Contas achadas só pela busca de nome de usuário", wmnItems(base)),
  ];
}

const SECTIONS: Record<SectionKey, (base: Base) => BlockNode[]> = {
  // The cover prints the title, the version, the date and the marking by itself.
  cover: () => [],
  scope: scopeSection,
  summary: summarySection,
  profile: profileSection,
  identities: identitiesSection,
  networks: networksSection,
  interests: interestsSection,
  timeline: timelineSection,
  // The image comes from a canvas, so a person inserts it.
  graph: () => [],
  evidence: evidenceSection,
  inconsistencies: inconsistenciesSection,
  unconfirmed: unconfirmedSection,
};

export async function buildInitialDoc(db: SqlDriver, investigationId: string, title: string): Promise<ReportDoc> {
  const base = await readBase(db, investigationId);
  return {
    schemaVersion: 1,
    meta: { title, investigationId },
    content: {
      type: "doc",
      content: SECTION_KEYS.map((key) => {
        const content = SECTIONS[key](base);
        const empty = content.length === 0 && key !== "cover";
        return { type: "section", attrs: { key }, content: empty ? [paragraph(text(NOTHING_TO_REPORT))] : content };
      }),
    },
  };
}
