/** Canonical in-app locations for records, shared by palette, search and agent. */
import type { SearchHit } from "@/repo/search";

export const entityHref = (id: string) => `/entity/${id}`;
export const investigationHref = (id: string) => `/investigations/${id}`;
export const evidenceHref = (id: string) => `/evidence?id=${encodeURIComponent(id)}`;
export const toolRunHref = (id: string) => `/tools?run=${encodeURIComponent(id)}`;
export const canvasHref = (id: string) => `/canvas/${id}`;
export const reportHref = (id: string) => `/reports/${id}`;

const noteAt = (href: string, id: string) => `${href}?tab=notes&note=${id}`;

/** Where a hit opens; null for a note that belongs to no record, which only has details. */
export function hitHref(hit: SearchHit): string | null {
  switch (hit.kind) {
    case "entity":
      return entityHref(hit.refId);
    case "attribute":
    case "relation":
      return hit.parentId && entityHref(hit.parentId);
    case "evidence":
      return evidenceHref(hit.refId);
    case "note":
      if (hit.parentId) return noteAt(investigationHref(hit.parentId), hit.refId);
      return hit.noteEntityId && noteAt(entityHref(hit.noteEntityId), hit.refId);
    case "investigation":
      return investigationHref(hit.refId);
  }
}
