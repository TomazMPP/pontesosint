import { describe, expect, it } from "vitest";
import { canonicalJson } from "@/domain/report/canonical";
import { REQUIRED_SECTIONS, SECTION_KEYS, type BlockNode, type ReportDoc } from "@/domain/report/doc";
import { cites, HASH, para, words } from "@/repo/report-testing";
import { fromEditor, toEditor } from "./mapping";
import { reportDoc, schema, suggests } from "./testing";

const everyBlock: BlockNode[] = [
  { type: "heading", attrs: { level: 2 }, content: [words("Título")] },
  para(
    { type: "text", text: "forte", marks: [{ type: "bold" }] },
    { type: "text", text: "site", marks: [{ type: "link", attrs: { href: "https://exemplo.org/" } }] },
    { type: "hardBreak" },
    cites("e1", { table: "attribute", id: "a1" }),
    cites("e2", undefined, null),
  ),
  { type: "bulletList", content: [{ type: "listItem", content: [para(words("item"))] }] },
  { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [para(words("três"))] }] },
  { type: "blockquote", content: [para(words("citado"))] },
  { type: "codeBlock", content: [{ type: "text", text: "x = 1" }] },
  { type: "horizontalRule" },
  { type: "entityCard", attrs: { entityId: "n1", fields: ["location"] } },
  { type: "timeline", attrs: { items: [{ table: "relation", id: "r1" }] } },
  { type: "graphImage", attrs: { canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: HASH, caption: "Rede" } },
  { type: "evidenceTable", attrs: { evidenceIds: ["e1"], columns: ["title"] } },
  { type: "keyJudgment", attrs: { likelihood: "likely", confidence: "high", basis: ["e1"] }, content: [words("usa X")] },
];

function load(doc: ReportDoc) {
  const node = schema.nodeFromJSON(toEditor(doc));
  node.check();
  return node;
}

/** The document as the editor would save it, untouched. */
function roundTrip(doc: ReportDoc): ReportDoc {
  return fromEditor(load(doc).toJSON(), doc.meta);
}

function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds);
  if (typeof value !== "object" || value === null) return value;
  const entries = Object.entries(value).map(([key, v]) => [key, withoutIds(v)] as const);
  return Object.fromEntries(
    entries.filter(([key, v]) => key !== "id" && !(key === "attrs" && Object.keys(v as object).length === 0)),
  );
}

describe("report document in the editor", () => {
  it("comes back equal, with ids", () => {
    const doc = reportDoc({ summary: everyBlock, profile: [suggests(para(words("proposta")))] });
    const back = roundTrip(doc);
    const strip = (d: ReportDoc) => d.content.content.map((s) => ({ key: s.attrs.key, content: withoutIds(s.content) }));
    // A real id is not a block id: statements and timeline items keep theirs.
    const text = canonicalJson(back);
    expect(text).toContain('"id":"a1"');
    expect(text).toContain('"id":"r1"');
    expect(strip(back)).toEqual(strip(doc));
  });

  it("opens the same twice: what it filled is kept", () => {
    const first = roundTrip(reportDoc({ summary: everyBlock }));
    expect(canonicalJson(roundTrip(first))).toBe(canonicalJson(first));
  });

  it("gives every block an id", () => {
    const missing: string[] = [];
    load(reportDoc({ summary: everyBlock })).descendants((node) => {
      if ("id" in node.attrs && !node.attrs.id) missing.push(node.type.name);
    });
    expect(missing).toEqual([]);
  });

  it("shows an empty section as an empty line and saves it empty", () => {
    const doc = reportDoc({});
    expect(load(doc).firstChild!.firstChild!.type.name).toBe("paragraph");
    expect(roundTrip(doc).content.content.every((s) => s.content.length === 0)).toBe(true);
  });

  it("adds the required sections that are missing, in order", () => {
    const doc = reportDoc({});
    doc.content.content = doc.content.content.filter((s) => s.attrs.key === "evidence" || s.attrs.key === "summary");
    expect(roundTrip(doc).content.content.map((s) => s.attrs.key)).toEqual([...REQUIRED_SECTIONS]);
    expect(roundTrip(reportDoc({})).content.content.map((s) => s.attrs.key)).toEqual([...SECTION_KEYS]);
  });

  it("drops a list start the document does not accept", () => {
    const json = load(reportDoc({ summary: everyBlock })).toJSON();
    const summary = json.content.find((s: { attrs: { key: string } }) => s.attrs.key === "summary");
    const list = summary.content.find((n: { type: string }) => n.type === "orderedList");
    for (const start of [-4, 2_000_000, 1.5]) {
      list.attrs.start = start;
      expect(() => fromEditor(json, reportDoc({}).meta)).not.toThrow();
    }
  });

  it("drops the marks of code, which the editor cannot hold", () => {
    const code: BlockNode = {
      type: "codeBlock",
      content: [{ type: "text", text: "x", marks: [{ type: "bold" }] }],
    };
    expect(load(reportDoc({ summary: [code] })).textContent).toContain("x");
  });

  it("refuses what is not a report", () => {
    const { meta } = reportDoc({});
    expect(() => fromEditor({ type: "doc", content: [{ type: "paragraph" }] }, meta)).toThrow();
    expect(() => fromEditor({ type: "doc" }, { ...meta, title: "" })).toThrow();
  });
});
