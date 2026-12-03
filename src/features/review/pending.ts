/** The review queue in words. */
import { ENTITY_TYPE_LABEL, NOTE_KIND_LABEL, entityName, propLabel, relationLabel } from "@/domain/model";
import { attributeText } from "@/features/entities/profile/statement";
import type { PendingItem, ReviewTarget } from "@/repo/review";

/** A piece of a sentence; `data` is what the proposer wrote, the rest is ours. */
export interface Part {
  text: string;
  data?: boolean;
}

/** Lowercase inside a sentence, except acronyms such as "URL". */
export function midSentence(label: string): string {
  return label === label.toUpperCase() ? label : label.toLowerCase();
}

export const itemKey = (t: ReviewTarget) => `${t.kind}:${t.id}`;

/** The proposal as a sentence, with the names told apart from the words around them. */
export function sentence(i: PendingItem): Part[] {
  // An account says its platform: "@ana" on GitHub and on Reddit are two records.
  const subject = i.subject ? entityName(i.subject) : "";
  const value = i.value ?? "";
  switch (i.kind) {
    case "entity":
      return [
        { text: `Cadastrar ${i.subject ? midSentence(ENTITY_TYPE_LABEL[i.subject.type]) : "registro"} ` },
        { text: subject, data: true },
      ];
    case "attribute":
      return [
        { text: `${propLabel(i.prop ?? "")} de ` },
        { text: subject, data: true },
        { text: ": " },
        { text: attributeText({ prop: i.prop ?? "", value }), data: true },
      ];
    case "relation":
      return [
        { text: subject, data: true },
        { text: ` ${relationLabel(i.prop ?? "")} ` },
        { text: i.object ? entityName(i.object) : "", data: true },
        ...(value ? [{ text: ` (${value})` }] : []),
      ];
    case "note":
      return [
        { text: `${NOTE_KIND_LABEL[i.noteKind ?? "note"]}: ` },
        value ? { text: value, data: true } : { text: "sem título" },
      ];
  }
}

export const sentenceText = (i: PendingItem) =>
  sentence(i)
    .map((p) => p.text)
    .join("");

/** Warnings about the records a statement refers to. */
export function refWarnings(i: PendingItem): string[] {
  if (i.kind === "entity") return [];
  return [i.subject, i.object].flatMap((ref) => {
    if (ref?.reviewState === "pending") return [`O registro ${entityName(ref)} também aguarda revisão`];
    if (ref?.reviewState === "rejected") return [`O registro ${entityName(ref)} foi rejeitado na revisão`];
    return [];
  });
}

export function citationText(i: Pick<PendingItem, "citations" | "contradictions">): string {
  if (i.citations === 0) return "Sem citações";
  const total = i.citations === 1 ? "1 citação" : `${i.citations} citações`;
  if (i.contradictions === 0) return total;
  return `${total}, ${i.contradictions} ${i.contradictions === 1 ? "contradiz" : "contradizem"}`;
}

/** The selection without the proposals just decided. */
export function withoutDecided(chosen: ReadonlySet<string>, decided: ReviewTarget[]): ReadonlySet<string> {
  const rest = new Set(chosen);
  for (const target of decided) rest.delete(itemKey(target));
  return rest;
}

/** What a decision did, for the status line. */
export function decisionText(count: number, state: "accepted" | "rejected"): string {
  if (count === 0) return "Nada mudou: os itens já tinham sido decididos.";
  const verb = state === "accepted" ? "aceita" : "rejeitada";
  return count === 1 ? `1 proposta ${verb}.` : `${count} propostas ${verb}s.`;
}
