import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { onTablesChanged } from "@/lib/db/events";
import { entityHistory } from "./audit";
import { NotFoundError, PermissionError, type Ctx } from "./core";
import {
  createEntity,
  deleteEntities,
  entityLabels,
  findExisting,
  getEntity,
  investigationCounts,
  listEntities,
  peopleNamed,
  restoreEntities,
  updateEntity,
} from "./entities";
import { createInvestigation, deleteInvestigation } from "./investigations";
import { addTag } from "./tags";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const person = async (label: string, investigationId?: string) =>
  (await createEntity(user, { type: "person", label, investigationId })).entity;

const labels = async (f: Parameters<typeof listEntities>[1]) => (await listEntities(db, f)).map((e) => e.label).sort();

describe("listEntities", () => {
  it("filters by tag, together with the other filters", async () => {
    const inv = await createInvestigation(user, { title: "Caso" });
    const ana = await person("Ana", inv.id);
    const bruno = await person("Bruno");
    await person("Carla", inv.id);
    const tag = await addTag(user, "entity", [ana.id, bruno.id], "prioridade");
    await addTag(user, "investigation", [inv.id], "prioridade");

    expect(await labels({ tagId: tag.id })).toEqual(["Ana", "Bruno"]);
    expect(await labels({ tagId: tag.id, investigationId: inv.id })).toEqual(["Ana"]);
    expect(await labels({ tagId: tag.id, type: "account" })).toEqual([]);
    expect(await labels({ tagId: "x" })).toEqual([]);
  });

  it("lists only the deleted ones when asked", async () => {
    const ana = await person("Ana");
    await person("Bruno");
    await deleteEntities(user, [ana.id]);
    expect(await labels({})).toEqual(["Bruno"]);
    expect(await labels({ includeDeleted: true })).toEqual(["Ana", "Bruno"]);
    expect(await labels({ deletedOnly: true })).toEqual(["Ana"]);
    expect(await labels({ deletedOnly: true, q: "an" })).toEqual(["Ana"]);
  });

  it("finds text without accents, in substrings and in keys", async () => {
    await person("João da Silva");
    await createEntity(user, { type: "account", data: { platform: "github", handle: "joaodev" } });
    expect(await labels({ q: "joao silva" })).toEqual(["João da Silva"]);
    expect(await labels({ q: "ilva" })).toEqual(["João da Silva"]);
    expect(await labels({ q: "github:joao" })).toEqual(["@joaodev"]);
    expect(await labels({ q: "joao", type: "account" })).toEqual(["@joaodev"]);
  });

  it("treats special characters in the text as data", async () => {
    await person("100% real");
    await person('Ana "Nina" Souza');
    expect(await labels({ q: "100%" })).toEqual(["100% real"]);
    expect(await labels({ q: '"nina"' })).toEqual(['Ana "Nina" Souza']);
    expect(await labels({ q: "souza) OR (real" })).toEqual([]);
    expect(await labels({ q: '"' })).toEqual(['Ana "Nina" Souza']);
    expect(await labels({ q: "   " })).toHaveLength(2);
  });
});

describe("entityLabels", () => {
  it("gives an account the platform its name needs", async () => {
    const ana = await person("Ana");
    const gh = (await createEntity(user, { type: "account", data: { platform: "github", handle: "ana_exemplo" } }))
      .entity;
    const found = await entityLabels(db, [ana.id, gh.id, ana.id]);
    expect(found.get(gh.id)).toEqual({ label: "@ana_exemplo", type: "account", data: { platform: "github" } });
    expect(found.get(ana.id)).toEqual({ label: "Ana", type: "person", data: {} });
  });
});

describe("peopleNamed", () => {
  it("ignores case, accents and spacing, and skips deleted people and other types", async () => {
    const joao = await person("João  Silva");
    const gone = await person("joao silva");
    await person("João Silva Neto");
    await createEntity(user, { type: "organization", label: "Joao Silva" });
    await deleteEntities(user, [gone.id]);
    expect((await peopleNamed(db, " JOAO SILVA ")).map((e) => e.id)).toEqual([joao.id]);
    expect(await peopleNamed(db, "  ")).toEqual([]);
  });
});

