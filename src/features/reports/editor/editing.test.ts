import { NodeSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { NOTHING_TO_REPORT, type GraphImageNode } from "@/domain/report/doc";
import { cites, para, words } from "@/repo/report-testing";
import type { ReportIssue } from "@/repo/report-validate";
import { editableNode } from "./actions";
import { insertBlock, insertInline, moveBlock } from "./blocks";
import { keepsSections } from "./guard";
import { IssueMarks, issuePosition, positionOf, showIssues } from "./issues";
import { outline } from "./outline";
import { acceptSuggestion, appendBlocks, rejectSuggestion } from "./suggestions";
import { cursorIn, editorState, find, findText, schema, shape, suggests } from "./testing";

const isSuggestion = (node: { type: { name: string } }) => node.type.name === "suggestion";

describe("suggestions", () => {
  const state = editorState({
    summary: [para(words("antes")), suggests(para(words("um")), para(words("dois"))), para(words("depois"))],
    profile: [suggests(para(words("só")))],
  });
  const at = find(state.doc, isSuggestion);

  it("accepting keeps the text in its place", () => {
    const { doc } = state.apply(acceptSuggestion(state, at)!);
    doc.check();
    expect(shape(doc, "summary")).toEqual(["paragraph:antes", "paragraph:um", "paragraph:dois", "paragraph:depois"]);
    expect(shape(doc, "profile")).toEqual(["suggestion:só"]);
  });

  it("rejecting removes it", () => {
    const { doc } = state.apply(rejectSuggestion(state, at)!);
    expect(shape(doc, "summary")).toEqual(["paragraph:antes", "paragraph:depois"]);
  });

  it("rejecting the only block leaves a line to write on", () => {
    const only = find(state.doc, (n) => isSuggestion(n) && n.textContent === "só");
    const { doc } = state.apply(rejectSuggestion(state, only)!);
    doc.check();
    expect(shape(doc, "profile")).toEqual(["paragraph:"]);
  });

  it("does nothing elsewhere", () => {
    const elsewhere = findText(state.doc, "antes");
    expect(acceptSuggestion(state, elsewhere)).toBeNull();
    expect(rejectSuggestion(state, elsewhere)).toBeNull();
  });

  it("that arrive while open go to the end of their section", () => {
    const node = suggests(para(words("novo")));
    const tr = appendBlocks(state, [
      { section: "summary", node },
      { section: "networks", node },
    ]);
    const { doc } = state.apply(tr);
    doc.check();
    expect(shape(doc, "summary").at(-1)).toBe("suggestion:novo");
    expect(shape(doc, "networks")).toEqual(["paragraph:", "suggestion:novo"]);
  });

  it("a canvas picture takes the place of a section that says nothing", () => {
    const image = (caption: string): GraphImageNode => ({
      type: "graphImage",
      attrs: { canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: "a".repeat(64), caption },
    });
    const start = editorState({
      summary: [para(words("texto"))],
      graph: [para(words(NOTHING_TO_REPORT))],
      networks: [],
    });
    const { doc } = start.apply(
      appendBlocks(start, [
        { section: "graph", node: image("um") },
        { section: "graph", node: image("dois") },
        { section: "networks", node: image("três") },
        { section: "summary", node: image("quatro") },
      ]),
    );
    doc.check();
    const captions = (key: string) => {
      const out: string[] = [];
      doc.forEach((section) => {
        if (section.attrs.key !== key) return;
        section.forEach((n) => out.push(n.type.name === "graphImage" ? n.attrs.caption : `${n.type.name}:${n.textContent}`));
      });
      return out;
    };
    expect(captions("graph")).toEqual(["um", "dois"]);
    expect(captions("networks")).toEqual(["três"]);
    expect(captions("summary")).toEqual(["paragraph:texto", "quatro"]);
  });

  it("a canvas picture keeps a line that cites evidence", () => {
    const start = editorState({ graph: [para(words(`${NOTHING_TO_REPORT} `), cites("e1"))] });
    const { doc } = start.apply(
      appendBlocks(start, [
        {
          section: "graph",
          node: {
            type: "graphImage",
            attrs: { canvasId: "c1", viewport: { x: 0, y: 0, zoom: 1 }, assetSha256: "a".repeat(64), caption: "um" },
          },
        },
      ]),
    );
    doc.check();
    expect(shape(doc, "graph")).toEqual([`paragraph:${NOTHING_TO_REPORT} `, "graphImage:"]);
    expect(find(doc, (n) => n.type.name === "citation")).toBeGreaterThan(0);
  });
});

describe("blocks", () => {
  const rule = () => schema.nodes.horizontalRule.create();
  const card = () => schema.nodes.entityCard.create({ entityId: "n1", fields: [] });

  it("go after the current one", () => {
    const state = cursorIn(editorState({ summary: [para(words("a")), para(words("b"))] }), "a");
    const next = state.apply(insertBlock(state, card())!);
    expect(shape(next.doc, "summary")).toEqual(["paragraph:a", "entityCard:", "paragraph:b"]);
    expect((next.selection as NodeSelection).node.type.name).toBe("entityCard");
  });

  it("take the place of an empty line", () => {
    const base = editorState({ summary: [] });
    const at = find(base.doc, (n) => n.attrs.key === "summary") + 1;
    const state = base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at)));
    expect(shape(state.apply(insertBlock(state, rule())!).doc, "summary")).toEqual(["horizontalRule:"]);
  });

  it("move within their section and stop at its edges", () => {
    const state = cursorIn(editorState({ summary: [para(words("a")), para(words("bcd"))] }), "bcd");
    const up = state.apply(moveBlock(state, -1)!);
    up.doc.check();
    expect(shape(up.doc, "summary")).toEqual(["paragraph:bcd", "paragraph:a"]);
    expect(up.selection.$from.parent.textContent).toBe("bcd");
    expect(moveBlock(up, -1)).toBeNull();
    const back = up.apply(moveBlock(up, 1)!);
    expect(shape(back.doc, "summary")).toEqual(["paragraph:a", "paragraph:bcd"]);
    expect(moveBlock(back, 1)).toBeNull();
  });

  it("stay selected when moved as a whole", () => {
    const base = editorState({
      summary: [para(words("a")), { type: "entityCard", attrs: { entityId: "n1", fields: [] } }],
    });
    const at = find(base.doc, (n) => n.type.name === "entityCard");
    const state = base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at)));
    const next = state.apply(moveBlock(state, -1)!);
    expect(shape(next.doc, "summary")).toEqual(["entityCard:", "paragraph:a"]);
    expect((next.selection as NodeSelection).node.type.name).toBe("entityCard");
  });
});

