/** Canonical in-app locations for records, shared by palette, search and agent. */
import type { SearchHit } from "@/repo/search";

export const entityHref = (id: string) => `/entity/${id}`;
export const investigationHref = (id: string) => `/investigations/${id}`;
export const evidenceHref = (id: string) => `/evidence?id=${encodeURIComponent(id)}`;
export const toolRunHref = (id: string) => `/tools?run=${encodeURIComponent(id)}`;
export const canvasHref = (id: string) => `/canvas/${id}`;
export const reportHref = (id: string) => `/reports/${id}`;

export function hitHref(hit: SearchHit): string {
  switch (hit.kind) {
    case "entity":
      return entityHref(hit.refId);
    case "attribute":
    case "relation":
      return hit.parentId ? entityHref(hit.parentId) : `/search?q=${encodeURIComponent(hit.title)}`;
    case "evidence":
      return evidenceHref(hit.refId);
    case "note":
      return hit.parentId ? `${investigationHref(hit.parentId)}?tab=notes&note=${hit.refId}` : `/search?q=${encodeURIComponent(hit.title)}`;
    case "investigation":
      return investigationHref(hit.refId);
  }
}
