/** Evidence that supports, contradicts or gives context to a claim, and the action to cite more. */
import type { CitationTarget } from "@/domain/model";

export interface CitationListProps {
  targetType: CitationTarget;
  targetId: string;
}

export function CitationList(_props: CitationListProps) {
  return null;
}
