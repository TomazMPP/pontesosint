import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { onTablesChanged } from "@/lib/db/events";
import { entityHistory } from "./audit";
import { NotFoundError, PermissionError, type Ctx } from "./core";
import {
  createEntity,
  deleteEntities,
  entityLabels,
  getEntity,
  investigationCounts,
  listEntities,
  peopleNamed,
  restoreEntities,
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
