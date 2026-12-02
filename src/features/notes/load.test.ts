import { beforeEach, describe, expect, it } from "vitest";
import { NOTE_KINDS } from "@/domain/model";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { cite, createEvidence } from "@/repo/evidence";
import { createInvestigation } from "@/repo/investigations";
import { createNote, deleteNote } from "@/repo/notes";
import { loadNotes, visibleNotes } from "./load";

let db: MemoryDriver;
let user: Ctx;

beforeEach(() => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
});

describe("loadNotes", () => {
  it("reads an entity's notes with names, citation counts and where they came from", async () => {
    const ana = (await createEntity(user, { type: "person", label: "Ana" })).entity;
    const bia = (await createEntity(user, { type: "person", label: "Bia" })).entity;
    const inv = await createInvestigation(user, { title: "Caso" });
    const ev = await createEvidence(user, { kind: "text", title: "Página" });
    const note = await createNote(user, { body: "a", investigationId: inv.id, entityIds: [ana.id, bia.id] });
    await createNote(user, { body: "de outra pessoa", entityIds: [bia.id] });
    await cite(user, { evidenceId: ev.id, targetType: "note", targetId: note.id });

    const found = await loadNotes(db, { entityId: ana.id });
    expect(found.notes.map((n) => n.id)).toEqual([note.id]);
    expect(found.labels.get(bia.id)?.label).toBe("Bia");
    expect(found.citations.get(note.id)).toBe(1);
    expect(found.investigations.get(inv.id)).toBe("Caso");
    expect((await loadNotes(db, { investigationId: inv.id })).investigations.size).toBe(0);
  });

  it("names the entity even when it has no notes", async () => {
    const ana = (await createEntity(user, { type: "person", label: "Ana" })).entity;
    expect((await loadNotes(db, { entityId: ana.id })).labels.get(ana.id)?.label).toBe("Ana");
  });
});

describe("visibleNotes", () => {
  it("filters by kind and deletion but always shows the focused note", async () => {
    const note = await createNote(user, { body: "a" });
    const hypothesis = await createNote(user, { kind: "hypothesis", body: "b" });
    const gone = await createNote(user, { body: "c" });
    await deleteNote(user, gone.id);
    const { notes } = await loadNotes(db, {});
    const ids = (f: Partial<Parameters<typeof visibleNotes>[1]>) =>
      visibleNotes(notes, { kinds: NOTE_KINDS, kind: "all", showDeleted: false, ...f })
        .map((n) => n.id)
        .sort();

    expect(ids({})).toEqual([note.id, hypothesis.id].sort());
    expect(ids({ kind: "hypothesis" })).toEqual([hypothesis.id]);
    expect(ids({ kinds: ["hypothesis"] })).toEqual([hypothesis.id]);
    expect(ids({ showDeleted: true })).toHaveLength(3);
    expect(ids({ kind: "hypothesis", focusNoteId: gone.id })).toEqual([hypothesis.id, gone.id].sort());
  });
});
