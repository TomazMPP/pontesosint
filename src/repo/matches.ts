/**
 * Identity resolution. A merge is a judgement about a pair of records, never
 * a rewrite: it only recalculates `entity.canonical_id`, the cached root of
 * the group, so undoing it puts everything back. Machines may propose a pair;
 * only a person decides.
 */
import type { SqlDriver, SqlParam, Statement } from "@/lib/db/driver";
import { nowIso } from "@/lib/utils";
import { normalizeHandle, normalizePlatform, normalizeText, normalizeUrl } from "@/domain/normalize";
import {
  entityName,
  MATCH_TIERS,
  platformLabel,
  type Attribute,
  type Entity,
  type EntityType,
  type Judgement,
  type MatchTier,
  type Relation,
  type Status,
} from "@/domain/model";
import { accountId, comparable, resolvePlatformId, type PlatformId as SchemedId } from "@/domain/platform-id";
import { MANUAL_SIGNAL } from "@/domain/signals";
import {
  assertHuman,
  auditStmt,
  commit,
  deleteStmt,
  insertStmt,
  isMachine,
  mustGet,
  nameData,
  newId,
  one,
  parseJson,
  PermissionError,
  platformSql,
  updateStmt,
  type Actor,
  type Ctx,
  type NameData,
  type Values,
} from "./core";
import { parseEntity } from "./entities";
import { aboutParams, EVIDENCE_ABOUT } from "./evidence";
import { findDuplicateCandidates, type DuplicateGroup } from "./search";

export const MATCH_TABLES = ["match_judgement", "match_signal", "entity"];
/** Everything a comparison of two records reads. */
export const PAIR_TABLES = [...MATCH_TABLES, "attribute", "relation", "citation", "evidence", "evidence_entity"];

// ------------------------------------------------------------------ signals

export const SIGNAL_STRENGTHS = ["strong", "medium", "weak"] as const;
export type SignalStrength = (typeof SIGNAL_STRENGTHS)[number];

/** Bits (log2 of the likelihood ratio) of each strength; against counts negative. */
const STRENGTH_BITS: Record<SignalStrength, number> = { strong: 8, medium: 4, weak: 1 };

// The kind of a signal written by hand; its words live in the domain with the others.
export { MANUAL_SIGNAL };

/**
 * Kinds that only the comparison of two records produces. A report of one
 * of them by hand is stored as a manual signal. Each has its label in the
 * domain, which a test checks.
 */
export const COMPUTED_SIGNALS: ReadonlySet<string> = new Set([
  "same_platform_id",
  "shared_verified_link",
  "shared_link",
  "mutual_link",
  "one_way_link",
  "same_avatar",
  "same_website",
  "same_name",
  "same_username",
  "birth_conflict",
  "location_conflict",
  "different_platform",
  "different_platform_id",
]);

export interface Signal {
  signal: string;
  direction: "for" | "against";
  /** Bits, signed: negative when against. */
  weight: number;
  detail: string | null;
  evidence_id: string | null;
  /**
   * Who wrote it down, read from the audit; not a column. Absent on what the
   * comparison computes. A machine's report is unverified, and says so.
   */
  reported_by?: Actor;
}

export interface StoredSignal extends Signal {
  id: string;
  judgement_id: string;
}

function makeSignal(
  signal: string,
  direction: Signal["direction"],
  strength: SignalStrength,
  detail: string | null,
  evidenceId: string | null = null,
): Signal {
  const bits = STRENGTH_BITS[strength];
  return { signal, direction, weight: direction === "for" ? bits : -bits, detail, evidence_id: evidenceId };
}

/** A username is weak evidence whatever weight was recorded for it. */
export function signalStrength(s: Pick<Signal, "signal" | "weight">): SignalStrength {
  if (/username/i.test(s.signal)) return "weak";
  const bits = Math.abs(s.weight);
  if (bits >= STRENGTH_BITS.strong) return "strong";
  return bits >= STRENGTH_BITS.medium ? "medium" : "weak";
}

/** The weight that counts: never more than its strength allows. */
export function signalBits(s: Pick<Signal, "signal" | "weight">): number {
  const limit = STRENGTH_BITS[signalStrength(s)];
  return Math.max(-limit, Math.min(limit, s.weight));
}

export interface Assessment {
  /** Sum of the weights, starting from even odds. */
  bits: number;
  /** 2^bits / (1 + 2^bits). */
  probability: number;
  /** Tiers the written rule allows, strongest first. */
  allowed: MatchTier[];
  suggested: MatchTier;
}

/**
 * The written rule of the tiers (docs/interface.md 3.5). Verified needs a
 * strong signal; probable needs 0.9 or more, with something beyond weak
 * signals and nothing strong against; possible is always open.
 */
export function assess(signals: Signal[]): Assessment {
  const bits = signals.reduce((sum, s) => sum + signalBits(s), 0);
  const probability = 2 ** bits / (1 + 2 ** bits);
  const supporting = signals.filter((s) => s.direction === "for").map(signalStrength);
  const strongAgainst = signals.some((s) => s.direction === "against" && signalStrength(s) === "strong");
  const verified = supporting.includes("strong");
  const probable = !strongAgainst && probability >= 0.9 && (verified || supporting.includes("medium"));
  const allowed = MATCH_TIERS.filter((t) => t === "possible" || (t === "probable" ? probable : verified));
  const suggested = probable ? (verified ? "verified" : "probable") : "possible";
  return { bits, probability, allowed, suggested };
}

// ------------------------------------------------------------------ profiles

export interface ProfileRelation extends Relation {
  other_id: string;
  other_label: string;
  other_type: EntityType;
  /** Platform of the other end, when it is an account. */
  other_platform: string | null;
  direction: "out" | "in";
}

export interface ProfileEvidence {
  id: string;
  title: string;
  collected_at: string;
}

