/** The citation rule of reports (docs/relatorios.md, section 6). */
import type { SqlDriver } from "@/lib/db/driver";
import { entityName, type StatementBase } from "@/domain/model";
import {
  inlineText,
  NOTHING_TO_REPORT,
  REQUIRED_SECTIONS,
  SECTION_LABEL,
  walk,
  type CitationNode,
  type ParagraphNode,
  type ReportDoc,
  type ReportNode,
  type SectionKey,
  type StatementRef,
  type TimelineItem,
} from "@/domain/report/doc";
import { acceptedSections, collectRefs, loadReportData, statementKey, type ReportData } from "./report-data";
import { wmnOnlyAccounts } from "./report-wmn";

export type IssueCode =
  | "evidence_missing"
  | "evidence_deleted"
  | "statement_missing"
  | "statement_retracted"
  | "statement_rejected"
  | "hash_mismatch"
  | "judgment_without_basis"
  | "suggestion_open"
  | "section_missing"
  | "evidence_without_hash"
  | "statement_pending"
  | "evidence_outside"
  | "statement_unlinked"
  | "paragraph_without_citation"
  | "item_missing"
  | "wmn_only_account";

export interface ReportIssue {
  /** `block` stops finalizing and exporting. */
  level: "block" | "warning";
  code: IssueCode;
  message: string;
  section: SectionKey | null;
  /** Child indexes from the document root to the node. Empty for a missing section. */
  path: number[];
}

/** A report that cannot be finalized or exported yet. */
export class ReportBlockedError extends Error {
  constructor(readonly issues: ReportIssue[]) {
    const [first, ...others] = issues;
    super(others.length > 0 ? `${first.message} (e mais ${others.length})` : first.message);
  }
}

/** Sections whose paragraphs state things about people (2 to 6, 9 and 10). */
const CITED_SECTIONS: ReadonlySet<SectionKey> = new Set([
  "profile",
  "identities",
  "networks",
  "interests",
  "timeline",
  "inconsistencies",
  "unconfirmed",
]);

interface Scope {
  data: ReportData;
  /** Evidence of the investigation. */
  members: Set<string>;
  /** Where the walk is. */
  section: SectionKey;
  path: number[];
  issues: ReportIssue[];
}

function add(scope: Scope, level: ReportIssue["level"], code: IssueCode, message: string) {
  scope.issues.push({ level, code, message, section: scope.section, path: scope.path });
}

function checkEvidence(scope: Scope, evidenceId: string) {
  const ev = scope.data.evidence.get(evidenceId);
  if (!ev) return add(scope, "block", "evidence_missing", "Uma evidência citada não existe");
  const name = `"${ev.title}"`;
  if (ev.deleted_at) add(scope, "block", "evidence_deleted", `A evidência ${name} foi excluída`);
  if (!ev.sha256) add(scope, "warning", "evidence_without_hash", `A evidência ${name} não tem hash`);
  if (!scope.members.has(evidenceId)) {
    add(scope, "warning", "evidence_outside", `A evidência ${name} não está nesta investigação`);
  }
}

function checkStatement(scope: Scope, ref: StatementRef) {
  if (ref.table === "note") {
    const note = scope.data.note.get(ref.id);
    if (!note || note.deleted_at) add(scope, "block", "statement_missing", "Uma nota citada não existe mais");
    else if (note.review_state === "rejected") {
      add(scope, "block", "statement_rejected", "Uma nota citada foi rejeitada");
    } else if (note.review_state === "pending") {
      add(scope, "warning", "statement_pending", "Uma nota citada ainda não foi revisada");
    }
    return;
  }
  const row: StatementBase | undefined = scope.data[ref.table].get(ref.id);
  if (!row) add(scope, "block", "statement_missing", "Uma afirmação citada não existe mais");
  else if (row.retracted_at) add(scope, "block", "statement_retracted", "Uma afirmação citada foi retratada");
  else if (row.review_state === "rejected") {
    add(scope, "block", "statement_rejected", "Uma afirmação citada foi rejeitada");
  } else if (row.review_state === "pending") {
    add(scope, "warning", "statement_pending", "Uma afirmação citada ainda não foi revisada");
  }
}

function checkCitation(scope: Scope, { attrs }: CitationNode) {
  checkEvidence(scope, attrs.evidenceId);
  const sha256 = scope.data.evidence.get(attrs.evidenceId)?.sha256;
  if (sha256 && attrs.evidenceSha256 && sha256 !== attrs.evidenceSha256) {
    add(scope, "block", "hash_mismatch", "O hash de uma evidência não é o mesmo de quando ela foi citada");
  }
  if (!attrs.statement) return;
  checkStatement(scope, attrs.statement);
  const links = scope.data.links.get(statementKey(attrs.statement)) ?? [];
  if (!links.some((l) => l.evidence_id === attrs.evidenceId)) {
    add(scope, "warning", "statement_unlinked", "Na base, a evidência citada não está ligada a esta afirmação");
  }
}

