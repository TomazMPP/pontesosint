import { beforeEach, describe, expect, it } from "vitest";
import { createEntity } from "./entities";
import { createEvidence, deleteEvidence } from "./evidence";
import { imageOptions, mainCanvasId, statementOptions, timelineOptions } from "./report-editor";
import { previewReport } from "./report-resolve";
import { addAttribute, retractAttribute } from "./statements";
import { cites, docWith, HASH, para, reportFixture, words, type Fixture } from "./report-testing";

let f: Fixture;

beforeEach(async () => {
  f = await reportFixture();
});

describe("statementOptions", () => {
  it("offers what the evidence is cited for, with its state", async () => {
    const [option, ...others] = await statementOptions(f.db, f.investigation.id, f.page.id);
    expect(others).toEqual([]);
    expect(option).toMatchObject({
      ref: { table: "attribute", id: f.city.id },
      citationId: expect.any(String),
      text: "Ana, Localização: Recife",
      status: f.city.status,
      review: "accepted",
    });
  });

  it("leaves retracted statements out", async () => {
    await retractAttribute(f.user, f.city.id, "errado");
    expect(await statementOptions(f.db, f.investigation.id, f.page.id)).toEqual([]);
  });
});

describe("timelineOptions", () => {
  it("offers dated accepted facts, events and evidence, oldest first", async () => {
    const base = { entityId: f.ana.id, investigationId: f.investigation.id, evidenceIds: [f.page.id] };
    const born = await addAttribute(f.user, { ...base, prop: "birth_date", value: "1990-04-02" });
    const { entity: event } = await createEntity(f.user, {
      type: "event",
      label: "Feira",
      data: { date: "2020-05-01" },
      investigationId: f.investigation.id,
      role: "related",
    });
    const options = await timelineOptions(f.db, f.investigation.id);
    expect(options.map((o) => [o.item.table, o.item.id, o.date])).toEqual([
      ["attribute", born.id, "1990-04-02"],
      ["entity", event.id, "2020-05-01"],
      ["evidence", f.page.id, "2026-11-30T10:00:00.000Z"],
    ]);
  });

  it("leaves pending facts out", async () => {
    await addAttribute(
      { db: f.db, actor: "tool:run1" },
      { entityId: f.ana.id, prop: "birth_date", value: "1990", investigationId: f.investigation.id, evidenceIds: [f.page.id] },
    );
    const tables = (await timelineOptions(f.db, f.investigation.id)).map((o) => o.item.table);
    expect(tables).toEqual(["evidence"]);
  });
});

describe("images", () => {
  it("offers the PNG files of the investigation", async () => {
    const base = { kind: "screenshot" as const, investigationId: f.investigation.id };
    const png = await createEvidence(f.user, { ...base, title: "Grafo", sha256: "b".repeat(64), mime: "image/png" });
    const gone = await createEvidence(f.user, { ...base, title: "Velho", sha256: "c".repeat(64), mime: "image/png" });
    await deleteEvidence(f.user, gone.id);
    await createEvidence(f.user, { ...base, title: "Foto", sha256: "d".repeat(64), mime: "image/jpeg" });
    expect(await imageOptions(f.db, f.investigation.id)).toEqual([
      { id: png.id, title: "Grafo", sha256: "b".repeat(64) },
    ]);
  });

  it("belong to the canvas of the investigation", async () => {
    expect(await mainCanvasId(f.db, f.investigation.id)).toEqual(expect.any(String));
    expect(await mainCanvasId(f.db, "outra")).toBeNull();
  });
});

describe("previewReport", () => {
  it("numbers the text before the suggestions and shows blocks by id", async () => {
    const other = await createEvidence(f.user, {
      kind: "webpage",
      title: "Outra",
      sha256: HASH,
      investigationId: f.investigation.id,
    });
    const doc = docWith(f.investigation.id, {
      summary: [
        {
          type: "suggestion",
          attrs: { runId: "run1", createdAt: "2026-12-01T10:00:00.000Z", tainted: false },
          content: [para(words("proposta "), cites(other.id))],
        },
      ],
      profile: [{ type: "entityCard", attrs: { id: "card", entityId: f.ana.id, fields: ["location"] } }],
    });
    const view = await previewReport(f.db, doc);
    expect([...view.numbers]).toEqual([
      [f.page.id, 1],
      [other.id, 2],
    ]);
    expect(view.shown.get("card")?.map((b) => b.type)).toEqual(["heading", "table"]);
    expect(view.data.evidence.get(other.id)?.title).toBe("Outra");
  });
});
