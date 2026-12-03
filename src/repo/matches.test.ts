import { beforeEach, describe, expect, it } from "vitest";
import type { Entity, Status } from "@/domain/model";
import { MANUAL_SIGNAL, SIGNAL_LABEL } from "@/domain/signals";
import { MemoryDriver } from "@/lib/db/testing";
import { entityHistory, rowHistory } from "./audit";
import { NotFoundError, PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity } from "./entities";
import { createEvidence } from "./evidence";
import {
  addSignal,
  assess,
  COMPUTED_SIGNALS,
  computeSignals,
  decideMatch,
  getPair,
  listCandidatePairs,
  listJudgements,
  mergePreview,
  proposeMatch,
  resolvedGroup,
  signalStrength,
  undoDecision,
  type Signal,
} from "./matches";
import { addAttribute, addRelation, retractRelation, updateRelation } from "./statements";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;
const account = async (platform: string, handle: string, platform_id?: string) =>
  (await createEntity(user, { type: "account", data: { platform, handle, platform_id } })).entity;
const owns = (owner: Entity, target: Entity, status: Status = "claim", evidenceIds?: string[]) =>
  addRelation(user, { sourceId: owner.id, targetId: target.id, type: "owns_account", status, evidenceIds });

const SAME = { judgement: "positive", tier: "possible", rationale: "Conferi as contas" } as const;
const same = (a: Entity, b: Entity) => decideMatch(user, { aId: a.id, bId: b.id, ...SAME });
const different = (a: Entity, b: Entity) => decideMatch(user, { aId: a.id, bId: b.id, judgement: "negative" });

const names = (signals: Signal[]) => signals.map((s) => `${s.direction}:${s.signal}:${signalStrength(s)}`);
const canonical = async (e: Entity) =>
  (await db.select<{ canonical_id: string | null }>("SELECT canonical_id FROM entity WHERE id = ?", [e.id]))[0]
    .canonical_id;
/** Everything a merge must leave as it found it. */
const snapshot = async () => ({
  entities: await db.select("SELECT * FROM entity ORDER BY id"),
  attributes: await db.select("SELECT * FROM attribute ORDER BY id"),
  relations: await db.select("SELECT * FROM relation ORDER BY id"),
});