describe("investigationCounts", () => {
  it("counts live investigations and leaves out entities in none", async () => {
    const a = await createInvestigation(user, { title: "A" });
    const b = await createInvestigation(user, { title: "B" });
    const ana = await person("Ana", a.id);
    const alone = await person("Só");
    await createEntity(user, { type: "email", label: "x@example.com", data: { address: "x@example.com" }, investigationId: a.id });
    const { entity: mail } = await createEntity(user, {
      type: "email",
      data: { address: "x@example.com" },
      investigationId: b.id,
    });
    const counts = await investigationCounts(db, [ana.id, alone.id, mail.id]);
    expect([...counts].sort()).toEqual([[ana.id, 1], [mail.id, 2]].sort());

    await deleteInvestigation(user, b.id);
    expect((await investigationCounts(db, [mail.id])).get(mail.id)).toBe(1);
    expect((await investigationCounts(db, [])).size).toBe(0);
  });
});

describe("deleting and restoring many", () => {
  it("writes once, with one history entry per changed entity", async () => {
    const ana = await person("Ana");
    const bruno = await person("Bruno");
    let writes = 0;
    const off = onTablesChanged((t) => {
      if (t.has("entity")) writes++;
    });
    await deleteEntities(user, [ana.id, bruno.id, ana.id]);
    off();
    expect(writes).toBe(1);
    expect(await listEntities(db)).toEqual([]);

    await deleteEntities(user, [ana.id]);
    await restoreEntities(user, [ana.id]);
    expect((await getEntity(db, ana.id))?.deleted_at).toBeNull();
    expect((await getEntity(db, bruno.id))?.deleted_at).not.toBeNull();
    const actions = (await entityHistory(db, ana.id)).map((e) => e.action);
    expect(actions).toEqual(["restore", "delete", "create"]);
  });

  it("changes nothing when one of them does not exist", async () => {
    const ana = await person("Ana");
    await expect(deleteEntities(user, [ana.id, "nope"])).rejects.toBeInstanceOf(NotFoundError);
    expect((await getEntity(db, ana.id))?.deleted_at).toBeNull();
  });

  it("is refused to machines", async () => {
    const ana = await person("Ana");
    const agent: Ctx = { db, actor: "agent:run1" };
    await expect(deleteEntities(agent, [ana.id])).rejects.toBeInstanceOf(PermissionError);
    await expect(restoreEntities(agent, [ana.id])).rejects.toBeInstanceOf(PermissionError);
  });
});