/** What the comparison knows about one record. Retracted and rejected rows stay out. */
export interface MatchProfile {
  entity: Entity;
  attributes: Attribute[];
  relations: ProfileRelation[];
  /** Accounts the record owns, or the record itself when it is an account. */
  accounts: Entity[];
  /** Accounts the record owns only by hypothesis: what they show stays weak. */
  guessed: Set<string>;
  /** Links between accounts and records, from this side outwards. */
  links: { source_id: string; target_id: string; status: Status; id: string }[];
  evidence: ProfileEvidence[];
  /** First evidence that supports each statement, by statement id. */
  support: Map<string, string>;
}

function marks(list: unknown[]): string {
  return list.map(() => "?").join(", ");
}

async function loadProfile(db: SqlDriver, entity: Entity): Promise<MatchProfile> {
  const id = entity.id;
  const [attributes, relations, accountRows, evidence] = await Promise.all([
    db.select<Omit<Attribute, "qualifiers"> & { qualifiers: string }>(
      `SELECT * FROM attribute WHERE entity_id = ? AND retracted_at IS NULL AND review_state <> 'rejected'
       ORDER BY prop, CASE rank WHEN 'preferred' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at`,
      [id],
    ),
    db.select<Omit<ProfileRelation, "qualifiers"> & { qualifiers: string }>(
      `SELECT r.*, o.id AS other_id, o.label AS other_label, o.type AS other_type,
              json_extract(o.data, '$.platform') AS other_platform,
              CASE WHEN r.source_id = ? THEN 'out' ELSE 'in' END AS direction
       FROM relation r JOIN entity o ON o.id = CASE WHEN r.source_id = ? THEN r.target_id ELSE r.source_id END
       WHERE (r.source_id = ? OR r.target_id = ?) AND r.retracted_at IS NULL AND r.review_state <> 'rejected'
         AND o.deleted_at IS NULL AND o.review_state <> 'rejected'
       ORDER BY r.type, o.label`,
      [id, id, id, id],
    ),
    db.select<Record<string, unknown>>(
      `SELECT DISTINCT e.* FROM entity e JOIN relation r ON r.target_id = e.id AND r.type = 'owns_account'
       WHERE r.source_id = ? AND r.retracted_at IS NULL AND r.review_state = 'accepted'
         AND e.deleted_at IS NULL AND e.review_state = 'accepted' AND e.type = 'account' ORDER BY e.label`,
      [id],
    ),
    db.select<ProfileEvidence>(
      `SELECT ev.id, ev.title, ev.collected_at FROM evidence ev
       WHERE ev.deleted_at IS NULL AND ev.id IN (${EVIDENCE_ABOUT}) ORDER BY ev.collected_at DESC`,
      aboutParams(id),
    ),
  ]);
  const accounts = entity.type === "account" ? [entity] : accountRows.map(parseEntity);
  const owned = accepted(relations).filter((r) => r.direction === "out" && r.type === "owns_account");
  const sure = new Set(owned.filter((r) => r.status !== "hypothesis").map((r) => r.other_id));
  const sources = [...new Set([id, ...accounts.map((a) => a.id)])];
  const statements = [...attributes, ...relations].map((s) => s.id);
  const [links, cited] = await Promise.all([
    db.select<MatchProfile["links"][number]>(
      `SELECT id, source_id, target_id, status FROM relation
       WHERE type = 'links_to' AND retracted_at IS NULL AND review_state = 'accepted'
         AND source_id IN (${marks(sources)})`,
      sources,
    ),
    db.select<{ target_id: string; evidence_id: string }>(
      `SELECT c.target_id, c.evidence_id FROM citation c JOIN evidence ev ON ev.id = c.evidence_id
       WHERE c.stance = 'supports' AND c.target_type IN ('attribute', 'relation') AND ev.deleted_at IS NULL
         AND c.target_id IN (${marks(statements)}) ORDER BY c.created_at DESC`,
      statements,
    ),
  ]);
  return {
    entity,
    attributes: attributes.map((a) => ({ ...a, qualifiers: parseJson(a.qualifiers, {}) })),
    relations: relations.map((r) => ({ ...r, qualifiers: parseJson(r.qualifiers, {}) })),
    accounts,
    guessed: new Set(owned.map((r) => r.other_id).filter((x) => !sure.has(x))),
    links,
    evidence,
    support: new Map(cited.map((c) => [c.target_id, c.evidence_id])),
  };
}

// ------------------------------------------------------------------ comparison

const NAME_PROPS = ["full_name", "alias", "display_name"];
/** Relations to something only one subject usually has. */
const OWNING_RELATIONS = ["owns_account", "uses_email", "uses_phone", "owns_domain"];

/** Only reviewed statements weigh on a decision. */
const accepted = <T extends { review_state: string }>(rows: T[]) => rows.filter((r) => r.review_state === "accepted");

function valuesOf(p: MatchProfile, props: string[]): Attribute[] {
  return accepted(p.attributes).filter((a) => props.includes(a.prop));
}

function namesOf(p: MatchProfile): Map<string, string> {
  const names = [...valuesOf(p, NAME_PROPS).map((a) => a.value)];
  // The label of a selector is its handle or address, not a name.
  if (!p.entity.dedupe_key) names.unshift(p.entity.label);
  return new Map(names.map((n) => [normalizeText(n), n]));
}

function sameName(a: MatchProfile, b: MatchProfile): Signal[] {
  const other = namesOf(b);
  const shared = [...namesOf(a)].find(([norm]) => other.has(norm));
  return shared ? [makeSignal("same_name", "for", "weak", shared[1])] : [];
}

const platformOf = (e: Entity) => (e.data.platform ? normalizePlatform(String(e.data.platform)) : null);
const handleOf = (e: Entity) => (e.data.handle ? normalizeHandle(String(e.data.handle)) : null);

interface PlatformId extends SchemedId {
  platform: string;
  /** The record that carries the id. */
  account: string;
}

/**
 * Ids given by platforms to the accounts of a record, in canonical form. An
 * id whose scheme cannot be told stays out: it can be compared with nothing.
 */