describe("computeSignals", () => {
  it("compares names without case or accents, as a weak signal", async () => {
    const a = await person("Júlia Exemplo");
    const b = await person("JULIA EXEMPLO");
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:same_name:weak"]);
  });

  it("treats an equal username as weak, even with the same name", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    await owns(a, await account("github", "anadev"), "fact");
    await owns(b, await account("mastodon", "anadev"), "fact");
    const signals = await computeSignals(db, a.id, b.id);
    expect(names(signals)).toEqual(["for:same_name:weak", "for:same_username:weak"]);
    expect(assess(signals)).toMatchObject({ allowed: ["possible"], suggested: "possible" });
  });

  it("counts a shared verified link as strong and cites its evidence", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const shared = await account("github", "anadev");
    const evidence = await createEvidence(user, { kind: "text", title: "Perfil", contentText: "x" });
    await owns(a, shared, "fact", [evidence.id]);
    await owns(b, shared, "fact");
    const signals = await computeSignals(db, a.id, b.id);
    expect(names(signals)).toEqual(["for:shared_verified_link:strong"]);
    expect(signals[0].evidence_id).toBe(evidence.id);
    expect(assess(signals).suggested).toBe("verified");
  });

  it("keeps an unverified shared link below verified and ignores proposals", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const shared = await account("github", "anadev");
    await owns(a, shared);
    await addRelation(agent, { sourceId: b.id, targetId: shared.id, type: "owns_account" });
    expect(await computeSignals(db, a.id, b.id)).toEqual([]);
    await owns(b, shared);
    const signals = await computeSignals(db, a.id, b.id);
    expect(names(signals)).toEqual(["for:shared_link:medium"]);
    expect(assess(signals).allowed).toEqual(["probable", "possible"]);
  });

  it("sees links between the accounts in both directions", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const [x, y] = [await account("github", "anadev"), await account("x", "bia")];
    await owns(a, x);
    await owns(b, y);
    const link = (from: Entity, to: Entity) =>
      addRelation(user, { sourceId: from.id, targetId: to.id, type: "links_to", status: "fact" });
    await link(x, y);
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:one_way_link:medium"]);
    await link(y, x);
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:mutual_link:strong"]);
  });

  it("does not take one shared account for two with the same platform id", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const shared = await account("github", "anadev", "42");
    await owns(a, shared, "hypothesis");
    await owns(b, shared, "hypothesis");
    const signals = await computeSignals(db, a.id, b.id);
    expect(names(signals)).toEqual(["for:shared_link:weak"]);
    expect(assess(signals).allowed).toEqual(["possible"]);
  });

  it("keeps what comes from a guessed account weak", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const [x, y] = [await account("github", "anadev", "42"), await account("github", "ana-nova")];
    await db.execute("UPDATE entity SET data = json_set(data, '$.platform_id', '42') WHERE id = ?", [y.id]);
    await owns(a, x, "hypothesis");
    const guess = await owns(b, y, "fact");
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:same_platform_id:weak"]);
    for (const [from, to] of [[x, y], [y, x]]) {
      await addRelation(user, { sourceId: from.id, targetId: to.id, type: "links_to", status: "fact" });
    }
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:same_platform_id:weak", "for:mutual_link:weak"]);
    await retractRelation(user, guess.id, "Engano");
    await owns(a, x, "claim");
    await owns(b, y, "claim");
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:same_platform_id:strong", "for:mutual_link:strong"]);
  });

  it("does not take links of a shared account for links between the two", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const [shared, x] = [await account("github", "anadev"), await account("x", "ana")];
    await owns(a, shared, "fact");
    await owns(a, x, "fact");
    await owns(b, shared, "hypothesis");
    for (const [from, to] of [[x, shared], [shared, x]]) {
      await addRelation(user, { sourceId: from.id, targetId: to.id, type: "links_to", status: "fact" });
    }
    expect(names(await computeSignals(db, a.id, b.id))).toEqual(["for:shared_link:weak"]);
  });

  it("finds the same platform id on two account records", async () => {
    const a = await account("github", "anadev");
    const b = await account("github", "ana-nova", "42");
    await addAttribute(user, { entityId: a.id, prop: "platform_id", value: "42" });
    expect(names(await computeSignals(db, a.id, b.id))).toContain("for:same_platform_id:strong");
  });

  it("holds different platforms and ids against two accounts", async () => {
    const a = await account("github", "anadev", "1");
    expect(names(await computeSignals(db, a.id, (await account("x", "anadev")).id))).toEqual([
      "for:same_username:weak",
      "against:different_platform:strong",
    ]);
    expect(names(await computeSignals(db, a.id, (await account("github", "outra", "2")).id))).toEqual([
      "against:different_platform_id:strong",
    ]);
  });

  it("compares ids only within one scheme and one server", async () => {
    const make = async (platform: string, handle: string, platform_id: string, id_scheme?: string) =>
      (await createEntity(user, { type: "account", data: { platform, handle, platform_id, id_scheme } })).entity;
    // A number and a node id name an account two ways: neither for nor against.
    const number = await make("github", "anadev", "583231");
    const node = await make("github", "ana-nova", "MDQ6VXNlcjU4MzIzMQ==");
    expect(names(await computeSignals(db, number.id, node.id))).toEqual([]);
    // The same local id on two servers is two accounts, and so says nothing.
    const one = await make("mastodon", "ana@a.social", "13179", "local@a.social");
    const two = await make("mastodon", "bia@b.social", "13179", "local@b.social");
    expect(one.id).not.toBe(two.id);
    expect(names(await computeSignals(db, one.id, two.id))).toEqual([]);
    const three = await make("mastodon", "carla@b.social", "6891", "local@b.social");
    expect(names(await computeSignals(db, two.id, three.id))).toEqual(["against:different_platform_id:strong"]);
    // Steam writes one account three ways.
    const id64 = await make("steam", "ana", "76561197960287930");
    const id3 = await make("steam", "ana-alt", "[U:1:22203]");
    await addAttribute(user, { entityId: id3.id, prop: "platform_id", value: "STEAM_0:0:11101", qualifiers: { scheme: "id2" } });
    expect(names(await computeSignals(db, id64.id, id3.id))).toEqual(["for:same_platform_id:strong"]);
  });

  it("holds conflicting birth dates and places against, not a lower precision", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const fact = (e: Entity, prop: string, value: string) =>
      addAttribute(user, { entityId: e.id, prop, value, status: "fact" });
    await fact(a, "birth_date", "1990-05-01");
    await fact(a, "location", "São Paulo");
    await fact(b, "birth_date", "1990");
    await fact(b, "location", "Sao Paulo, Brasil");
    expect(await computeSignals(db, a.id, b.id)).toEqual([]);

    const c = await person("Carla");
    await fact(c, "birth_date", "1985");
    await fact(c, "location", "Recife");
    const signals = await computeSignals(db, a.id, c.id);
    expect(names(signals)).toEqual(["against:birth_conflict:strong", "against:location_conflict:weak"]);
    expect(signals.every((s) => s.weight < 0)).toBe(true);
  });

  it("refuses records of different types and the same record twice", async () => {
    const a = await person("Ana");
    await expect(computeSignals(db, a.id, (await account("x", "ana")).id)).rejects.toThrow("mesmo tipo");
    await expect(computeSignals(db, a.id, a.id)).rejects.toThrow("diferentes");
  });
});

