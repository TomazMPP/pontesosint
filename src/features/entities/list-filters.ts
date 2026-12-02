/** Filters of the entity lists, kept in the URL so that going back restores them. */
import type { EntityType } from "@/domain/model";
import type { ReviewState } from "@/repo/core";

export interface ListFilters {
  q: string;
  type: EntityType | null;
  /** An investigation, or `GLOBAL`. Null: the active investigation. */
  scope: string | null;
  review: ReviewState | null;
  tag: string | null;
  deleted: boolean;
}

/** The scope of the whole base, even with an investigation open. */
export const GLOBAL = "global";

export const REVIEW_STATES: readonly ReviewState[] = ["pending", "accepted", "rejected"];

const oneOf = <T extends string>(value: string | null, options: readonly T[]): T | null =>
  options.find((o) => o === value) ?? null;

/** `types` are the ones the list offers; anything else in the URL is ignored. */
export function readFilters(params: URLSearchParams, types: readonly EntityType[]): ListFilters {
  return {
    q: params.get("q") ?? "",
    type: oneOf(params.get("type"), types),
    scope: params.get("scope") || null,
    review: oneOf(params.get("review"), REVIEW_STATES),
    tag: params.get("tag") || null,
    deleted: params.get("deleted") === "1",
  };
}

/** The URL with the changed filters. Other params stay, and empty filters leave it. */
export function withFilters(params: URLSearchParams, patch: Partial<ListFilters>): URLSearchParams {
  const next = new URLSearchParams(params);
  const put = (key: string, value: string | null) => (value ? next.set(key, value) : next.delete(key));
  if (patch.q !== undefined) put("q", patch.q);
  if (patch.type !== undefined) put("type", patch.type);
  if (patch.scope !== undefined) put("scope", patch.scope);
  if (patch.review !== undefined) put("review", patch.review);
  if (patch.tag !== undefined) put("tag", patch.tag);
  if (patch.deleted !== undefined) put("deleted", patch.deleted ? "1" : null);
  return next;
}

/**
 * The investigation the list shows, or null for the whole base. One that is not
 * in `ids`, because it was deleted or never existed, is not a place to look in.
 */
export function scopeOf(scope: string | null, activeId: string | null, ids: readonly string[]): string | null {
  return ids.find((id) => id === (scope ?? activeId)) ?? null;
}

/** Every filter off. The scope stays: it says where to look, not what to leave out. */
export const CLEARED: Partial<ListFilters> = { q: "", type: null, review: null, tag: null, deleted: false };

export const isFiltered = (f: ListFilters) => !!(f.q.trim() || f.type || f.review || f.tag || f.deleted);