function platformIds(p: MatchProfile): PlatformId[] {
  const out: PlatformId[] = [];
  for (const account of p.accounts) {
    const platform = platformOf(account);
    const ref = platform ? accountId(account.data) : null;
    if (platform && ref) out.push({ platform, ...ref, account: account.id });
  }
  const own = platformOf(p.entity);
  if (own) {
    for (const a of valuesOf(p, ["platform_id"])) {
      const ref = resolvePlatformId(own, a.value, a.qualifiers.scheme);
      if (ref) out.push({ platform: own, ...ref, account: p.entity.id });
    }
  }
  return out;
}

const sameId = (x: PlatformId, y: PlatformId) => comparable(x, y) && x.id === y.id;

/** One id on two account records. The same account on both sides is a shared link, not this. */
function samePlatformId(a: MatchProfile, b: MatchProfile): Signal[] {
  const theirs = platformIds(b);
  const hits = platformIds(a).flatMap((x) =>
    theirs
      .filter((y) => sameId(x, y) && y.account !== x.account)
      .map((y) => ({ ...x, guess: a.guessed.has(x.account) || b.guessed.has(y.account) })),
  );
  const hit = hits.find((h) => !h.guess) ?? hits[0];
  if (!hit) return [];
  const detail = `${hit.id} em ${platformLabel(hit.platform)}`;
  return [makeSignal("same_platform_id", "for", hit.guess ? "weak" : "strong", detail)];
}

/** Both records point to the same account, e-mail, phone or domain. */
function sharedLinks(a: MatchProfile, b: MatchProfile): Signal[] {
  const out: Signal[] = [];
  const seen = new Set<string>();
  const owned = (p: MatchProfile) =>
    accepted(p.relations).filter((r) => r.direction === "out" && OWNING_RELATIONS.includes(r.type));
  for (const x of owned(a)) {
    const y = owned(b).find((r) => r.other_id === x.other_id && r.type === x.type);
    if (!y || seen.has(x.other_id)) continue;
    seen.add(x.other_id);
    const verified = x.status === "fact" && y.status === "fact";
    const guess = x.status === "hypothesis" || y.status === "hypothesis";
    out.push(
      makeSignal(
        verified ? "shared_verified_link" : "shared_link",
        "for",
        verified ? "strong" : guess ? "weak" : "medium",
        x.other_label,
        a.support.get(x.id) ?? b.support.get(y.id) ?? null,
      ),
    );
  }
  return out;
}

/** Accounts of one record that link to the other, in one or both directions. */
function accountLinks(a: MatchProfile, b: MatchProfile): Signal[] {
  // Two accounts that link to each other share an owner; they are not one record.
  if (a.entity.type === "account") return [];
  // A shared account belongs to both, so its links say nothing about the other side.
  const shared = new Set(a.accounts.map((x) => x.id).filter((id) => b.accounts.some((y) => y.id === id)));
  const ids = (p: MatchProfile) =>
    new Set([p.entity.id, ...p.accounts.map((x) => x.id)].filter((id) => !shared.has(id)));
  const [mine, theirs] = [ids(a), ids(b)];
  const there = a.links.filter((l) => mine.has(l.source_id) && theirs.has(l.target_id));
  const back = b.links.filter((l) => theirs.has(l.source_id) && mine.has(l.target_id));
  if (there.length === 0 && back.length === 0) return [];
  const sure = (l: MatchProfile["links"][number]) =>
    ![l.source_id, l.target_id].some((id) => a.guessed.has(id) || b.guessed.has(id));
  const isFact = (l: MatchProfile["links"][number]) => l.status === "fact" && sure(l);
  if (there.length && back.length) {
    if (there.some(isFact) && back.some(isFact)) {
      return [makeSignal("mutual_link", "for", "strong", "Links nos dois sentidos, ambos registrados como fato")];
    }
    const strength = there.some(sure) && back.some(sure) ? "medium" : "weak";
    return [makeSignal("mutual_link", "for", strength, "Links nos dois sentidos, ainda não verificados")];
  }
  const checked = [...there, ...back].some(isFact);
  return [makeSignal("one_way_link", "for", checked ? "medium" : "weak", "Link em um sentido só")];
}

function sameUsername(a: MatchProfile, b: MatchProfile): Signal[] {
  const usernames = (p: MatchProfile) => [
    ...p.accounts.map((x) => ({ id: x.id, handle: handleOf(x), platform: platformOf(x) })),
    ...valuesOf(p, ["username"]).map((x) => ({
      id: x.entity_id,
      handle: normalizeHandle(x.value),
      platform: platformOf(p.entity),
    })),
  ];
  const theirs = usernames(b);
  const out = new Map<string, Signal>();
  for (const x of usernames(a)) {
    const y = theirs.find((t) => t.handle && t.handle === x.handle && t.id !== x.id);
    if (!x.handle || !y) continue;
    const where = [...new Set([x.platform, y.platform])].filter((p) => p !== null).map(platformLabel);
    const detail = where.length ? `@${x.handle} em ${where.join(" e ")}` : `@${x.handle}`;
    if (!out.has(x.handle)) out.set(x.handle, makeSignal("same_username", "for", "weak", detail));
  }
  return [...out.values()];
}

function sameValue(a: MatchProfile, b: MatchProfile, prop: string, signal: string): Signal[] {
  const key = (v: string) => (prop === "website" ? normalizeUrl(v) : normalizeText(v));
  for (const x of valuesOf(a, [prop])) {
    const y = valuesOf(b, [prop]).find((v) => key(v.value) === key(x.value));
    if (y) return [makeSignal(signal, "for", "medium", x.value, a.support.get(x.id) ?? b.support.get(y.id) ?? null)];
  }
  return [];
}

/** Dates agree when one is the other at lower precision: 1990 and 1990-05-01. */
function datesAgree(x: string, y: string): boolean {
  const [a, b] = [normalizeText(x), normalizeText(y)];
  return a.startsWith(b) || b.startsWith(a);
}