describe("assess", () => {
  const signal = (over: Partial<Signal>): Signal => ({
    signal: "manual",
    direction: "for",
    weight: 8,
    detail: null,
    evidence_id: null,
    ...over,
  });

  it("starts from even odds", () => {
    expect(assess([])).toEqual({ bits: 0, probability: 0.5, allowed: ["possible"], suggested: "possible" });
  });

  it("never lets usernames pass possible, whatever weight was recorded", () => {
    const list = Array.from({ length: 6 }, () => signal({ signal: "same_username", weight: 20 }));
    expect(assess(list)).toMatchObject({ bits: 6, allowed: ["possible"], suggested: "possible" });
  });

  it("drops probable below 0.9 and with something strong against", () => {
    expect(assess([signal({ weight: 4 })]).suggested).toBe("probable");
    const weakAgainst = signal({ direction: "against", weight: -1 });
    expect(assess([signal({ weight: 4 }), weakAgainst]).allowed).toEqual(["possible"]);
    const strongAgainst = signal({ direction: "against", weight: -8 });
    expect(assess([signal({}), signal({}), strongAgainst])).toMatchObject({
      allowed: ["verified", "possible"],
      suggested: "possible",
    });
  });
});

describe("proposals", () => {
  it("machines propose a pending pair, once, whatever the order", async () => {
    const [a, b] = [await person("Ana"), await person("Ana S.")];
    const first = await proposeMatch(agent, {
      aId: b.id,
      bId: a.id,
      rationale: "Mesmo nome",
      signals: [{ direction: "for", strength: "weak", detail: "Nome parecido" }],
    });
    expect(first.a_id < first.b_id).toBe(true);
    expect(first).toMatchObject({ judgement: "pending", proposed_by: "agent:run1", decided_by: null });
    const again = await proposeMatch(user, { aId: a.id, bId: b.id });
    expect(again.id).toBe(first.id);
    expect(await listJudgements(db)).toHaveLength(1);
    expect((await getPair(db, a.id, b.id)).signals.map((s) => s.detail)).toEqual(["Nome parecido"]);
  });

  it("machines never decide, undo, or record a strong signal", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const pair = { aId: a.id, bId: b.id };
    await expect(decideMatch(agent, { ...pair, ...SAME })).rejects.toBeInstanceOf(PermissionError);
    const j = await same(a, b);
    await expect(undoDecision({ db, actor: "tool:run2" }, j.id)).rejects.toBeInstanceOf(PermissionError);
    const strong = { direction: "for", strength: "strong", detail: "Certeza" } as const;
    const c = await person("Caio");
    await expect(addSignal(agent, { aId: a.id, bId: c.id }, strong)).rejects.toBeInstanceOf(PermissionError);
    expect(await listJudgements(db, { judgement: "pending" })).toEqual([]);
  });

  it("a signal by hand opens the pair and enters the history of both records", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const input = { direction: "against", strength: "medium", detail: "Moram em países diferentes" } as const;
    await addSignal(user, { aId: a.id, bId: b.id }, input);
    await addSignal(user, { aId: b.id, bId: a.id }, { ...input, detail: "Idades diferentes" });
    const pair = await getPair(db, a.id, b.id);
    expect(pair.judgement).toMatchObject({ judgement: "pending", proposed_by: "user" });
    expect(names(pair.signals)).toEqual(["against:manual:medium", "against:manual:medium"]);
    for (const e of [a, b]) {
      const entries = (await entityHistory(db, e.id)).filter((h) => h.tbl === "match_judgement");
      expect(entries.map((h) => h.action).sort()).toEqual(["create", "update"]);
    }
    await expect(addSignal(user, { aId: a.id, bId: b.id }, { ...input, detail: " " })).rejects.toThrow("Descreva");
  });

  it("names who wrote each signal down, from the audit", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    const pair = { aId: a.id, bId: b.id };
    const input = { direction: "for", strength: "medium", detail: "Mesma cidade" } as const;
    await proposeMatch(agent, { ...pair, signals: [input] });
    await addSignal(agent, pair, { ...input, detail: "Mesma escola" });
    await addSignal(user, pair, { ...input, direction: "against", detail: "Idades diferentes" });
    const reporters = async () =>
      Object.fromEntries((await getPair(db, a.id, b.id)).signals.map((s) => [s.detail, s.reported_by ?? null]));
    const open = {
      "Mesma cidade": "agent:run1",
      "Mesma escola": "agent:run1",
      "Idades diferentes": "user",
      Ana: null,
    };
    expect(await reporters()).toEqual(open);
    // A decided pair keeps what it was decided with, and who reported it.
    await different(a, b);
    expect(await reporters()).toEqual(open);
    const stored = await db.select<Record<string, unknown>>("SELECT * FROM match_signal");
    expect(stored.every((row) => !("reported_by" in row))).toBe(true);
  });

  it("machines only add to their own open proposal and nobody to a closed one", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const pair = { aId: a.id, bId: b.id };
    const input = { direction: "for", strength: "weak", detail: "Mesma cidade" } as const;
    await proposeMatch(user, pair);
    await expect(addSignal(agent, pair, input)).rejects.toBeInstanceOf(PermissionError);
    await different(a, b);
    await expect(addSignal(user, pair, input)).rejects.toThrow("já foi decidido");
  });
});

