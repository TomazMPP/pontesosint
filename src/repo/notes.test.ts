import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import { onTablesChanged } from "@/lib/db/events";
import { recentAudit } from "./audit";
import type { Ctx } from "./core";
import { createEntity } from "./entities";
import { createNote, deleteNote, getNote, listNotes, updateNote } from "./notes";
import { listAttributes } from "./statements";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

const person = async (label: string) => (await createEntity(user, { type: "person", label })).entity;

describe("getNote", () => {
  it("returns the note with its entities, deleted or not, and null when missing", async () => {
    const ana = await person("Ana");
    const note = await createNote(user, { body: "Texto", entityIds: [ana.id] });
    expect(await getNote(db, note.id)).toMatchObject({ body: "Texto", entityIds: [ana.id], deleted_at: null });
    await deleteNote(user, note.id);
    expect((await getNote(db, note.id))?.deleted_at).not.toBeNull();
    expect(await listNotes(db)).toHaveLength(0);
    expect(await listNotes(db, { includeDeleted: true })).toHaveLength(1);
    expect(await getNote(db, "x")).toBeNull();
  });
});

describe("updateNote", () => {
  it("saves text and links in one transaction and audits both", async () => {
    const ana = await person("Ana");
    const bia = await person("Bia");
    const note = await createNote(user, { body: "Antes", entityIds: [ana.id] });

    const seen = new Set<string>();
    const off = onTablesChanged((t) => t.forEach((name) => seen.add(name)));
    await updateNote(user, note.id, { body: "Depois", entityIds: [bia.id] });
    off();

    expect(await getNote(db, note.id)).toMatchObject({ body: "Depois", entityIds: [bia.id] });
    expect([...seen]).toEqual(expect.arrayContaining(["note", "note_entity", "audit_log"]));
    const audit = await recentAudit(db, { limit: 3 });
    expect(audit.map((e) => [e.action, e.tbl])).toEqual([
      ["link", "note_entity"],
      ["unlink", "note_entity"],
      ["update", "note"],
    ]);
  });

  it("writes nothing when nothing changed", async () => {
    const ana = await person("Ana");
    const note = await createNote(user, { body: "Texto", entityIds: [ana.id] });
    const before = (await recentAudit(db)).length;
    await updateNote(user, note.id, { body: "Texto", entityIds: [ana.id] });
    expect((await recentAudit(db)).length).toBe(before);
  });

  it("refuses to empty a note", async () => {
    const note = await createNote(user, { title: "Título", body: "" });
    await expect(updateNote(user, note.id, { title: "  " })).rejects.toThrow("A nota está vazia");
    await updateNote(user, note.id, { title: null, body: "Texto" });
    expect(await getNote(db, note.id)).toMatchObject({ title: null, body: "Texto" });
  });

  it("changes a hypothesis state without creating any statement", async () => {
    const ana = await person("Ana");
    const note = await createNote(user, { kind: "hypothesis", body: "Usa este e-mail", entityIds: [ana.id] });
    await updateNote(user, note.id, { hypothesisState: "supported" });
    expect((await getNote(db, note.id))?.hypothesis_state).toBe("supported");
    expect(await listAttributes(db, ana.id, { includeRetracted: true })).toEqual([]);
  });
});