/** Places agree when one name contains the other: "São Paulo" and "São Paulo, Brasil". */
function placesAgree(x: string, y: string): boolean {
  const [a, b] = [normalizeText(x), normalizeText(y)];
  return a.includes(b) || b.includes(a);
}

function conflict(
  a: MatchProfile,
  b: MatchProfile,
  prop: string,
  signal: string,
  agree: (x: string, y: string) => boolean,
  strength: (x: Attribute, y: Attribute) => SignalStrength,
): Signal[] {
  const mine = valuesOf(a, [prop]);
  const theirs = valuesOf(b, [prop]);
  if (!mine.length || !theirs.length) return [];
  if (mine.some((x) => theirs.some((y) => agree(x.value, y.value)))) return [];
  const [x, y] = [mine[0], theirs[0]];
  const evidence = a.support.get(x.id) ?? b.support.get(y.id) ?? null;
  return [makeSignal(signal, "against", strength(x, y), `${x.value} e ${y.value}`, evidence)];
}

/**
 * An account on another platform, or with another id on the same one, is
 * another account. Ids of different schemes or servers say nothing about it:
 * a GitHub number and a node id, or local ids of two Mastodon servers.
 */
function differentAccounts(a: MatchProfile, b: MatchProfile): Signal[] {
  if (a.entity.type !== "account") return [];
  const [pa, pb] = [platformOf(a.entity), platformOf(b.entity)];
  if (pa && pb && pa !== pb) {
    return [makeSignal("different_platform", "against", "strong", `${platformLabel(pa)} e ${platformLabel(pb)}`)];
  }
  const [ia, ib] = [platformIds(a), platformIds(b)];
  const pairs = ia.flatMap((x) => ib.filter((y) => comparable(x, y)).map((y) => [x, y] as const));
  const differ = pairs.find(([x, y]) => x.id !== y.id);
  if (differ && !pairs.some(([x, y]) => x.id === y.id)) {
    return [makeSignal("different_platform_id", "against", "strong", `${differ[0].id} e ${differ[1].id}`)];
  }
  return [];
}

const factsAreStrong = (x: Attribute, y: Attribute): SignalStrength =>
  x.status === "fact" && y.status === "fact" ? "strong" : "medium";

/** Signals for and against two records being the same. Suggestions: equal names or usernames never prove it. */
export function compareProfiles(a: MatchProfile, b: MatchProfile): Signal[] {
  return [
    ...samePlatformId(a, b),
    ...sharedLinks(a, b),
    ...accountLinks(a, b),
    ...sameValue(a, b, "avatar_hash", "same_avatar"),
    ...sameValue(a, b, "website", "same_website"),
    ...sameName(a, b),
    ...sameUsername(a, b),
    ...conflict(a, b, "birth_date", "birth_conflict", datesAgree, factsAreStrong),
    ...conflict(a, b, "location", "location_conflict", placesAgree, () => "weak"),
    ...differentAccounts(a, b),
  ];
}

export async function computeSignals(db: SqlDriver, aId: string, bId: string): Promise<Signal[]> {
  const [a, b] = await loadPair(db, aId, bId);
  return compareProfiles(await loadProfile(db, a), await loadProfile(db, b));
}

// ------------------------------------------------------------------ judgements

export interface MatchJudgement {
  id: string;
  a_id: string;
  b_id: string;
  judgement: Judgement;
  tier: MatchTier | null;
  score: number | null;
  rationale: string | null;
  investigation_id: string | null;
  proposed_by: string;
  decided_by: string | null;
  created_at: string;
  decided_at: string | null;
  deleted_at: string | null;
}

export interface PairEnd {
  id: string;
  label: string;
  type: EntityType;
  /** What the on-screen name needs (entityName): the platform of an account. */
  data?: NameData;
  /** Only where deleted records are asked for. */
  deleted?: boolean;
}

/** The columns of a pair end, read from `entity`; `toEnd` turns a row into one. */
const END_COLUMNS = `id, label, type, ${platformSql("entity")} AS platform`;
type EndRow = Pick<PairEnd, "id" | "label" | "type"> & { platform: unknown };
const toEnd = ({ platform, ...end }: EndRow): PairEnd => ({ ...end, data: nameData(platform) });

export interface JudgementView extends MatchJudgement {
  a: PairEnd;
  b: PairEnd;
}

/** The person said yes or no; pending and unsure pairs stay open. */
export const isClosed = (j: Pick<MatchJudgement, "judgement"> | null) =>
  j?.judgement === "positive" || j?.judgement === "negative";

/** A pair has one order in the table. */
export function orderPair(x: string, y: string): [string, string] {
  return x < y ? [x, y] : [y, x];
}

async function loadPair(db: SqlDriver, aId: string, bId: string): Promise<[Entity, Entity]> {
  if (aId === bId) throw new Error("Escolha dois registros diferentes");
  const [a, b] = await Promise.all(
    orderPair(aId, bId).map(async (id) => parseEntity(await mustGet<Record<string, unknown>>(db, "entity", id))),
  );
  if (a.type !== b.type) throw new Error("Só registros do mesmo tipo podem ser comparados");
  return [a, b];
}

const liveJudgement = (db: SqlDriver, aId: string, bId: string) =>
  one<MatchJudgement>(
    db,
    "SELECT * FROM match_judgement WHERE a_id = ? AND b_id = ? AND deleted_at IS NULL",
    orderPair(aId, bId),
  );

/**
 * Who wrote down each signal of these judgements, by signal id. A proposal
 * audits its signals and an added signal audits itself, under the actor our
 * code set; it is not a column. The review and the report both read it here.
 */