describe("open pairs", () => {
  it("says when one of the records does not exist", async () => {
    const a = await person("Ana");
    await expect(getPair(db, a.id, "gone")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("forget what was computed for an unsure decision", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const shared = await account("github", "anadev");
    const pair = { aId: a.id, bId: b.id };
    const mine = await owns(a, shared, "fact");
    await owns(b, shared, "fact");
    await decideMatch(user, { ...pair, judgement: "unsure" });
    expect(names((await getPair(db, a.id, b.id)).signals)).toEqual(["for:shared_verified_link:strong"]);
    await retractRelation(user, mine.id, "Engano");
    expect((await getPair(db, a.id, b.id)).signals).toEqual([]);
    await expect(
      decideMatch(user, { ...pair, judgement: "positive", tier: "verified", rationale: "Motivo", confirmed: true }),
    ).rejects.toThrow("sinal forte");
  });

  it("count a link once when it becomes a fact", async () => {
    const [a, b] = [await person("Ana"), await person("Beatriz")];
    const shared = await account("github", "anadev");
    const links = [await owns(a, shared), await owns(b, shared)];
    await decideMatch(user, { aId: a.id, bId: b.id, judgement: "unsure" });
    for (const l of links) await updateRelation(user, l.id, { status: "fact" });
    expect(names((await getPair(db, a.id, b.id)).signals)).toEqual(["for:shared_verified_link:strong"]);
  });

  it("replace what an earlier decision computed and keep it in the history", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    const j = await same(a, b);
    await decideMatch(user, { aId: a.id, bId: b.id, judgement: "unsure" });
    await addAttribute(user, { entityId: a.id, prop: "birth_date", value: "1990" });
    await addAttribute(user, { entityId: b.id, prop: "birth_date", value: "1980" });
    await different(a, b);
    expect(names((await getPair(db, a.id, b.id)).signals).sort()).toEqual([
      "against:birth_conflict:medium",
      "for:same_name:weak",
    ]);
    const stored = await db.select("SELECT id FROM match_signal WHERE judgement_id = ?", [j.id]);
    expect(stored).toHaveLength(2);
    const [last] = await rowHistory(db, "match_judgement", j.id);
    expect(last.before).toContain("same_name");
  });

  it("keep a computed signal whatever a machine reports under its name", async () => {
    const [a, b] = [await account("github", "anadev"), await account("x", "anadev")];
    const report = { direction: "against", strength: "weak", detail: "GitHub e X" } as const;
    await proposeMatch(agent, {
      aId: a.id,
      bId: b.id,
      signals: [
        { ...report, signal: "different_platform" },
        { ...report, direction: "for", strength: "medium", signal: "Username igual" },
      ],
    });
    const { signals } = await getPair(db, a.id, b.id);
    expect(names(signals)).toEqual([
      "for:same_username:weak",
      "against:different_platform:strong",
      "against:manual:weak",
      "for:Username igual:weak",
    ]);
    expect(assess(signals).allowed).toEqual(["possible"]);
  });
});

/** The kinds only the comparison computes, as matches.ts keeps them. */
const COMPUTED_KINDS = [...COMPUTED_SIGNALS];

describe("signal kinds", () => {
  it("has a label for each computed kind, and none other but the one written by hand", () => {
    const labelled = Object.keys(SIGNAL_LABEL).filter((k) => k !== MANUAL_SIGNAL);
    expect(new Set(labelled)).toEqual(COMPUTED_SIGNALS);
    expect(COMPUTED_SIGNALS.has(MANUAL_SIGNAL)).toBe(false);
  });

  const report = (signal: string, detail: string) => ({ direction: "for", strength: "weak", detail, signal }) as const;
  const storedKinds = async () =>
    (await db.select<{ signal: string; detail: string }>("SELECT signal, detail FROM match_signal ORDER BY signal")).map(
      (s) => `${s.signal}: ${s.detail}`,
    );

  it("stores every computed kind a machine or a person reports as a signal by hand", async () => {
    expect(COMPUTED_KINDS).toContain("same_platform_id");
    const tool: Ctx = { db, actor: "tool:run2" };
    for (const ctx of [agent, tool, user]) {
      const [a, b] = [await person(`Ana ${ctx.actor}`), await person(`Bia ${ctx.actor}`)];
      const pair = { aId: a.id, bId: b.id };
      await proposeMatch(ctx, { ...pair, signals: COMPUTED_KINDS.map((k) => report(k, `${ctx.actor} propôs ${k}`)) });
      for (const k of COMPUTED_KINDS) await addSignal(ctx, pair, report(k, `${ctx.actor} somou ${k}`));
    }
    const kinds = await storedKinds();
    expect(kinds).toHaveLength(3 * 2 * COMPUTED_KINDS.length);
    expect(kinds.filter((k) => !k.startsWith(`${MANUAL_SIGNAL}: `))).toEqual([]);
  });

  it("stores computed kinds only from the comparison a person's decision keeps", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    await addAttribute(user, { entityId: a.id, prop: "birth_date", value: "1990" });
    await addAttribute(user, { entityId: b.id, prop: "birth_date", value: "1980" });
    const pair = { aId: a.id, bId: b.id };
    await proposeMatch(agent, { ...pair, signals: COMPUTED_KINDS.map((k) => report(k, k)) });
    const computed = async () => (await storedKinds()).filter((k) => !k.startsWith(`${MANUAL_SIGNAL}: `));
    expect(await computed()).toEqual([]);
    await expect(decideMatch(agent, { ...pair, judgement: "negative" })).rejects.toBeInstanceOf(PermissionError);
    expect(await computed()).toEqual([]);
    await different(a, b);
    expect((await computed()).map((k) => k.split(":")[0])).toEqual(["birth_conflict", "same_name"]);
  });
});

