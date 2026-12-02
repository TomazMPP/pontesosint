/** Nothing becomes a fact without the person seeing what speaks for and against it. */
import { confirmAction } from "@/lib/confirm";
import { db } from "@/lib/db";
import { citationsFor, type CitationView } from "@/repo/evidence";
import { factReminder, statementText, type Statement, type StatementDraft } from "./statement";

export const liveCitations = (citations: CitationView[]) => citations.filter((c) => !c.evidence_deleted_at);

export async function confirmPromotion(s: Statement): Promise<boolean> {
  const citations = liveCitations(await citationsFor(db, s.kind, [s.row.id]));
  return confirmAction("Promover a fato", factReminder(statementText(s), citations), "Promover");
}

export async function confirmNewFact(text: string, draft: StatementDraft): Promise<boolean> {
  const citations = draft.evidence.map((e) => ({ stance: "supports" as const, evidence_title: e.title }));
  return confirmAction("Registrar como fato", factReminder(text, citations), "Registrar fato");
}