export async function signalReporters(db: SqlDriver, judgementIds: string[]): Promise<Map<string, Actor>> {
  if (judgementIds.length === 0) return new Map();
  const entries = await db.select<{ actor: Actor; after: string | null }>(
    `SELECT actor, after FROM audit_log
      WHERE tbl = 'match_judgement' AND row_id IN (${marks(judgementIds)}) AND action IN ('create', 'update')
      ORDER BY id`,
    judgementIds,
  );
  const out = new Map<string, Actor>();
  for (const { actor, after } of entries) {
    const written = parseJson<{ signals?: { id?: string }[]; signal?: { id?: string } }>(after, {});
    for (const s of [...(written.signals ?? []), written.signal]) if (s?.id) out.set(s.id, actor);
  }
  return out;
}

async function storedSignals(db: SqlDriver, judgementId: string): Promise<StoredSignal[]> {
  const [rows, reporters] = await Promise.all([
    db.select<StoredSignal>("SELECT * FROM match_signal WHERE judgement_id = ? ORDER BY id", [judgementId]),
    signalReporters(db, [judgementId]),
  ]);
  return rows.map((s) => {
    const by = reporters.get(s.id);
    return by ? { ...s, reported_by: by } : s;
  });
}

export interface JudgementFilter {
  judgement?: Judgement | Judgement[];
  entityId?: string;
  /** Adds the judgements about deleted records, which still hold groups together. */
  includeDeleted?: boolean;
}

export async function listJudgements(db: SqlDriver, f: JudgementFilter = {}): Promise<JudgementView[]> {
  const where = ["m.deleted_at IS NULL"];
  const params: SqlParam[] = [];
  if (!f.includeDeleted) where.push("a.deleted_at IS NULL", "b.deleted_at IS NULL");
  if (f.judgement) {
    const list = Array.isArray(f.judgement) ? f.judgement : [f.judgement];
    where.push(`m.judgement IN (${marks(list)})`);
    params.push(...list);
  }
  if (f.entityId) {
    where.push("(m.a_id = ? OR m.b_id = ?)");
    params.push(f.entityId, f.entityId);
  }
  type End = { label: string; type: EntityType; platform: unknown; deleted: number };
  type Row = MatchJudgement & { [K in keyof End as `a_${K}` | `b_${K}`]: End[K] };
  const rows = await db.select<Row>(
    `SELECT m.*, a.label AS a_label, a.type AS a_type, ${platformSql("a")} AS a_platform,
            a.deleted_at IS NOT NULL AS a_deleted,
            b.label AS b_label, b.type AS b_type, ${platformSql("b")} AS b_platform,
            b.deleted_at IS NOT NULL AS b_deleted
     FROM match_judgement m JOIN entity a ON a.id = m.a_id JOIN entity b ON b.id = m.b_id
     WHERE ${where.join(" AND ")} ORDER BY coalesce(m.decided_at, m.created_at) DESC, m.id DESC`,
    params,
  );
  const end = (id: string, { label, type, platform, deleted }: End): PairEnd => {
    const found = toEnd({ id, label, type, platform });
    return deleted ? { ...found, deleted: true } : found;
  };
  return rows.map(({ a_label, a_type, a_platform, a_deleted, b_label, b_type, b_platform, b_deleted, ...m }) => ({
    ...m,
    a: end(m.a_id, { label: a_label, type: a_type, platform: a_platform, deleted: a_deleted }),
    b: end(m.b_id, { label: b_label, type: b_type, platform: b_platform, deleted: b_deleted }),
  }));
}

// ------------------------------------------------------------------ groups

type Edge = Pick<MatchJudgement, "a_id" | "b_id">;

const edgesOf = (db: SqlDriver, judgement: "positive" | "negative") =>
  db.select<MatchJudgement>("SELECT * FROM match_judgement WHERE judgement = ? AND deleted_at IS NULL", [judgement]);

