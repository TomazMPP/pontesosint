import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDriver } from "@/lib/db/testing";
import type { Ctx } from "@/repo/core";
import { createEntity } from "@/repo/entities";
import { createNote, deleteNote } from "@/repo/notes";
import { listPending, type PendingItem, type PendingKind } from "@/repo/review";
import { addAttribute, addRelation, retractAttribute } from "@/repo/statements";
import { loadProposal } from "./proposal";

let db: MemoryDriver;
let user: Ctx;
let agent: Ctx;
let ana: string;

beforeEach(async () => {
  db = new MemoryDriver();
  user = { db, actor: "user" };
  agent = { db, actor: "agent:run1" };
  ana = (await createEntity(user, { type: "person", label: "Ana" })).entity.id;
});

async function pending(kind: PendingKind): Promise<PendingItem> {
  const items = (await listPending(db)).flatMap((g) => g.items);
  return items.find((i) => i.kind === kind)!;
}

describe("loadProposal", () => {
  it("reads an attribute and whose it is", async () => {
    const row = await addAttribute(agent, { entityId: ana, prop: "occupation", value: "Jornalista" });
    expect(await loadProposal(db, await pending("attribute"))).toMatchObject({
      kind: "attribute",
      entity: { id: ana, label: "Ana", type: "person" },
      row: { id: row.id, value: "Jornalista" },
    });
  });

  it("reads a relation from its source", async () => {
    const bia = (await createEntity(user, { type: "person", label: "Bia" })).entity.id;
    await addRelation(agent, { sourceId: bia, targetId: ana, type: "knows" });
    expect(await loadProposal(db, await pending("relation"))).toMatchObject({
      kind: "relation",
      entity: { id: bia },
      row: { direction: "out", other_id: ana, other_label: "Ana" },
    });
  });

  it("reads a note with the names it links to", async () => {
    await createNote(agent, { kind: "hypothesis", title: "Uma só", body: "", entityIds: [ana] });
    const proposal = await loadProposal(db, await pending("note"));
    expect(proposal).toMatchObject({ kind: "note", row: { title: "Uma só", entityIds: [ana] } });
    expect(proposal.kind === "note" && proposal.labels.get(ana)?.label).toBe("Ana");
  });

  it("refuses what left while the list was on screen", async () => {
    const row = await addAttribute(agent, { entityId: ana, prop: "occupation", value: "Jornalista" });
    const attribute = await pending("attribute");
    await retractAttribute(user, row.id, "engano");
    await expect(loadProposal(db, attribute)).rejects.toThrow("não existe mais");

    const note = await createNote(agent, { kind: "note", title: "Pista", body: "" });
    const pendingNote = await pending("note");
    await deleteNote(user, note.id);
    await expect(loadProposal(db, pendingNote)).rejects.toThrow("não existe mais");
  });
});
