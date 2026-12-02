/** Puts what is known about an entity in order of date. Pure: no I/O, no rendering. */
import { ATTRIBUTE_PROP_MAP, type Attribute } from "@/domain/model";
import type { DatedEvidence, RelationView } from "@/repo/statements";
import { calendarDate, formatPeriod } from "./dates";
import { isLive, ofAttribute, ofRelation, type Statement } from "./statement";

export type TimelineEntry = {
  key: string;
  /** Partial ISO date that places the entry. */
  date: string;
  /** Validity in words, when it says more than the date ("desde 2019", "2019 a 2021"). */
  period: string;
} & (
  | { kind: "statement"; statement: Statement }
  | { kind: "evidence"; event: "published" | "collected"; evidence: DatedEvidence }
);

export interface Timeline {
  /** Oldest first. */
  dated: TimelineEntry[];
  undated: Statement[];
}

/** A temporal property (birth date, creation date) is dated by its own value. */
function ownDate(a: Attribute): string | null {
  return ATTRIBUTE_PROP_MAP.get(a.prop)?.temporal ? calendarDate(a.value) : null;
}

function statementEntry(s: Statement): TimelineEntry | null {
  const own = s.kind === "attribute" ? ownDate(s.row) : null;
  const from = calendarDate(s.row.valid_from);
  const to = calendarDate(s.row.valid_to);
  const date = own ?? from ?? to;
  if (!date) return null;
  return { key: `${s.kind}:${s.row.id}`, date, period: own ? "" : formatPeriod(from, to), kind: "statement", statement: s };
}

function evidenceEntries(ev: DatedEvidence): TimelineEntry[] {
  const entry = (event: "published" | "collected", value: string | null): TimelineEntry[] => {
    const date = calendarDate(value);
    return date ? [{ key: `evidence:${ev.id}:${event}`, date, period: "", kind: "evidence", event, evidence: ev }] : [];
  };
  return [...entry("published", ev.published_at), ...entry("collected", ev.collected_at)];
}

/** Retracted and rejected statements stay out: the timeline tells what still stands. */
export function buildTimeline(input: {
  attributes: Attribute[];
  relations: RelationView[];
  evidence: DatedEvidence[];
}): Timeline {
  const statements = [...input.attributes.map(ofAttribute), ...input.relations.map(ofRelation)].filter(isLive);

  const dated = input.evidence.flatMap(evidenceEntries);
  const undated: Statement[] = [];
  for (const s of statements) {
    const entry = statementEntry(s);
    if (entry) dated.push(entry);
    else undated.push(s);
  }
  // ISO text sorts by time, and "2019" comes before "2019-03".
  dated.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.key < b.key ? -1 : 1));
  return { dated, undated };
}

/** Consecutive entries of the same year, in the order given. */
export function groupByYear(entries: TimelineEntry[]): { year: string; entries: TimelineEntry[] }[] {
  const groups: { year: string; entries: TimelineEntry[] }[] = [];
  for (const e of entries) {
    const year = e.date.slice(0, 4);
    const last = groups.at(-1);
    if (last?.year === year) last.entries.push(e);
    else groups.push({ year, entries: [e] });
  }
  return groups;
}
