import { describe, expect, it } from "vitest";
import {
  NOTHING_TO_REPORT,
  parseReportDoc,
  type BlockNode,
  type GraphImageNode,
  type ReportDoc,
  type SectionKey,
} from "./doc";
import { appendBlock, saysNothing } from "./insert";

const para = (text?: string): BlockNode =>
  text === undefined ? { type: "paragraph" } : { type: "paragraph", content: [{ type: "text", text }] };

const picture: GraphImageNode = {
  type: "graphImage",
  attrs: { id: "g1", canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: "a".repeat(64), caption: "Grafo" },
};

function doc(sections: [SectionKey, BlockNode[]][]): ReportDoc {
  return {
    schemaVersion: 1,
    meta: { title: "Relatório", investigationId: "i1" },
    content: { type: "doc", content: sections.map(([key, content]) => ({ type: "section", attrs: { key }, content })) },
  };
}

/** A paragraph that only cites, with or without "Nada a relatar." before the citation. */
const cites = (text?: string): BlockNode => ({
  type: "paragraph",
  content: [
    ...(text === undefined ? [] : [{ type: "text" as const, text }]),
    { type: "citation", attrs: { evidenceId: "e1", evidenceSha256: null } },
  ],
});

const graphOf = (d: ReportDoc) => d.content.content.find((s) => s.attrs.key === "graph")?.content;

describe("a section that says nothing", () => {
  it("is empty, or one paragraph that is blank or says there is nothing to report", () => {
    for (const content of [[], [para()], [para("  ")], [para(NOTHING_TO_REPORT)], [para(` ${NOTHING_TO_REPORT} `)]]) {
      expect(saysNothing(content)).toBe(true);
    }
    for (const content of [
      [para("Um grafo")],
      [para(), para()],
      [picture],
      [para(NOTHING_TO_REPORT), picture],
      [cites()],
      [cites(`${NOTHING_TO_REPORT} `)],
    ]) {
      expect(saysNothing(content)).toBe(false);
    }
  });
});

describe("appending a block", () => {
  it("takes the place of what said nothing, then goes to the end", () => {
    const start = doc([
      ["summary", [para("texto")]],
      ["graph", [para(NOTHING_TO_REPORT)]],
    ]);
    const once = appendBlock(start, "graph", picture);
    expect(graphOf(once)).toEqual([picture]);
    const twice = appendBlock(once, "graph", { ...picture, attrs: { ...picture.attrs, id: "g2" } });
    expect(graphOf(twice)?.map((n) => n.attrs?.id)).toEqual(["g1", "g2"]);
    expect(graphOf(start)).toEqual([para(NOTHING_TO_REPORT)]);
    expect(() => parseReportDoc(twice)).not.toThrow();
  });

  it("keeps what the section already says", () => {
    const next = appendBlock(doc([["graph", [para("Antes da imagem")]]]), "graph", picture);
    expect(graphOf(next)).toEqual([para("Antes da imagem"), picture]);
  });

  it("keeps a paragraph that cites evidence, even when it says there is nothing to report", () => {
    for (const said of [cites(), cites(`${NOTHING_TO_REPORT} `)]) {
      const next = appendBlock(doc([["graph", [said]]]), "graph", picture);
      expect(graphOf(next)).toEqual([said, picture]);
    }
  });

  it("adds a missing section in its place", () => {
    const next = appendBlock(
      doc([
        ["summary", []],
        ["timeline", []],
        ["evidence", []],
      ]),
      "graph",
      picture,
    );
    expect(next.content.content.map((s) => s.attrs.key)).toEqual(["summary", "timeline", "graph", "evidence"]);
    expect(graphOf(next)).toEqual([picture]);
  });
});