/** Everything connected to `start` by the edges, itself included. */
export function connected(start: string, edges: Edge[]): Set<string> {
  const seen = new Set([start]);
  const queue = [start];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const e of edges) {
      const next = e.a_id === id ? e.b_id : e.b_id === id ? e.a_id : null;
      if (next && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

async function endsOf(db: SqlDriver, ids: Iterable<string>): Promise<PairEnd[]> {
  const list = [...ids];
  if (list.length === 0) return [];
  const rows = await db.select<EndRow>(
    `SELECT ${END_COLUMNS} FROM entity WHERE id IN (${marks(list)}) AND deleted_at IS NULL ORDER BY created_at, id`,
    list,
  );
  return rows.map(toEnd);
}

/**
 * Brings `canonical_id` of every touched entity in line with the positive
 * judgements: the oldest entity of the group, or NULL outside any group.
 * Nothing else of the entity changes, so undoing restores it exactly.
 */
async function canonicalStmts(ctx: Ctx, touched: Set<string>, edges: Edge[]): Promise<Statement[]> {
  const ids = [...touched];
  const rows = await ctx.db.select<{ id: string; canonical_id: string | null; created_at: string }>(
    `SELECT id, canonical_id, created_at FROM entity WHERE id IN (${marks(ids)})`,
    ids,
  );
  const age = (x: (typeof rows)[number], y: (typeof rows)[number]) =>
    x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id);
  const stmts: Statement[] = [];
  for (const row of rows) {
    const group = connected(row.id, edges);
    const root = group.size > 1 ? [...rows].filter((r) => group.has(r.id)).sort(age)[0].id : null;
    if (root === row.canonical_id) continue;
    stmts.push(
      updateStmt("entity", { id: row.id }, { canonical_id: root }),
      auditStmt(ctx, "update", "entity", row.id, { canonical_id: row.canonical_id }, { canonical_id: root }),
    );
  }
  return stmts;
}

/** The positive edges before and after a decision about one pair, and the entities it may touch. */
async function regroup(db: SqlDriver, a: string, b: string, positive: boolean) {
  const before = await edgesOf(db, "positive");
  const after: Edge[] = before.filter((e) => !(e.a_id === a && e.b_id === b));
  if (positive) after.push({ a_id: a, b_id: b });
  const all = [...before, ...after];
  return { after, touched: new Set([...connected(a, all), ...connected(b, all)]) };
}

async function labelPair(db: SqlDriver, e: Edge): Promise<string> {
  const ends = await db.select<EndRow & { deleted: number }>(
    `SELECT ${END_COLUMNS}, deleted_at IS NOT NULL AS deleted FROM entity WHERE id IN (?, ?) ORDER BY created_at, id`,
    [e.a_id, e.b_id],
  );
  return ends.map((x) => `${entityName(toEnd(x))}${x.deleted ? " (excluído)" : ""}`).join(" e ");
}

/** Refuses a decision that contradicts what was decided about other pairs. */
async function assertCoherent(db: SqlDriver, a: string, b: string, judgement: Judgement, after: Edge[]) {
  const group = connected(a, after);
  if (judgement === "negative" && group.has(b)) {
    throw new Error("Os dois ainda estão no mesmo grupo por outra decisão. Desfaça a outra união primeiro.");
  }
  if (judgement !== "positive") return;
  const veto = (await edgesOf(db, "negative")).find(
    (n) => !(n.a_id === a && n.b_id === b) && group.has(n.a_id) && group.has(n.b_id),
  );
  if (veto) {
    throw new Error(`A união juntaria registros já decididos como diferentes: ${await labelPair(db, veto)}.`);
  }
}

// ------------------------------------------------------------------ proposals

export interface SignalInput {
  direction: "for" | "against";
  strength: SignalStrength;
  detail: string;
  evidenceId?: string | null;
  /** Kind of signal; a person's own signals are `manual`. */
  signal?: string;
}

/** The columns of a signal; who reported it stays in the audit. */
function signalRow(judgementId: string, s: Signal): StoredSignal {
  const { signal, direction, weight, detail, evidence_id } = s;
  return { id: newId(), judgement_id: judgementId, signal, direction, weight, detail, evidence_id };
}

/**
 * What a machine reports is unverified, so it never counts as a strong
 * signal. The computed kinds come only from the comparison: a report that
 * names one is kept as a plain signal, and a username stays weak.
 */
function signalFrom(ctx: Ctx, input: SignalInput): Signal {
  const detail = input.detail.trim();
  if (!detail) throw new Error("Descreva o sinal");
  if (isMachine(ctx.actor) && input.strength === "strong") {
    throw new PermissionError("Só uma pessoa registra um sinal forte");
  }
  const kind = input.signal ?? MANUAL_SIGNAL;
  const strength = /username/i.test(kind) ? "weak" : input.strength;
  const signal = COMPUTED_SIGNALS.has(kind) ? MANUAL_SIGNAL : kind;
  return makeSignal(signal, input.direction, strength, detail, input.evidenceId ?? null);
}

function newJudgement(ctx: Ctx, a: string, b: string, over: Partial<MatchJudgement> = {}): MatchJudgement {
  return {
    id: newId(),
    a_id: a,
    b_id: b,
    judgement: "pending",
    tier: null,
    score: null,
    rationale: null,
    investigation_id: null,
    proposed_by: ctx.actor,
    decided_by: null,
    created_at: nowIso(),
    decided_at: null,
    deleted_at: null,
    ...over,
  };
}

const rowValues = (row: object) => ({ ...row }) as Values;

export interface MatchProposal {
  aId: string;
  bId: string;
  rationale?: string | null;
  investigationId?: string | null;
  signals?: SignalInput[];
}

/** Puts a pair up for decision. A pair that already has a live judgement is returned as it is. */
export async function proposeMatch(ctx: Ctx, input: MatchProposal): Promise<MatchJudgement> {
  const [a, b] = await loadPair(ctx.db, input.aId, input.bId);
  if (a.deleted_at || b.deleted_at) throw new Error("Um dos registros foi excluído");
  const existing = await liveJudgement(ctx.db, a.id, b.id);
  if (existing) return existing;
  const row = newJudgement(ctx, a.id, b.id, {
    rationale: input.rationale?.trim() || null,
    investigation_id: input.investigationId ?? null,
  });
  const signals = (input.signals ?? []).map((s) => signalRow(row.id, signalFrom(ctx, s)));
  await commit(
    ctx,
    [
      insertStmt("match_judgement", rowValues(row)),
      ...signals.map((s) => insertStmt("match_signal", rowValues(s))),
      auditStmt(ctx, "create", "match_judgement", row.id, null, { ...row, signals }),
    ],
    MATCH_TABLES,
  );
  return row;
}

/**
 * Records a signal by hand, proposing the pair when nobody did. Audited on
 * the judgement, so it appears in the history of both records.
 */
export async function addSignal(
  ctx: Ctx,
  pair: { aId: string; bId: string },
  input: SignalInput,
): Promise<MatchJudgement> {
  const current = await liveJudgement(ctx.db, pair.aId, pair.bId);
  if (!current) return proposeMatch(ctx, { ...pair, signals: [input] });
  if (isClosed(current)) throw new Error("O par já foi decidido. Desfaça a decisão para acrescentar sinais.");
  if (isMachine(ctx.actor) && (current.proposed_by !== ctx.actor || current.judgement !== "pending")) {
    throw new PermissionError("Só a própria proposta, enquanto aberta, aceita novos sinais");
  }
  const row = signalRow(current.id, signalFrom(ctx, input));
  await commit(
    ctx,
    [
      insertStmt("match_signal", rowValues(row)),
      auditStmt(ctx, "update", "match_judgement", current.id, null, { signal: row }),
    ],
    MATCH_TABLES,
  );
  return current;
}

// ------------------------------------------------------------------ reading a pair

export interface PairView {
  a: MatchProfile;
  b: MatchProfile;
  judgement: MatchJudgement | null;
  /** Stored signals, plus the computed ones while the pair is open. */
  signals: Signal[];
  /** Evidence the signals cite. */
  cited: ProfileEvidence[];
  /** Other records a positive decision would bring into the same group. */
  alsoJoins: PairEnd[];
}

interface PairSignals {
  all: Signal[];
  /** Computed now. */
  fresh: Signal[];
  /** Computed for an earlier decision and out of date. */
  stale: StoredSignal[];
}

/** A decided pair keeps the signals it was decided with; an open one is compared again. */
async function pairSignals(
  db: SqlDriver,
  judgement: MatchJudgement | null,
  a: MatchProfile,
  b: MatchProfile,
): Promise<PairSignals> {
  const stored = judgement ? await storedSignals(db, judgement.id) : [];
  if (isClosed(judgement)) return { all: stored, fresh: [], stale: [] };
  const fresh = compareProfiles(a, b);
  const stale = stored.filter((s) => COMPUTED_SIGNALS.has(s.signal));
  return { all: [...fresh, ...stored.filter((s) => !stale.includes(s))], fresh, stale };
}

export async function getPair(db: SqlDriver, aId: string, bId: string): Promise<PairView> {
  const [ea, eb] = await loadPair(db, aId, bId);
  const [a, b, judgement, positive] = await Promise.all([
    loadProfile(db, ea),
    loadProfile(db, eb),
    liveJudgement(db, ea.id, eb.id),
    edgesOf(db, "positive"),
  ]);
  const group = new Set([...connected(ea.id, positive), ...connected(eb.id, positive)]);
  group.delete(ea.id);
  group.delete(eb.id);
  const signals = (await pairSignals(db, judgement, a, b)).all;
  const evidence = signals.map((s) => s.evidence_id).filter((id) => id !== null);
  return {
    a,
    b,
    judgement,
    signals,
    cited: await db.select<ProfileEvidence>(
      `SELECT id, title, collected_at FROM evidence WHERE deleted_at IS NULL AND id IN (${marks(evidence)})`,
      evidence,
    ),
    alsoJoins: await endsOf(db, group),
  };
}

// ------------------------------------------------------------------ decisions

export interface MatchDecision {
  aId: string;
  bId: string;
  judgement: "positive" | "negative" | "unsure";
  /** Required by a positive decision. */
  tier?: MatchTier;
  /** Required by a positive decision. */
  rationale?: string | null;
  /** The person states they checked the strong signal themselves. Required by `verified`. */
  confirmed?: boolean;
}

function assertTier(d: MatchDecision, allowed: MatchTier[]) {
  if (d.judgement !== "positive") return;
  if (!d.tier) throw new Error("Escolha o nível da identidade");
  if (!d.rationale?.trim()) throw new Error("Escreva a justificativa da decisão");
  if (!allowed.includes(d.tier)) {
    throw new Error(
      d.tier === "verified"
        ? "Verificada exige ao menos um sinal forte a favor"
        : "Provável exige 0,9 ou mais, algo além de sinais fracos e nenhum sinal forte contra",
    );
  }
  if (d.tier === "verified" && !d.confirmed) throw new Error("Verificada exige a sua confirmação");
}

/** Records the person's decision about a pair and regroups the records. Statements stay where they are. */
export async function decideMatch(ctx: Ctx, d: MatchDecision): Promise<MatchJudgement> {
  assertHuman(ctx, "Unir ou separar identidades é uma decisão humana");
  const [ea, eb] = await loadPair(ctx.db, d.aId, d.bId);
  if (ea.deleted_at || eb.deleted_at) throw new Error("Um dos registros foi excluído");
  const current = await liveJudgement(ctx.db, ea.id, eb.id);
  const signals = await pairSignals(
    ctx.db,
    current,
    await loadProfile(ctx.db, ea),
    await loadProfile(ctx.db, eb),
  );
  const { allowed, probability } = assess(signals.all);
  assertTier(d, allowed);

  const positive = d.judgement === "positive";
  const { after, touched } = await regroup(ctx.db, ea.id, eb.id, positive);
  await assertCoherent(ctx.db, ea.id, eb.id, d.judgement, after);

  const decision = {
    judgement: d.judgement,
    tier: positive ? d.tier! : null,
    // The proposer's reasoning is not the person's; it stays in the history.
    rationale: d.rationale?.trim() || null,
    score: probability,
    decided_by: ctx.actor,
    decided_at: nowIso(),
  };
  const row: MatchJudgement = current ? { ...current, ...decision } : newJudgement(ctx, ea.id, eb.id, decision);
  const action = positive ? "merge" : current?.judgement === "positive" ? "unmerge" : "review";
  // Only a closed pair keeps computed signals; an open one is compared again.
  const { fresh, stale } = isClosed(row) ? signals : { fresh: [], stale: [] };
  const stmts: Statement[] = [
    current
      ? updateStmt("match_judgement", { id: row.id }, decision)
      : insertStmt("match_judgement", rowValues(row)),
    ...stale.map((s) => deleteStmt("match_signal", { id: s.id })),
    ...fresh.map((s) => insertStmt("match_signal", rowValues(signalRow(row.id, s)))),
    auditStmt(ctx, action, "match_judgement", row.id, stale.length ? { ...current, signals: stale } : current, row),
    ...(await canonicalStmts(ctx, touched, after)),
  ];
  await commit(ctx, stmts, MATCH_TABLES);
  return row;
}

/** The reasoning of whoever opened the pair, which a decision replaced. */
async function proposedRationale(db: SqlDriver, judgementId: string): Promise<string | null> {
  const created = await one<{ after: string | null }>(
    db,
    "SELECT after FROM audit_log WHERE tbl = 'match_judgement' AND row_id = ? AND action = 'create' ORDER BY id LIMIT 1",
    [judgementId],
  );
  return parseJson<{ rationale?: string | null }>(created?.after, {}).rationale ?? null;
}

/**
 * Takes a decision back and the groups return to what they were. A pair a
 * machine proposed waits for a decision again; any other, and one nobody
 * decided, is soft deleted.
 */
export async function undoDecision(ctx: Ctx, judgementId: string): Promise<void> {
  assertHuman(ctx, "Desfazer uma decisão de identidade é uma decisão humana");
  const current = await mustGet<MatchJudgement>(ctx.db, "match_judgement", judgementId);
  if (current.deleted_at) return;
  const { after, touched } = await regroup(ctx.db, current.a_id, current.b_id, false);
  const reopen = isMachine(current.proposed_by) && current.judgement !== "pending";
  const next: Values = reopen
    ? {
        judgement: "pending",
        tier: null,
        score: null,
        rationale: await proposedRationale(ctx.db, judgementId),
        decided_by: null,
        decided_at: null,
      }
    : { deleted_at: nowIso() };
  const before = Object.fromEntries(
    ["judgement", "tier", ...Object.keys(next)].map((k) => [k, current[k as keyof MatchJudgement]]),
  );
  await commit(
    ctx,
    [
      updateStmt("match_judgement", { id: judgementId }, next),
      auditStmt(
        ctx,
        current.judgement === "positive" ? "unmerge" : reopen ? "review" : "delete",
        "match_judgement",
        judgementId,
        before,
        next,
      ),
      ...(await canonicalStmts(ctx, touched, after)),
    ],
    MATCH_TABLES,
  );
}

// ------------------------------------------------------------------ resolved groups

export interface ResolvedGroup {
  /** Records decided to be the same as this one, oldest first, without it. */
  members: PairEnd[];
  /** The decisions that hold the group together, also those about records deleted since. */
  links: JudgementView[];
}

export async function resolvedGroup(db: SqlDriver, entityId: string): Promise<ResolvedGroup> {
  const group = connected(entityId, await edgesOf(db, "positive"));
  if (group.size === 1) return { members: [], links: [] };
  const positive = await listJudgements(db, { judgement: "positive", includeDeleted: true });
  const links = positive.filter((j) => group.has(j.a_id));
  group.delete(entityId);
  return { members: await endsOf(db, group), links };
}

// ------------------------------------------------------------------ candidates

export interface PairReason {
  reason: DuplicateGroup["reason"] | "proposed";
  prop: string | null;
  value: string;
}

export interface CandidatePair {
  key: string;
  a: PairEnd;
  b: PairEnd;
  reasons: PairReason[];
  /** The open judgement (pending or unsure), when there is one. */
  judgement: JudgementView | null;
}

/**
 * Turns candidate groups and open proposals into pairs. Pairs already
 * decided, records already in one group, records of different types and
 * accounts on different platforms are left out.
 */
export function candidatePairs(
  groups: DuplicateGroup[],
  judgements: JudgementView[],
  platforms: Map<string, string> = new Map(),
): CandidatePair[] {
  const positive = judgements.filter((j) => j.judgement === "positive");
  const negative = new Set(judgements.filter((j) => j.judgement === "negative").map((j) => `${j.a_id}:${j.b_id}`));
  const open = new Map(judgements.filter((j) => !isClosed(j)).map((j) => [`${j.a_id}:${j.b_id}`, j]));
  const pairs = new Map<string, CandidatePair>();
  const add = (x: PairEnd, y: PairEnd, reason: PairReason) => {
    const [a, b] = x.id < y.id ? [x, y] : [y, x];
    const key = `${a.id}:${b.id}`;
    const pair = pairs.get(key);
    if (pair) {
      pair.reasons.push(reason);
      return;
    }
    if (negative.has(key) || connected(a.id, positive).has(b.id)) return;
    pairs.set(key, { key, a, b, reasons: [reason], judgement: open.get(key) ?? null });
  };
  for (const j of open.values()) {
    if (j.a.deleted || j.b.deleted) continue;
    add(j.a, j.b, { reason: "proposed", prop: null, value: j.proposed_by });
  }
  for (const g of groups) {
    g.entities.forEach((x, i) => {
      for (const y of g.entities.slice(i + 1)) {
        const [px, py] = [platforms.get(x.id), platforms.get(y.id)];
        if (x.type !== y.type || (px && py && px !== py)) continue;
        add(x, y, { reason: g.reason, prop: g.prop, value: g.value });
      }
    });
  }
  return [...pairs.values()];
}

export async function listCandidatePairs(db: SqlDriver): Promise<CandidatePair[]> {
  const [groups, judgements] = await Promise.all([
    findDuplicateCandidates(db),
    listJudgements(db, { includeDeleted: true }),
  ]);
  const platforms = new Map(
    groups.flatMap((g) =>
      g.entities.flatMap((e) =>
        e.type === "account" && e.data.platform ? [[e.id, normalizePlatform(e.data.platform)] as [string, string]] : [],
      ),
    ),
  );
  return candidatePairs(groups, judgements, platforms);
}

// ------------------------------------------------------------------ merge preview

export interface MergePreview extends PairView {
  /** The record that answers for the group after a positive decision: the oldest. */
  root: PairEnd;
  assessment: Assessment;
  /** Why a positive decision would be refused by other decisions; null when it would not. */
  conflict: string | null;
}

/** What a positive decision about the pair would do, without doing it. */
export async function mergePreview(db: SqlDriver, aId: string, bId: string): Promise<MergePreview> {
  const pair = await getPair(db, aId, bId);
  const [a, b] = orderPair(aId, bId);
  const { after } = await regroup(db, a, b, true);
  const group = [...connected(a, after)];
  // The same choice as `canonicalStmts`: the oldest record of the group.
  const [root] = (
    await db.select<EndRow>(
      `SELECT ${END_COLUMNS} FROM entity WHERE id IN (${marks(group)}) ORDER BY created_at, id LIMIT 1`,
      group,
    )
  ).map(toEnd);
  let conflict: string | null = null;
  try {
    await assertCoherent(db, a, b, "positive", after);
  } catch (e) {
    conflict = e instanceof Error ? e.message : String(e);
  }
  return { ...pair, root, assessment: assess(pair.signals), conflict };
}
