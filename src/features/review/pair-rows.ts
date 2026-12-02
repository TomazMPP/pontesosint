/** Rows of the pair lists: the two records and why they are there. */
import { MATCH_TIER_LABEL } from "@/domain/model";
import { formatDate } from "@/lib/utils";
import type { CandidatePair, JudgementView, PairEnd } from "@/repo/matches";
import { judgementLabel, reasonText } from "./identity";

export interface PairRow {
  key: string;
  a: PairEnd;
  b: PairEnd;
  lines: string[];
}

/** Pairs the person already looked at and left open go last. */
export function candidateRows(pairs: CandidatePair[]): PairRow[] {
  const unsure = (p: CandidatePair) => Number(p.judgement?.judgement === "unsure");
  return [...pairs]
    .sort((x, y) => unsure(x) - unsure(y))
    .map(({ key, a, b, reasons, judgement }) => ({
      key,
      a,
      b,
      lines: [
        ...(judgement?.judgement === "unsure" ? [judgementLabel("unsure", a.type)] : []),
        ...reasons.map(reasonText),
      ],
    }));
}

export function judgementRows(judgements: JudgementView[]): PairRow[] {
  return judgements.map((j) => ({
    key: `${j.a_id}:${j.b_id}`,
    a: j.a,
    b: j.b,
    lines: [
      [
        judgementLabel(j.judgement, j.a.type),
        j.tier && MATCH_TIER_LABEL[j.tier],
        j.decided_at && formatDate(j.decided_at),
      ]
        .filter(Boolean)
        .join(" · "),
    ],
  }));
}