describe("decisions", () => {
  it("makes the oldest record the root and rewrites no statement", async () => {
    const [a, b] = [await person("Ana"), await person("Ana S.")];
    await addAttribute(user, { entityId: b.id, prop: "alias", value: "Aninha" });
    const before = await snapshot();
    const j = await same(b, a);
    expect([await canonical(a), await canonical(b)]).toEqual([a.id, a.id]);
    const after = await snapshot();
    expect(after.attributes).toEqual(before.attributes);
    expect(after.relations).toEqual(before.relations);

    expect((await rowHistory(db, "match_judgement", j.id)).map((h) => h.action)).toContain("merge");
    expect((await rowHistory(db, "entity", b.id)).some((h) => h.after?.includes("canonical_id"))).toBe(true);

    await undoDecision({ ...user, reason: "Era outra pessoa" }, j.id);
    expect(await snapshot()).toEqual(before);
    const [undo] = (await rowHistory(db, "match_judgement", j.id)).filter((h) => h.action === "unmerge");
    expect(undo.reason).toBe("Era outra pessoa");
    expect(await listJudgements(db)).toEqual([]);
  });

  it("regroups chains and splits them where the link is undone", async () => {
    const [a, b, c] = [await person("A"), await person("B"), await person("C")];
    const ab = await same(a, b);
    const bc = await same(b, c);
    expect([await canonical(a), await canonical(b), await canonical(c)]).toEqual([a.id, a.id, a.id]);
    expect((await resolvedGroup(db, c.id)).members.map((m) => m.id)).toEqual([a.id, b.id]);
    await undoDecision(user, ab.id);
    expect([await canonical(a), await canonical(b), await canonical(c)]).toEqual([null, b.id, b.id]);
    await undoDecision(user, bc.id);
    expect([await canonical(b), await canonical(c)]).toEqual([null, null]);
    expect(await resolvedGroup(db, c.id)).toEqual({ members: [], links: [] });
  });

  it("warns who else a union brings along and refuses to join people decided different", async () => {
    const [a, b, c] = [await person("A"), await person("B"), await person("C")];
    await same(a, b);
    await different(a, c);
    expect((await getPair(db, b.id, c.id)).alsoJoins.map((m) => m.id)).toEqual([a.id]);
    await expect(same(b, c)).rejects.toThrow("já decididos como diferentes: A e C");
    expect(await canonical(c)).toBeNull();
  });

  it("refuses a negative while another decision keeps the two together", async () => {
    const [a, b, c] = [await person("A"), await person("B"), await person("C")];
    await same(a, b);
    await same(b, c);
    await expect(different(a, c)).rejects.toThrow("outra decisão");
  });

  it("takes a positive back when the person changes their mind", async () => {
    const [a, b] = [await person("A"), await person("B")];
    const j = await same(a, b);
    const changed = await different(a, b);
    expect(changed).toMatchObject({ id: j.id, judgement: "negative", tier: null });
    expect([await canonical(a), await canonical(b)]).toEqual([null, null]);
    expect((await rowHistory(db, "match_judgement", j.id)).map((h) => h.action)).toContain("unmerge");
  });

  it("holds the written rule of the tiers", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    const pair = { aId: a.id, bId: b.id, judgement: "positive", rationale: "Motivo" } as const;
    await expect(decideMatch(user, { ...pair })).rejects.toThrow("Escolha o nível");
    await expect(decideMatch(user, { ...pair, tier: "possible", rationale: " " })).rejects.toThrow("justificativa");
    await expect(decideMatch(user, { ...pair, tier: "probable" })).rejects.toThrow("Provável exige");
    await expect(decideMatch(user, { ...pair, tier: "verified", confirmed: true })).rejects.toThrow("sinal forte");

    await addSignal(user, pair, { direction: "for", strength: "strong", detail: "Link nos dois sentidos" });
    await expect(decideMatch(user, { ...pair, tier: "verified" })).rejects.toThrow("confirmação");
    const done = await decideMatch(user, { ...pair, tier: "verified", confirmed: true });
    expect(done).toMatchObject({ tier: "verified", decided_by: "user", rationale: "Motivo" });
    expect(done.score).toBeGreaterThan(0.9);
  });

  it("keeps the signals it was decided with", async () => {
    const [a, b] = [await person("Ana"), await person("Ana")];
    await same(a, b);
    await addAttribute(user, { entityId: a.id, prop: "birth_date", value: "1990" });
    await addAttribute(user, { entityId: b.id, prop: "birth_date", value: "1980" });
    expect(names((await getPair(db, a.id, b.id)).signals)).toEqual(["for:same_name:weak"]);
  });

  it("refuses deleted records and hides them from the group", async () => {
    const [a, b, c] = [await person("A"), await person("B"), await person("C")];
    await same(a, b);
    await deleteEntity(user, b.id);
    expect((await resolvedGroup(db, a.id)).members).toEqual([]);
    await expect(same(b, c)).rejects.toThrow("excluído");
  });

  it("a deleted record still holds its group, and its decisions can be undone", async () => {
    const [a, b, c, d] = [await person("A"), await person("B"), await person("C"), await person("D")];
    await same(a, b);
    await same(b, c);
    await different(b, d);
    await deleteEntity(user, b.id);

    const group = await resolvedGroup(db, a.id);
    expect(group.members.map((m) => m.id)).toEqual([c.id]);
    expect(group.links).toHaveLength(2);
    expect(group.links.flatMap((l) => [l.a, l.b]).filter((e) => e.deleted).map((e) => e.label)).toEqual(["B", "B"]);
    expect(await listCandidatePairs(db)).toEqual([]);

    await expect(same(a, d)).rejects.toThrow("B (excluído) e D");
    expect(await listJudgements(db, { judgement: "negative" })).toEqual([]);
    const [veto] = await listJudgements(db, { judgement: "negative", includeDeleted: true });
    await undoDecision(user, veto.id);
    await same(a, d);

    for (const l of group.links) await undoDecision(user, l.id);
    expect((await resolvedGroup(db, a.id)).members.map((m) => m.id)).toEqual([d.id]);
    expect([await canonical(b), await canonical(c)]).toEqual([null, null]);
  });

  it("hides open pairs of deleted records", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    await proposeMatch(agent, { aId: a.id, bId: b.id });
    expect(await listCandidatePairs(db)).toHaveLength(1);
    await deleteEntity(user, b.id);
    expect(await listCandidatePairs(db)).toEqual([]);
  });

  it("undoing puts what a machine proposed back up for decision", async () => {
    const [a, b] = [await person("Ana"), await person("Bia")];
    const j = await proposeMatch(agent, {
      aId: a.id,
      bId: b.id,
      rationale: "Mesma cidade",
      signals: [{ direction: "for", strength: "medium", detail: "Mesma cidade" }],
    });
    await same(a, b);
    await undoDecision(user, j.id);
    const pair = await getPair(db, a.id, b.id);
    expect(pair.judgement).toMatchObject({
      judgement: "pending",
      tier: null,
      rationale: "Mesma cidade",
      proposed_by: "agent:run1",
      decided_by: null,
      deleted_at: null,
    });
    expect(names(pair.signals)).toEqual(["for:manual:medium"]);
    expect(await listCandidatePairs(db)).toHaveLength(1);
    expect([await canonical(a), await canonical(b)]).toEqual([null, null]);
    expect((await rowHistory(db, "match_judgement", j.id)).map((h) => h.action)).toContain("unmerge");

    await undoDecision(user, j.id);
    expect(await listCandidatePairs(db)).toEqual([]);
  });

  it("describes the decision that holds the group", async () => {
    const [a, b] = [await person("A"), await person("B")];
    await same(a, b);
    const { links } = await resolvedGroup(db, b.id);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ tier: "possible", decided_by: "user", rationale: "Conferi as contas" });
    expect([links[0].a.label, links[0].b.label].sort()).toEqual(["A", "B"]);
  });
});

