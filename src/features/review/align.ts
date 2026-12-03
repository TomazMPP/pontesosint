/** Puts two records side by side: equal values on the same row, differing values of one field facing each other. */
import {
  entityName,
  platformLabel,
  propLabel,
  relationLabel,
  type Attribute,
  type EntityType,
  type Status,
} from "@/domain/model";
import type { Origin, ReviewState } from "@/repo/core";
import { normalizeHandle, normalizeText, normalizeUrl } from "@/domain/normalize";
import { attributeText } from "@/features/entities/profile/statement";
import type { MatchProfile, ProfileRelation } from "@/repo/matches";

/** The statement behind a value, when there is one. */
export interface Provenance {
  status: Status;
  confidence: number | null;
  origin: Origin;
  reviewState: ReviewState;
  date: string;
  evidenceId: string | null;
}

export interface Side {
  text: string;
  code?: boolean;
  entity?: { id: string; type: EntityType };
  evidenceId?: string;
  from?: Provenance;
}

export interface Row {
  key: string;
  label: string;
  a: Side | null;
  b: Side | null;
  equal: boolean;
}

export interface Section {
  title: string;
  rows: Row[];
}

interface Item {
  group: string;
  label: string;
  /** Two items of a group with the same key hold the same value. */
  key: string;
  side: Side;
}

/** Rows by group: first the pairs with the same key, then what is left facing each other. */
export function alignItems(xs: Item[], ys: Item[]): Row[] {
  const groups = [...new Set([...xs, ...ys].map((i) => i.group))];
  return groups.flatMap((group) => {
    const left = xs.filter((i) => i.group === group);
    const right = ys.filter((i) => i.group === group);
    const pairs: [Item | null, Item | null][] = [];
    const loose: Item[] = [];
    for (const x of left) {
      const at = right.findIndex((y) => y.key === x.key);
      if (at === -1) loose.push(x);
      else pairs.push([x, right.splice(at, 1)[0]]);
    }
    for (let i = 0; i < Math.max(loose.length, right.length); i++) pairs.push([loose[i] ?? null, right[i] ?? null]);
    return pairs.map(([x, y], i) => ({
      key: `${group}:${i}`,
      label: (x ?? y)!.label,
      a: x?.side ?? null,
      b: y?.side ?? null,
      equal: !!x && !!y && x.key === y.key,
    }));
  });
}

const NAMES = ["full_name", "alias", "display_name"];
const CODE = ["username", "platform_id", "avatar_hash", "website"];

function valueKey(a: Attribute): string {
  if (a.prop === "website") return normalizeUrl(a.value);
  if (a.prop === "username") return normalizeHandle(a.value);
  return normalizeText(a.value);
}

type Sourced = {
  id: string;
  status: Status;
  confidence: number | null;
  origin: Origin;
  review_state: ReviewState;
  created_at: string;
};

function provenance(p: MatchProfile, s: Sourced): Provenance {
  return {
    status: s.status,
    confidence: s.confidence,
    origin: s.origin,
    reviewState: s.review_state,
    date: s.created_at,
    evidenceId: p.support.get(s.id) ?? null,
  };
}

function attributeItems(p: MatchProfile, keep: (a: Attribute) => boolean): Item[] {
  return p.attributes.filter(keep).map((a) => ({
    group: a.prop,
    label: propLabel(a.prop),
    key: valueKey(a),
    side: { text: attributeText(a), code: CODE.includes(a.prop), from: provenance(p, a) },
  }));
}

function nameItems(p: MatchProfile): Item[] {
  const label: Item = {
    group: "label",
    label: "Nome do registro",
    key: normalizeText(p.entity.label),
    side: { text: p.entity.label },
  };
  return [label, ...attributeItems(p, (a) => NAMES.includes(a.prop))];
}

const isAccount = (r: ProfileRelation) => r.type === "owns_account" && r.direction === "out";

/** The other end by its on-screen name: an account says its platform, so equal handles read apart. */
const otherName = (r: ProfileRelation) =>
  entityName({ type: r.other_type, label: r.other_label, data: { platform: r.other_platform } });

function accountItems(p: MatchProfile): Item[] {
  return p.relations.filter(isAccount).map((r) => {
    const label = r.other_platform ? platformLabel(r.other_platform) : "Conta";
    return {
      group: label,
      label,
      key: r.other_id,
      side: {
        text: otherName(r),
        code: true,
        entity: { id: r.other_id, type: r.other_type },
        from: provenance(p, r),
      },
    };
  });
}

function relationItems(p: MatchProfile): Item[] {
  return p.relations
    .filter((r) => !isAccount(r))
    .map((r) => ({
      group: `${r.type}:${r.direction}`,
      label: relationLabel(r.type, r.direction === "in"),
      key: r.other_id,
      side: { text: otherName(r), entity: { id: r.other_id, type: r.other_type }, from: provenance(p, r) },
    }));
}

function evidenceItems(p: MatchProfile): Item[] {
  return p.evidence.map((e) => ({
    group: "evidence",
    label: "Ligada ao registro",
    key: e.id,
    side: { text: e.title, evidenceId: e.id },
  }));
}

/** The whole comparison, without the sections neither record fills. */
export function compareSections(a: MatchProfile, b: MatchProfile): Section[] {
  const others = (x: Attribute) => !NAMES.includes(x.prop);
  const sections: Section[] = [
    { title: "Nomes", rows: alignItems(nameItems(a), nameItems(b)) },
    { title: "Contas", rows: alignItems(accountItems(a), accountItems(b)) },
    { title: "Atributos", rows: alignItems(attributeItems(a, others), attributeItems(b, others)) },
    { title: "Relações em comum", rows: alignItems(relationItems(a), relationItems(b)).filter((r) => r.equal) },
    { title: "Evidências", rows: alignItems(evidenceItems(a), evidenceItems(b)) },
  ];
  return sections.filter((s) => s.rows.length > 0);
}
