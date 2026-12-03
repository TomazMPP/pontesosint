/** How the approval card reads a merge request. Names and details come from the base, so they pass `visible`. */
import type { MergeCard, MergeSignal } from "@/agent/types";
import { visible } from "@/agent/visible";
import { actorLabel, MATCH_TIER_LABEL } from "@/domain/model";
import { signalName, STRENGTH_LABEL } from "@/features/review/identity";
import { MANUAL_SIGNAL } from "@/repo/matches";

type MergeTier = MergeCard["tier"];

/** Strongest first. The agent never asks for `verified`. */
const ASKABLE: MergeTier[] = ["probable", "possible"];

const isAskable = (tier: string): tier is MergeTier => (ASKABLE as string[]).includes(tier);

/** The tier asked for and the ones below it: the person may lower it, never raise it. */
export function tierOptions(asked: MergeTier): { value: MergeTier; label: string }[] {
  return ASKABLE.slice(Math.max(0, ASKABLE.indexOf(asked))).map((t) => ({ value: t, label: MATCH_TIER_LABEL[t] }));
}

/**
 * The tier the card shows: the person's edit while the request is open, then
 * the tier approved with an edit, then the one asked for.
 */
export function shownTier(card: MergeCard, edits: Record<string, string> | null, approved: unknown): string {
  if (edits?.tier) return edits.tier;
  const tier = (approved as { tier?: unknown } | null)?.tier;
  return typeof tier === "string" ? tier : card.tier;
}

/** What joins what, line by line. `tier` follows the edit of the person. */
export function mergeRows(card: MergeCard, tier: string): { label: string; value: string }[] {
  const rows = [
    { label: "Registros", value: `${card.a} e ${card.b}` },
    { label: "Responde pelo grupo", value: card.root },
    { label: "Também entram", value: card.alsoJoins.join(", ") || "Nenhum outro registro" },
    { label: "Nível", value: isAskable(tier) ? MATCH_TIER_LABEL[tier] : tier },
    { label: "Probabilidade", value: `${Math.round(card.probability * 100)}% pela regra escrita` },
    { label: "Proposta de", value: card.proposedBy ? actorLabel(card.proposedBy) : "Ninguém" },
  ];
  return rows.map((r) => ({ ...r, value: visible(r.value) }));
}

export interface SignalLine {
  strength: string;
  kind: string;
  detail: string | null;
  evidence: string | null;
}

/**
 * One signal as the card lists it, named as the review screen names it: what
 * a machine reported says so. A manual signal with no reporter, on a card made
 * before signals kept one, names nobody: it is only "Registrado".
 */
export function signalLine(s: MergeSignal, card: MergeCard): SignalLine {
  const evidence = s.evidenceId ? (card.evidence.find((e) => e.id === s.evidenceId)?.title ?? s.evidenceId) : null;
  return {
    strength: STRENGTH_LABEL[s.strength],
    kind: s.signal === MANUAL_SIGNAL && !s.reported_by ? "Registrado" : signalName(s),
    detail: s.detail === null ? null : visible(s.detail),
    evidence: evidence === null ? null : visible(evidence),
  };
}

/** Said on every merge card. */
export const MERGE_WARNING =
  "Unir não apaga nada: cada registro guarda o que tem, e a união pode ser desfeita depois. " +
  "Nome de usuário igual não prova que é a mesma pessoa.";

export const machineProposed = (card: MergeCard) => card.proposedBy?.startsWith("agent") ?? false;

/**
 * Said when the agent proposed the pair. Each signal it reported says so on
 * its line, but a computed signal may still quote what it proposed, and a
 * card made before signals kept their reporter names nobody, so only "may be"
 * holds.
 */
export const machineNote = (card: MergeCard): string | null =>
  machineProposed(card) ? "O agente propôs o par, e parte do texto dos sinais pode ser dele." : null;
