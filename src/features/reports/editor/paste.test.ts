import { Fragment, Slice } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { cites, HASH, para, words } from "@/repo/report-testing";
import { cleanSlice, isLink } from "./paste";
import { editorState, find, schema, suggests } from "./testing";

describe("isLink", () => {
  it("accepts full http(s) addresses only", () => {
    expect(isLink("https://exemplo.org/a?b=1")).toBe(true);
    expect(isLink("http://exemplo.org")).toBe(true);
    for (const href of ["javascript:alert(1)", "data:text/html,x", "file:///c:/x", "/relativo", "mailto:a@b.co", "", null]) {
      expect(isLink(href)).toBe(false);
    }
    expect(isLink(`https://exemplo.org/${"a".repeat(2048)}`)).toBe(false);
  });
});

describe("cleanSlice", () => {
  const linked = (href: string) => schema.text("texto", [schema.marks.link.create({ href })]);

  it("keeps web links and turns the others into text", () => {
    const paragraph = schema.nodes.paragraph.create(null, [
      linked("https://exemplo.org/"),
      schema.text(" "),
      linked("javascript:alert(1)"),
    ]);
    const { content } = cleanSlice(new Slice(Fragment.from(paragraph), 1, 1));
    const texts = content.firstChild!.children.map((n) => [n.text, n.marks.length]);
    expect(texts).toEqual([
      ["texto", 1],
      [" texto", 0],
    ]);
  });

  it("gives pasted blocks no id of another block, and keeps references", () => {
    const state = editorState({
      summary: [para(words("a"), cites("e1", { table: "attribute", id: "a1" })), { type: "timeline", attrs: { items: [] } }],
    });
    const at = find(state.doc, (n) => n.attrs.key === "summary");
    const summary = state.doc.nodeAt(at)!;
    const { content } = cleanSlice(new Slice(summary.content, 0, 0));
    expect(content.content.map((n) => n.attrs.id)).toEqual([null, null]);
    expect(content.firstChild!.lastChild!.attrs).toMatchObject({
      evidenceId: "e1",
      evidenceSha256: HASH,
      statement: { table: "attribute", id: "a1" },
    });
  });

  it("drops the envelope of sections and suggestions, with their open levels", () => {
    const state = editorState({
      summary: [para(words("primeiro")), suggests(para(words("proposto")), para(words("e mais")))],
    });
    const { doc } = state;
    const from = find(doc, (n) => n.textContent === "primeiro" && n.isTextblock) + 3;
    const to = find(doc, (n) => n.textContent === "e mais" && n.isTextblock) + 3;
    const copied = doc.slice(from, to, true);
    expect([copied.openStart, copied.openEnd]).toEqual([2, 3]);
    const slice = cleanSlice(copied);
    expect(slice.content.content.map((n) => `${n.type.name}:${n.textContent}`)).toEqual([
      "paragraph:imeiro",
      "paragraph:proposto",
      "paragraph:e ",
    ]);
    expect([slice.openStart, slice.openEnd]).toEqual([1, 1]);
    const target = find(doc, (n) => n.attrs.key === "profile") + 2;
    const next = state.apply(state.tr.replace(target, target, slice));
    next.doc.check();
    expect(next.doc.nodeAt(target - 2)!.textContent).toBe("imeiropropostoe ");
  });
});

describe("elements on the clipboard", () => {
  // A stand-in for the DOM element: the rule only reads one attribute.
  const parse = (name: string, attrs: unknown) => {
    const rule = schema.nodes[name].spec.parseDOM!.find((r) => "getAttrs" in r && r.getAttrs)!;
    const data = typeof attrs === "string" ? attrs : JSON.stringify(attrs);
    return (rule.getAttrs as (el: unknown) => unknown)({ getAttribute: () => data });
  };

  it("are read when they are valid", () => {
    const attrs = { evidenceId: "e1", evidenceSha256: null };
    expect(parse("citation", attrs)).toMatchObject(attrs);
    expect(parse("evidenceTable", { evidenceIds: ["e1"], columns: ["title"] })).toMatchObject({ columns: ["title"] });
  });

  it("are refused when they are not", () => {
    expect(parse("citation", "nada")).toBe(false);
    expect(parse("citation", { evidenceId: "e1", evidenceSha256: "curto" })).toBe(false);
    expect(parse("graphImage", { canvasId: "c", assetSha256: "https://exemplo.org/x.png", caption: "" })).toBe(false);
  });

  it("never bring a section or a suggestion", () => {
    for (const name of ["section", "suggestion"]) expect(schema.nodes[name].spec.parseDOM ?? []).toEqual([]);
    expect(schema.nodes.image).toBeUndefined();
  });
});