describe("keys of a record", () => {
  const account = (data: Record<string, string>) =>
    createEntity(user, { type: "account", label: data.handle, data: { platform: "x", ...data } });
  const keysOf = async (id: string) =>
    (await db.select<{ key: string }>("SELECT key FROM entity_key WHERE entity_id = ? ORDER BY key", [id])).map((r) => r.key);

  it("keeps an account found by its handle after its id turns up", async () => {
    const { entity } = await account({ handle: "ana" });
    await updateEntity(user, entity.id, { data: { platform: "x", handle: "ana", platform_id: "12" } });
    expect(await keysOf(entity.id)).toEqual(["account:x#12", "account:x:ana"]);
    expect((await getEntity(db, entity.id))?.dedupe_key).toBe("account:x#12");

    const again = await account({ handle: "@Ana" });
    expect(again).toMatchObject({ created: false, entity: { id: entity.id } });
    expect((await account({ platform_id: "12" })).entity.id).toBe(entity.id);
    expect((await account({ handle: "ana", platform_id: "12" })).entity.id).toBe(entity.id);
  });

  it("finds by the handle a record made with its id", async () => {
    const { entity } = await account({ handle: "ana", platform_id: "12" });
    expect((await account({ handle: "ANA" })).entity.id).toBe(entity.id);
    expect((await findExisting(db, "account", "@ana", { platform: "twitter", handle: "ana" }))?.id).toBe(entity.id);
    expect(await findExisting(db, "account", "@bia", { platform: "x", handle: "bia" })).toBeNull();
  });

  it("takes the same handle with another id for another account", async () => {
    const first = (await account({ handle: "ana", platform_id: "12" })).entity;
    const second = await account({ handle: "ana", platform_id: "99" });
    expect(second.created).toBe(true);
    expect(await keysOf(second.entity.id)).toEqual(["account:x#99"]);
    // The handle stays with the record that had it first.
    expect((await account({ handle: "ana" })).entity.id).toBe(first.id);
  });

  it("drops the keys a record no longer has", async () => {
    const { entity } = await account({ handle: "ana", platform_id: "12" });
    await updateEntity(user, entity.id, { data: { platform: "x", handle: "ana_2", platform_id: "12" } });
    expect(await keysOf(entity.id)).toEqual(["account:x#12", "account:x:ana_2"]);
    expect((await account({ handle: "ana" })).created).toBe(true);
  });

  it("refuses a main key another record holds and leaves it the others", async () => {
    await account({ handle: "ana", platform_id: "12" });
    const bia = (await account({ handle: "bia" })).entity;
    await expect(
      updateEntity(user, bia.id, { data: { platform: "x", handle: "bia", platform_id: "12" } }),
    ).rejects.toThrow("Já existe uma entidade com esse identificador: ana");
    await expect(updateEntity(user, bia.id, { data: { platform: "x", handle: "ana" } })).rejects.toThrow(": ana");

    // A secondary key stays with whoever holds it: renaming is not refused.
    const carla = (await account({ handle: "carla", platform_id: "7" })).entity;
    await updateEntity(user, carla.id, { data: { platform: "x", handle: "bia", platform_id: "7" } });
    expect(await keysOf(carla.id)).toEqual(["account:x#7"]);
    expect((await account({ handle: "bia" })).entity.id).toBe(bia.id);
    expect(await keysOf(bia.id)).toEqual(["account:x:bia"]);
  });

  it("still saves a record keyed by older rules whose main key another holds", async () => {
    const owner = (await account({ platform_id: "12" })).entity;
    const old = (await account({ handle: "ana" })).entity;
    // Keyed by its handle when its id came in, before ids led the keys.
    db.raw.exec(
      `UPDATE entity SET data = '{"platform":"x","handle":"ana","platform_id":"12"}' WHERE id = '${old.id}'`,
    );

    await updateEntity(user, old.id, { label: "Ana" });
    expect(await getEntity(db, old.id)).toMatchObject({ label: "Ana", dedupe_key: "account:x:ana" });
    expect(await keysOf(old.id)).toEqual(["account:x:ana"]);
    expect(await keysOf(owner.id)).toEqual(["account:x#12"]);

    // Moving to a free id takes it; moving back to the taken one is refused.
    await updateEntity(user, old.id, { data: { platform: "x", handle: "ana", platform_id: "13" } });
    expect((await getEntity(db, old.id))?.dedupe_key).toBe("account:x#13");
    await expect(
      updateEntity(user, old.id, { data: { platform: "x", handle: "ana", platform_id: "12" } }),
    ).rejects.toThrow("Já existe uma entidade com esse identificador");
  });

  it("leaves a record keyed by older rules without a key when all are taken", async () => {
    const owner = (await account({ platform_id: "12" })).entity;
    const old = (await account({ handle: "ana" })).entity;
    db.raw.exec(`UPDATE entity SET data = '{"platform":"x","platform_id":"12"}' WHERE id = '${old.id}'`);
    await updateEntity(user, old.id, { label: "Ana" });
    expect((await getEntity(db, old.id))?.dedupe_key).toBeNull();
    expect(await keysOf(old.id)).toEqual([]);
    expect(await keysOf(owner.id)).toEqual(["account:x#12"]);
  });

  it("mends missing keys when a record is saved unchanged", async () => {
    const { entity } = await account({ handle: "ana", platform_id: "12" });
    db.raw.exec("DELETE FROM entity_key");
    await updateEntity(user, entity.id, {});
    expect(await keysOf(entity.id)).toEqual(["account:x#12", "account:x:ana"]);
    const audit = await db.select<{ action: string }>("SELECT action FROM audit_log WHERE row_id = ?", [entity.id]);
    expect(audit.map((r) => r.action)).toEqual(["create"]);
  });

  it("gives other selectors one key and people none", async () => {
    const mail = (await createEntity(user, { type: "email", label: "Ana@Example.com" })).entity;
    const ana = await person("Ana");
    expect(await keysOf(mail.id)).toEqual(["email:ana@example.com"]);
    expect(await keysOf(ana.id)).toEqual([]);
  });

  it("finds a deleted record, to be restored", async () => {
    const { entity } = await account({ handle: "ana", platform_id: "12" });
    await deleteEntities(user, [entity.id]);
    expect((await account({ handle: "ana" })).entity).toMatchObject({ id: entity.id, deleted_at: expect.any(String) });
  });
});
