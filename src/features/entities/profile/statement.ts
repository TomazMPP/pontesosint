/** Attributes and relations seen as one kind of thing, plus the draft behind their forms. */
import {
  ACCOUNT_STATUS_LABEL,
  ATTRIBUTE_PROP_MAP,
  ATTRIBUTE_PROPS,
  entityName,
  propLabel,
  RELATION_TYPES,
  relationLabel,
  type AccountStatus,
  type Attribute,
  type EntityType,
  type RelationTypeDef,
  type Status,
} from "@/domain/model";
import { quote } from "@/lib/confirm";
import type { CitationView } from "@/repo/evidence";
import type { RelationView, StatementInput } from "@/repo/statements";
import type { PickedEvidence } from "@/components/domain/evidence-picker";
import { calendarDate, formatPartial, parseDateInput } from "./dates";

export type Statement = { kind: "attribute"; row: Attribute } | { kind: "relation"; row: RelationView };

export const ofAttribute = (row: Attribute): Statement => ({ kind: "attribute", row });
export const ofRelation = (row: RelationView): Statement => ({ kind: "relation", row });

/** Still stands: neither retracted nor rejected in review. */
export const isLive = (s: Statement) => !s.row.retracted_at && s.row.review_state !== "rejected";

/** What the statement is about: the property or how the relation reads from this entity. */
export function statementLabel(s: Statement): string {
  return s.kind === "attribute" ? propLabel(s.row.prop) : relationLabel(s.row.type, s.row.direction === "in");
}

export function accountStatusLabel(value: string): string {
  return ACCOUNT_STATUS_LABEL[value as AccountStatus] ?? value;
}

export function attributeText(a: Pick<Attribute, "prop" | "value">): string {
  if (a.prop === "account_status") return accountStatusLabel(a.value);
  return ATTRIBUTE_PROP_MAP.get(a.prop)?.temporal ? formatPartial(a.value) : a.value;
}

/** The entity at the other end of a relation, by its on-screen name: an account says its platform. */
export function otherName(r: Pick<RelationView, "other_type" | "other_label" | "other_platform">): string {
  return entityName({ type: r.other_type, label: r.other_label, data: { platform: r.other_platform } });
}

/** The statement in words, for confirmations. */
export function statementText(s: Statement): string {
  return s.kind === "attribute"
    ? `${statementLabel(s)}: ${attributeText(s.row)}`
    : `${statementLabel(s)} ${otherName(s.row)}`;
}

/** Why the person believes it, kept with the other qualifiers. */
export function rationaleOf(qualifiers: Record<string, unknown>): string {
  return typeof qualifiers.rationale === "string" ? qualifiers.rationale : "";
}

export function withRationale(qualifiers: Record<string, unknown>, rationale: string): Record<string, unknown> {
  const { rationale: _old, ...rest } = qualifiers;
  return rationale.trim() ? { ...rest, rationale: rationale.trim() } : rest;
}

// ------------------------------------------------------------------ evidence

export function countStances(citations: Pick<CitationView, "stance">[]) {
  return {
    supports: citations.filter((c) => c.stance === "supports").length,
    contradicts: citations.filter((c) => c.stance === "contradicts").length,
  };
}

/** Evidence titles the reminder names for each stance; the count says how many there are. */
const NAMED_TITLES = 5;
/** Most characters the reminder quotes of each evidence title. */
const TITLE_MAX = 150;

/**
 * Reminder shown before something becomes a fact: what speaks for and against
 * it. The reminder comes first and every quoted value is cut, so a long
 * statement or title cannot push the evidence against out of the dialog.
 */
export function factReminder(text: string, citations: Pick<CitationView, "stance" | "evidence_title">[]): string {
  const line = (label: string, stance: CitationView["stance"]) => {
    const titles = citations.filter((c) => c.stance === stance).map((c) => `“${quote(c.evidence_title, TITLE_MAX)}”`);
    if (titles.length === 0) return `${label}: nenhuma`;
    const more = titles.length > NAMED_TITLES ? ` e mais ${titles.length - NAMED_TITLES}` : "";
    return `${label}: ${titles.length} (${titles.slice(0, NAMED_TITLES).join("; ")}${more})`;
  };
  return [
    "Um fato é verificado por você com evidência. A decisão fica no histórico.",
    "",
    `Afirmação: “${quote(text)}”`,
    line("Evidências contra", "contradicts"),
    line("Evidências a favor", "supports"),
  ].join("\n");
}