describe("citations", () => {
  const citation = () => schema.nodes.citation.create({ evidenceId: "ev1" });

  it("go after the selected text, which stays", () => {
    const state = cursorIn(editorState({ summary: [para(words("ab"))] }), "ab");
    const next = state.apply(insertInline(state, citation())!);
    next.doc.check();
    const paragraph = next.doc.nodeAt(find(next.doc, (n) => n.textContent === "ab" && n.type.name === "paragraph"))!;
    expect(paragraph.children.map((n) => n.type.name)).toContain("citation");
  });

  it("do not enter code nor replace a block", () => {
    const code = editorState({ summary: [{ type: "codeBlock", content: [{ type: "text", text: "ab" }] }] });
    expect(insertInline(cursorIn(code, "ab"), citation())).toBeNull();
    const base = editorState({ summary: [{ type: "entityCard", attrs: { entityId: "n1", fields: [] } }] });
    const at = find(base.doc, (n) => n.type.name === "entityCard");
    const state = base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at)));
    expect(insertInline(state, citation())).toBeNull();
  });
});

describe("editing", () => {
  const base = editorState({
    summary: [
      para(words("texto"), cites("ev1")),
      { type: "keyJudgment", attrs: { likelihood: "likely", confidence: "low", basis: [] }, content: [words("julgamento")] },
      suggests(para(words("sugestão"))),
    ],
  });
  const selected = (name: string) => {
    const at = find(base.doc, (n) => n.type.name === name);
    return base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at)));
  };

  it("takes the selected node", () => {
    expect(editableNode(selected("citation"))?.attrs.evidenceId).toBe("ev1");
  });

  it("takes the judgment around the cursor", () => {
    expect(editableNode(cursorIn(base, "julgamento"))?.type.name).toBe("keyJudgment");
  });

  it("takes neither text nor a suggestion", () => {
    expect(editableNode(selected("paragraph"))).toBeNull();
    expect(editableNode(selected("suggestion"))).toBeNull();
    expect(editableNode(cursorIn(base, "sugestão"))).toBeNull();
  });
});

