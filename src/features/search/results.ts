/** Groups, counts and words of the search results. Pure functions. */
import type { SearchHit, SearchKind } from "@/repo/search";

/** Order of the groups on screen. */
const KINDS: SearchKind[] = ["entity", "attribute", "relation", "evidence", "note", "investigation"];

export const KIND_PLURAL: Record<SearchKind, string> = {
  entity: "Entidades",
  attribute: "Atributos",
  relation: "Relações",
  evidence: "Evidências",
  note: "Notas",
  investigation: "Investigações",
};

export interface HitGroup {
  kind: SearchKind;
  hits: SearchHit[];
}

/** Hits by kind, each group in the order of relevance. */
export function groupHits(hits: SearchHit[]): HitGroup[] {
  return KINDS.map((kind) => ({ kind, hits: hits.filter((h) => h.kind === kind) })).filter((g) => g.hits.length > 0);
}

/** Terms under three characters never reach the substring index. */
export function hasShortTerm(q: string): boolean {
  return q
    .trim()
    .split(/\s+/)
    .some((term) => term.length > 0 && [...term].length < 3);
}

export function countText(shown: number): string {
  return shown === 1 ? "1 resultado" : `${shown} resultados`;
}
