import { beforeEach, describe, expect, it } from "vitest";
import type { Entity } from "@/domain/model";
import { MemoryDriver } from "@/lib/db/testing";
import { entityHistory, rowHistory } from "./audit";
import { PermissionError, type Ctx } from "./core";
import { createEntity, deleteEntity } from "./entities";
import { createEvidence } from "./evidence";
import {
  addSignal,
  assess,
  computeSignals,
  decideMatch,
  getPair,
  listCandidatePairs,
  listJudgements,
  proposeMatch,
  resolvedGroup,
  signalStrength,
  undoDecision,
  type Signal,
} from "./matches";
import { addAttribute, addRelation } from "./statements";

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
const owns = (owner: Entity, target: Entity, status: "fact" | "claim" = "claim", evidenceIds?: string[]) =>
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

  it("describes the decision that holds the group", async () => {
    const [a, b] = [await person("A"), await person("B")];
    await same(a, b);
    const { links } = await resolvedGroup(db, b.id);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ tier: "possible", decided_by: "user", rationale: "Conferi as contas" });
    expect([links[0].a.label, links[0].b.label].sort()).toEqual(["A", "B"]);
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
