/** What the person types about a new evidence, before it is written. */
import type { PickedEntity } from "@/components/domain/entity-picker";
import type { EvidenceKind } from "@/domain/model";
import type { NewEvidence } from "@/repo/evidence";
import { urlError } from "./view";

export interface EvidenceDraft {
  title: string;
  kind: EvidenceKind;
  url: string;
  tool: string;
  publishedAt: string;
  description: string;
  entities: PickedEntity[];
  investigationId: string | null;
}

/** Links a new evidence starts with. */
export interface EvidencePrefill {
  entities: PickedEntity[];
  investigationId: string | null;
}

export function newDraft(prefill: EvidencePrefill, kind: EvidenceKind, title = ""): EvidenceDraft {
  return { title, kind, url: "", tool: "", publishedAt: "", description: "", ...prefill };
}

export function draftError(d: EvidenceDraft, needsUrl: boolean): string | null {
  if (!d.title.trim()) return "Dê um título a cada evidência.";
  if (needsUrl && !d.url.trim()) return "Uma referência sem arquivo precisa da URL.";
  return urlError(d.url);
}

export function toNewEvidence(d: EvidenceDraft): NewEvidence {
  return {
    title: d.title,
    kind: d.kind,
    url: d.url,
    tool: d.tool.trim() || null,
    publishedAt: d.publishedAt || null,
    description: d.description,
    entityIds: d.entities.map((e) => e.id),
    investigationId: d.investigationId ?? undefined,
  };
}
