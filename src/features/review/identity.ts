/** Words of the identity decisions: signals, tiers, reasons and outcomes. */
import {
  actorLabel,
  entityName,
  propLabel,
  relationLabel,
  type EntityType,
  type Judgement,
  type MatchTier,
} from "@/domain/model";
import type { PairEnd, PairReason, SignalStrength } from "@/repo/matches";

// The words of the signals live in the domain, where the report reads them too.
export { SIGNAL_LABEL, signalLabel, signalName } from "@/domain/signals";

export const STRENGTH_LABEL: Record<SignalStrength, string> = { strong: "Forte", medium: "Médio", weak: "Fraco" };

/** Written rule of each tier (docs/interface.md 3.5). */
export const TIER_RULE: Record<MatchTier, string> = {
  verified:
    "Ao menos um sinal forte verificado (link nos dois sentidos, mesmo ID de plataforma) e a sua confirmação.",
  probable: "Probabilidade a posteriori de 0,9 ou mais, sem evidência forte contra.",
  possible: "Entre 0,5 e 0,9, ou só sinais fracos. Um nome de usuário igual, sozinho, nunca passa daqui.",
};

/** Two people are the same person; anything else is the same record. */
export function decisionLabels(type: EntityType): Record<"positive" | "negative" | "unsure", string> {
  return type === "person"
    ? { positive: "Mesma pessoa", negative: "Pessoas diferentes", unsure: "Não sei" }
    : { positive: "Mesmo registro", negative: "Registros diferentes", unsure: "Não sei" };
}

export function judgementLabel(judgement: Judgement, type: EntityType): string {
  if (judgement === "pending") return "A decidir";
  if (judgement === "unsure") return "Inconclusivo";
  return decisionLabels(type)[judgement];
}

/** An end of a pair by its on-screen name: an account says its platform, so equal handles read apart. */
export function endLabel(end: PairEnd): string {
  const name = entityName(end);
  return end.deleted ? `${name} (excluído)` : name;
}

export function reasonText(r: PairReason): string {
  if (r.reason === "proposed") return `Proposto por: ${actorLabel(r.value)}`;
  if (r.reason === "same_label") return `Mesmo nome: ${r.value}`;
  if (r.reason === "same_selector") return `Os dois: ${relationLabel(r.prop ?? "")} ${r.value}`;
  return `Mesmo valor em ${propLabel(r.prop ?? "").toLowerCase()}: ${r.value}`;
}

const number = (n: number, digits: number) =>
  n.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Weight with its sign: "+8 bits", "−1 bit". */
export function bitsText(bits: number): string {
  const abs = Math.abs(bits);
  const sign = bits < 0 ? "−" : "+";
  return `${sign}${number(abs, Number.isInteger(abs) ? 0 : 1)} ${abs === 1 ? "bit" : "bits"}`;
}

/** Never rounds up to certainty. */
export function probabilityText(p: number): string {
  if (p > 0.99) return "mais de 0,99";
  if (p < 0.01) return "menos de 0,01";
  return number(p, 2);
}