// ------------------------------------------------------------------ vocabularies

export function propsFor(type: EntityType) {
  return ATTRIBUTE_PROPS.filter((p) => !p.types || p.types.includes(type));
}

export type Direction = "out" | "in";

/** Relation types an entity of this type may have on the given side, with that other end if it is known. */
export function relationTypesFor(type: EntityType, direction: Direction, otherType?: EntityType): RelationTypeDef[] {
  return RELATION_TYPES.filter((r) => {
    const [own, other] = direction === "out" ? [r.from, r.to] : [r.to, r.from];
    return (!own || own.includes(type)) && (!other || !otherType || other.includes(otherType));
  });
}

// ------------------------------------------------------------------ drafts

/** Fields attributes and relations have in common, as typed in the form. */
export interface StatementDraft {
  status: Status;
  /** Empty means the person did not say. */
  confidence: string;
  credibility: string;
  validFrom: string;
  validTo: string;
  investigationId: string | null;
  evidence: PickedEvidence[];
  rationale: string;
}

export function newDraft(investigationId: string | null): StatementDraft {
  return {
    status: "claim",
    confidence: "",
    credibility: "",
    validFrom: "",
    validTo: "",
    investigationId,
    evidence: [],
    rationale: "",
  };
}

/** A stored date the way the form accepts it back. */
export function typedDate(value: string | null): string {
  return value ? formatPartial(calendarDate(value) ?? value) : "";
}

export function draftOf({ row }: Statement): StatementDraft {
  return {
    status: row.status,
    confidence: row.confidence == null ? "" : String(row.confidence),
    credibility: row.credibility == null ? "" : String(row.credibility),
    validFrom: typedDate(row.valid_from),
    validTo: typedDate(row.valid_to),
    investigationId: row.investigation_id,
    evidence: [],
    rationale: rationaleOf(row.qualifiers),
  };
}

export type DraftErrors = Partial<Record<"confidence" | "validFrom" | "validTo", string>>;

export const DATE_HINT = "Use AAAA, MM/AAAA ou DD/MM/AAAA.";

export function draftErrors(d: StatementDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (d.confidence.trim() && !/^(100|\d{1,2})$/.test(d.confidence.trim())) errors.confidence = "De 0 a 100.";
  for (const field of ["validFrom", "validTo"] as const) {
    if (d[field].trim() && !parseDateInput(d[field])) errors[field] = DATE_HINT;
  }
  if (!errors.validFrom && !errors.validTo) {
    const from = parseDateInput(d.validFrom);
    const to = parseDateInput(d.validTo);
    if (from && to && endsBefore(to, from)) errors.validTo = "O fim vem antes do início.";
  }
  return errors;
}

/** Compares only what both dates say: "2019" does not end before "2019-03". */
function endsBefore(to: string, from: string): boolean {
  const n = Math.min(to.length, from.length);
  return to.slice(0, n) < from.slice(0, n);
}

/** Draft to repository input. `qualifiers` are the ones to keep besides the rationale. */
export function draftInput(d: StatementDraft, qualifiers: Record<string, unknown> = {}): StatementInput {
  return {
    status: d.status,
    confidence: d.confidence.trim() ? Number(d.confidence) : null,
    credibility: d.credibility ? Number(d.credibility) : null,
    validFrom: parseDateInput(d.validFrom),
    validTo: parseDateInput(d.validTo),
    investigationId: d.investigationId,
    qualifiers: withRationale(qualifiers, d.rationale),
    evidenceIds: d.evidence.map((e) => e.id),
  };
}

/** What an edit changes. An untouched date keeps the precision it was stored with. */
export function draftPatch(d: StatementDraft, initial: StatementDraft, qualifiers: Record<string, unknown>) {
  const { evidenceIds: _cited, ...input } = draftInput(d, qualifiers);
  return {
    ...input,
    validFrom: d.validFrom === initial.validFrom ? undefined : input.validFrom,
    validTo: d.validTo === initial.validTo ? undefined : input.validTo,
  };
}
