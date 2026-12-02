import { HYPOTHESIS_STATE_LABEL, NOTE_KIND_LABEL, type HypothesisState, type NoteKind } from "@/domain/model";
import type { SelectOption } from "@/components/ui/select";

export const NOTE_KIND_PLURAL: Record<NoteKind, string> = {
  note: "Notas",
  observation: "Observações",
  hypothesis: "Hipóteses",
  conclusion: "Conclusões",
};

/** What each kind is for, shown while there is none. */
export const NOTE_KIND_HINT: Record<NoteKind, string> = {
  note: "Notas guardam o que você quer lembrar, ligado a entidades e evidências.",
  observation: "Observações registram o que foi visto, sem interpretar.",
  hypothesis: "Hipóteses guardam explicações a testar, com estado e confiança. Elas não viram fato sozinhas.",
  conclusion: "Conclusões registram o que você decidiu a partir das evidências.",
};

export const HYPOTHESIS_OPTIONS = Object.entries(HYPOTHESIS_STATE_LABEL).map(([value, label]) => ({
  value,
  label,
})) as SelectOption<HypothesisState>[];

export const noteKindOptions = (kinds: readonly NoteKind[]): SelectOption<NoteKind>[] =>
  kinds.map((value) => ({ value, label: NOTE_KIND_LABEL[value] }));