describe("sections", () => {
  it("cannot be removed, repeated or moved", () => {
    const { doc, tr } = editorState({ summary: [para(words("a"))] });
    const at = find(doc, (n) => n.attrs.key === "summary");
    const summary = doc.nodeAt(at)!;
    expect(keepsSections(doc, tr.delete(at, at + summary.nodeSize).doc)).toBe(false);
    expect(keepsSections(doc, tr.insert(at, summary).insert(at, summary).doc)).toBe(false);
  });

  it("can be written in", () => {
    const { doc, tr } = editorState({ summary: [para(words("a"))] });
    expect(keepsSections(doc, tr.insertText("mais", findText(doc, "a") + 1).doc)).toBe(true);
  });
});

describe("outline", () => {
  it("lists sections and their headings", () => {
    const { doc } = editorState({
      scope: [{ type: "heading", attrs: { level: 2 }, content: [words("Método")] }],
      profile: [
        { type: "heading", attrs: { level: 1 }, content: [] },
        { type: "blockquote", content: [{ type: "heading", attrs: { level: 3 }, content: [words("Dentro")] }] },
      ],
    });
    const items = outline(doc);
    expect(items.filter((i) => i.level > 0).map((i) => [i.level, i.title])).toEqual([
      [2, "Método"],
      [3, "Dentro"],
    ]);
    expect(items.filter((i) => i.level === 0)).toHaveLength(12);
    for (const item of items.filter((i) => i.level > 0)) {
      expect(doc.nodeAt(item.pos)!.textContent).toBe(item.title);
    }
  });
});

describe("validator findings", () => {
  const base = editorState({ summary: [para(words("a")), para(words("b"), words("c"))] });
  const state = base.reconfigure({ plugins: IssueMarks.config.addProseMirrorPlugins!.call({} as never) });
  const at = state.doc.children.findIndex((s) => s.attrs.key === "summary");
  const issue = (path: number[]): ReportIssue => ({
    level: "block",
    code: "section_missing",
    message: "",
    section: "summary",
    path,
  });

  it("find their node by path", () => {
    expect(state.doc.nodeAt(positionOf(state.doc, [at])!)!.attrs.key).toBe("summary");
    expect(state.doc.nodeAt(positionOf(state.doc, [at, 1])!)!.textContent).toBe("bc");
    expect(state.doc.nodeAt(positionOf(state.doc, [at, 1, 0])!)!.isText).toBe(true);
    expect(positionOf(state.doc, [])).toBeNull();
    expect(positionOf(state.doc, [at, 9])).toBeNull();
  });

  it("follow the text as it changes", () => {
    const findings = [issue([at]), issue([at, 1])];
    const shown = state.apply(showIssues(state, findings));
    const edited = shown.apply(shown.tr.insertText("mais texto ", findText(shown.doc, "a") + 1));
    const pos = issuePosition(edited, findings[1], 1)!;
    expect(edited.doc.nodeAt(pos)!.textContent).toBe("bc");
    expect(edited.doc.nodeAt(issuePosition(edited, findings[0], 0)!)!.attrs.key).toBe("summary");
  });
});
