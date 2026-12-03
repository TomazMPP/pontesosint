import { beforeEach, describe, expect, it } from "vitest";
import { NOTHING_TO_REPORT, type ReportDoc, type SectionKey, type SuggestionNode } from "@/domain/report/doc";
import { appendBlock } from "@/domain/report/insert";
import { para, reportFixture, words, type Fixture } from "@/repo/report-testing";
import {
  createReport,
  deleteReport,
  getReport,
  insertGraphImage,
  saveDraft,
  type AddedBlock,
  type Report,
} from "@/repo/reports";
import { Draft, type SaveState } from "./draft";

let f: Fixture;
let report: Report;
/** The document on screen. */
let screen: ReportDoc;
let states: SaveState[];
let appended: AddedBlock[];
let draft: Draft;

beforeEach(async () => {
  f = await reportFixture();
  report = await createReport(f.user, { investigationId: f.investigation.id, title: "Relatório" });
  screen = report.doc;
  states = [];
  appended = [];
  draft = new Draft(f.user, report, {
    read: () => screen,
    append: (added) => {
      appended.push(...added);
      for (const { section, node } of added) {
        screen = node.type === "graphImage" ? appendBlock(screen, section, node) : withNode(screen, section, node);
      }
      draft.touch();
    },
    onStatus: ({ state }) => states.push(state),
  });
});

const stored = async () => (await getReport(f.db, report.id))!;

function withNode(doc: ReportDoc, key: SectionKey, node: SuggestionNode): ReportDoc {
  const content = doc.content.content.map((s) => (s.attrs.key === key ? { ...s, content: [...s.content, node] } : s));
  return { ...doc, content: { ...doc.content, content } };
}

function titled(doc: ReportDoc, title: string): ReportDoc {
  return { ...doc, meta: { ...doc.meta, title } };
}

function type(title: string) {
  screen = titled(screen, title);
  draft.touch();
}

const proposal: SuggestionNode = {
  type: "suggestion",
  attrs: { runId: "run1", createdAt: "2026-12-01T10:00:00.000Z", tainted: false },
  content: [para(words("proposta"))],
};

const image = { canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: "b".repeat(64), caption: "Grafo" };
const graphOf = (doc: ReportDoc) => doc.content.content.find((s) => s.attrs.key === "graph")!.content;

async function agentWrites() {
  const now = await stored();
  await saveDraft({ db: f.db, actor: "agent:run1" }, report.id, withNode(now.doc, "summary", proposal), now.updated_at);
}

describe("saving", () => {
  it("writes nothing when nothing changed", async () => {
    expect(await draft.flush()).toBe(true);
    expect((await stored()).updated_at).toBe(report.updated_at);
    expect(states).toEqual(["saved"]);
  });

  it("stores what is on screen", async () => {
    type("Novo");
    expect(await draft.flush()).toBe(true);
    expect((await stored()).title).toBe("Novo");
    expect(states).toEqual(["dirty", "saving", "saved"]);
  });

  it("saves one at a time, in order", async () => {
    type("Um");
    const first = draft.flush();
    type("Dois");
    expect(await Promise.all([first, draft.flush()])).toEqual([true, true]);
    expect((await stored()).title).toBe("Dois");
    expect(draft.status.state).toBe("saved");
  });

  it("stays unsaved when the text changed meanwhile", async () => {
    type("Um");
    const saving = draft.flush();
    type("Dois");
    await saving;
    expect(draft.status.state).toBe("dirty");
  });

  it("says why it failed and can try again", async () => {
    type("");
    expect(await draft.flush()).toBe(false);
    expect(draft.status).toEqual({ state: "error", error: expect.any(String) });
    type("Novo");
    expect(await draft.flush()).toBe(true);
  });

  it("does not write to a deleted report", async () => {
    await deleteReport(f.user, report.id);
    type("Novo");
    expect(await draft.flush()).toBe(false);
    expect(draft.status.state).toBe("error");
  });
});

describe("another writer", () => {
  it("adds suggestions to what is on screen", async () => {
    type("Meu");
    await agentWrites();
    draft.absorb(await stored());
    expect(appended).toEqual([{ section: "summary", node: proposal }]);
    expect(await draft.flush()).toBe(true);
    const row = await stored();
    expect(row.title).toBe("Meu");
    expect(JSON.stringify(row.doc)).toContain("proposta");
  });

  it("is found out when saving", async () => {
    type("Meu");
    await agentWrites();
    expect(await draft.flush()).toBe(true);
    const row = await stored();
    expect(row.title).toBe("Meu");
    expect(JSON.stringify(row.doc)).toContain("proposta");
  });

  it("stops the saving when it changed the text", async () => {
    await saveDraft(f.user, report.id, titled(report.doc, "Outro"), report.updated_at);
    type("Meu");
    expect(await draft.flush()).toBe(false);
    expect(draft.status.state).toBe("conflict");
    expect((await stored()).title).toBe("Outro");
    expect(await draft.keepMine()).toBe(true);
    expect((await stored()).title).toBe("Meu");
    expect(draft.status.state).toBe("saved");
  });

  it("adds a canvas picture to what is on screen, in place of the line that says nothing", async () => {
    type("Meu");
    expect(graphOf(screen)).toEqual([para(words(NOTHING_TO_REPORT))]);
    await insertGraphImage(f.user, report.id, image);
    draft.absorb(await stored());
    expect(appended).toEqual([{ section: "graph", node: { type: "graphImage", attrs: { id: expect.any(String), ...image } } }]);
    expect(await draft.flush()).toBe(true);
    const row = await stored();
    expect(row.title).toBe("Meu");
    expect(graphOf(row.doc)).toEqual([appended[0].node]);
    expect(draft.status.state).toBe("saved");
  });

  it("takes a canvas picture in when saving over it", async () => {
    type("Meu");
    await insertGraphImage(f.user, report.id, image);
    expect(await draft.flush()).toBe(true);
    const row = await stored();
    expect(row.title).toBe("Meu");
    expect(graphOf(row.doc).map((n) => n.type)).toEqual(["graphImage"]);
  });

  it("is not itself: an older read is ignored", async () => {
    const old = await stored();
    type("Novo");
    await draft.flush();
    draft.absorb(old);
    draft.absorb(await stored());
    expect(draft.status.state).toBe("saved");
  });
});