function checkItem(scope: Scope, item: TimelineItem) {
  if (item.table === "evidence") checkEvidence(scope, item.id);
  else if (item.table !== "entity") checkStatement(scope, { table: item.table, id: item.id });
  else if (!scope.data.entity.has(item.id)) {
    add(scope, "warning", "item_missing", "Uma entidade da linha do tempo não existe mais");
  }
}

function checkParagraph(scope: Scope, node: ParagraphNode) {
  if (!CITED_SECTIONS.has(scope.section)) return;
  const text = inlineText(node.content).trim();
  if (text === "" || text === NOTHING_TO_REPORT) return;
  if (node.content?.some((n) => n.type === "citation")) return;
  add(scope, "warning", "paragraph_without_citation", "Um parágrafo não cita nenhuma evidência");
}

function checkNode(scope: Scope, node: ReportNode) {
  switch (node.type) {
    case "citation":
      return checkCitation(scope, node);
    case "paragraph":
      return checkParagraph(scope, node);
    case "timeline":
      return node.attrs.items.forEach((item) => checkItem(scope, item));
    case "evidenceTable":
      return node.attrs.evidenceIds.forEach((id) => checkEvidence(scope, id));
    case "keyJudgment":
      if (node.attrs.basis.length === 0) {
        add(scope, "block", "judgment_without_basis", "Um julgamento-chave não tem evidência de base");
      }
      return node.attrs.basis.forEach((id) => checkEvidence(scope, id));
    case "entityCard":
      if (!scope.data.entity.has(node.attrs.entityId)) {
        add(scope, "warning", "item_missing", "A entidade de um cartão não existe mais");
      }
  }
}

/** Accounts in "Identidades" that only WhatsMyName points to. */
async function checkIdentities(db: SqlDriver, scope: Scope, doc: ReportDoc) {
  const index = doc.content.content.findIndex((s) => s.attrs.key === "identities");
  if (index === -1) return;
  const refs = collectRefs([doc.content.content[index]]);
  const ids = new Set(refs.entity);
  for (const id of refs.attribute) ids.add(scope.data.attribute.get(id)?.entity_id ?? id);
  for (const id of refs.relation) {
    const row = scope.data.relation.get(id);
    if (row) ids.add(row.source_id).add(row.target_id);
  }
  scope.section = "identities";
  scope.path = [index];
  for (const id of await wmnOnlyAccounts(db, ids)) {
    const account = scope.data.entity.get(id);
    const label = account ? entityName(account) : id;
    const message = `A conta "${label}" só tem a busca de nome de usuário como base; deixe em "${SECTION_LABEL.unconfirmed}"`;
    add(scope, "warning", "wmn_only_account", message);
  }
}

/** Everything wrong with a document, in reading order. Missing sections come first. */
export async function validateReport(db: SqlDriver, doc: ReportDoc): Promise<ReportIssue[]> {
  const present = new Set(doc.content.content.map((s) => s.attrs.key));
  const missing = REQUIRED_SECTIONS.filter((key) => !present.has(key)).map((key): ReportIssue => ({
    level: "block",
    code: "section_missing",
    message: `Falta a seção "${SECTION_LABEL[key]}"`,
    section: key,
    path: [],
  }));

  const members = await db.select<{ evidence_id: string }>(
    "SELECT evidence_id FROM investigation_evidence WHERE investigation_id = ?",
    [doc.meta.investigationId],
  );
  const scope: Scope = {
    data: await loadReportData(db, acceptedSections(doc), doc.meta.investigationId),
    members: new Set(members.map((m) => m.evidence_id)),
    section: "cover",
    path: [],
    issues: [],
  };
  doc.content.content.forEach((section, s) => {
    scope.section = section.attrs.key;
    section.content.forEach((node, b) => {
      scope.path = [s, b];
      if (node.type === "suggestion") {
        add(scope, "block", "suggestion_open", "Há uma sugestão do agente sem decisão");
        return;
      }
      walk([node], (inner, path) => {
        scope.path = [s, b, ...path.slice(1)];
        checkNode(scope, inner);
      });
    });
  });
  await checkIdentities(db, scope, doc);
  return [...missing, ...scope.issues];
}

export function blockers(issues: ReportIssue[]): ReportIssue[] {
  return issues.filter((i) => i.level === "block");
}