describe("account names", () => {
  it("gives each end of a pair the platform its name needs", async () => {
    const gh = await account("github", "ana_exemplo");
    const rd = (await createEntity(agent, { type: "account", data: { platform: "reddit", handle: "ana_exemplo" } }))
      .entity;
    await proposeMatch(agent, { aId: gh.id, bId: rd.id });
    const platforms = (e: { label: string; data?: unknown }) => [e.label, e.data];
    const ends = [
      ["@ana_exemplo", { platform: "github" }],
      ["@ana_exemplo", { platform: "reddit" }],
    ];

    const [pair] = await listCandidatePairs(db);
    expect([pair.a, pair.b].map(platforms).sort()).toEqual(ends);
    const [judgement] = await listJudgements(db);
    expect([judgement.a, judgement.b].map(platforms).sort()).toEqual(ends);
    expect((await mergePreview(db, gh.id, rd.id)).root.data).toEqual({ platform: "github" });
  });

  it("names accounts with their platform when a merge is refused", async () => {
    const gh = await account("github", "ana_exemplo");
    const rd = await account("reddit", "ana_exemplo");
    const mt = await account("mastodon", "anaexemplo");
    await different(gh, rd);
    await same(gh, mt);
    expect((await resolvedGroup(db, gh.id)).members.map((m) => m.data)).toEqual([{ platform: "mastodon" }]);
    await expect(same(mt, rd)).rejects.toThrow("@ana_exemplo (GitHub) e @ana_exemplo (Reddit)");
  });
});

describe("listCandidatePairs", () => {
  it("turns groups into pairs and hides the decided ones", async () => {
    const [a, b, c] = [await person("Ana"), await person("ana"), await person("ANÁ")];
    expect(await listCandidatePairs(db)).toHaveLength(3);
    await different(a, b);
    expect((await listCandidatePairs(db)).map((p) => p.key)).not.toContain([a.id, b.id].sort().join(":"));
    const j = await same(b, c);
    expect(await listCandidatePairs(db)).toHaveLength(1);
    await undoDecision(user, j.id);
    expect(await listCandidatePairs(db)).toHaveLength(2);
  });

  it("keeps unsure pairs and proposals, with their reasons", async () => {
    const [a, b, c] = [await person("Ana"), await person("Ana"), await person("Caio")];
    await decideMatch(user, { aId: a.id, bId: b.id, judgement: "unsure" });
    await proposeMatch(agent, { aId: a.id, bId: c.id });
    const pairs = await listCandidatePairs(db);
    const find = (x: Entity, y: Entity) => pairs.find((p) => p.key === [x.id, y.id].sort().join(":"))!;
    expect(find(a, b).judgement?.judgement).toBe("unsure");
    expect(find(a, b).reasons.map((r) => r.reason)).toEqual(["proposed", "same_label"]);
    expect(find(a, c).reasons).toEqual([{ reason: "proposed", prop: null, value: "agent:run1" }]);
  });

  it("leaves out accounts of different platforms", async () => {
    const accounts = [await account("github", "a1"), await account("x", "a2"), await account("github", "a3")];
    for (const e of accounts) await addAttribute(user, { entityId: e.id, prop: "display_name", value: "Ana Exemplo" });
    const pairs = await listCandidatePairs(db);
    expect(pairs.map((p) => p.key)).toEqual([[accounts[0].id, accounts[2].id].sort().join(":")]);
  });
});
