import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WMN_LICENSE } from "./attribution";
import { canonicalJson, sha256Hex } from "./canonical";
import { parseReportDoc, SECTION_KEYS, webUrl } from "./doc";
import { escapeHtml, toHtml } from "./html";
import { exportName, formatMoment, plain, type IRBlock, type IRInline, type ReportIR } from "./ir";
import { escapeMarkdown, toMarkdown } from "./markdown";

const HASH = "a".repeat(64);

function ir(blocks: IRBlock[], over: Partial<ReportIR> = {}): ReportIR {
  return {
    schemaVersion: 1,
    reportId: "r1",
    title: "Relatório",
    investigation: "Caso",
    version: 1,
    draft: false,
    date: "2026-12-02T10:00:00.000Z",
    authorLabel: null,
    tlp: null,
    sections: [{ key: "summary", number: 1, title: "Sumário executivo", blocks }],
    sources: [],
    attributions: [],
    ...over,
  };
}

function linked(text: string, href: string): IRInline {
  return { type: "text", text, marks: [], href };
}

/** A document whose summary holds these nodes. */
function doc(content: unknown[], keys: readonly string[] = SECTION_KEYS) {
  return {
    schemaVersion: 1,
    meta: { title: "Relatório", investigationId: "i1" },
    content: {
      type: "doc",
      content: keys.map((key) => ({ type: "section", attrs: { key }, content: key === "summary" ? content : [] })),
    },
  };
}

const HOSTILE = [
  "# título",
  "1. item",
  "- item",
  "+ item",
  "* item",
  "> citação",
  "---",
  "===",
  "**negrito** _itálico_ ~~riscado~~ `código`",
  "[texto](javascript:alert(1))",
  "![x](https://rastreador.example/a.png)",
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "| a | b |",
  "[^1]: nota",
  "&lt;b&gt; &#60;",
  "https://site.example www.site.example",
  "$x$ \\ ```",
  '#eval("1") $ @ref <label> *x* #image("a.png")',
  "linha\r\n\r\n# outra",
];

describe("document schema", () => {
  it("accepts a document with every section", () => {
    expect(parseReportDoc(doc([{ type: "paragraph", content: [{ type: "text", text: "oi" }] }])).meta.title).toBe(
      "Relatório",
    );
  });

  it("refuses sections out of order or repeated", () => {
    expect(() => parseReportDoc(doc([], ["profile", "summary"]))).toThrow("fora de ordem");
    expect(() => parseReportDoc(doc([], ["summary", "summary"]))).toThrow("fora de ordem");
  });

  it("refuses unknown nodes, versions and links that are not http", () => {
    expect(() => parseReportDoc(doc([{ type: "html", content: "<b>" }]))).toThrow("inválido");
    expect(() => parseReportDoc({ ...doc([]), schemaVersion: 2 })).toThrow("versão");
    const link = (href: string) =>
      doc([
        {
          type: "paragraph",
          content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href } }] }],
        },
      ]);
    for (const href of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,x", "file:///etc/passwd"]) {
      expect(() => parseReportDoc(link(href))).toThrow("inválido");
    }
    expect(() => parseReportDoc(link("https://exemplo.org"))).not.toThrow();
  });

  it("drops attributes it does not know", () => {
    const parsed = parseReportDoc(doc([{ type: "paragraph", onclick: "x", attrs: { id: "p1", style: "x" } }]));
    const summary = parsed.content.content.find((s) => s.attrs.key === "summary")!;
    expect(summary.content[0]).toEqual({ type: "paragraph", attrs: { id: "p1" } });
  });

  it("refuses a tree that is too deep", () => {
    let node: unknown = { type: "paragraph" };
    for (let i = 0; i < 5000; i++) node = { type: "blockquote", content: [node] };
    expect(() => parseReportDoc(doc([node]))).toThrow("níveis demais");
  });

  it("keeps only plain web addresses", () => {
    expect(webUrl("https://exemplo.org/a b")).toBe("https://exemplo.org/a%20b");
    const long = `https://exemplo.org/${"x".repeat(8000)}`;
    for (const href of ["javascript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "//x", long, "", null]) {
      expect(webUrl(href)).toBeNull();
    }
  });
});

describe("canonical JSON", () => {
  it("does not depend on the order of the keys", async () => {
    const a = canonicalJson({ b: [1, { d: null, c: "é" }], a: undefined });
    expect(a).toBe(canonicalJson({ b: [1, { c: "é", d: null }] }));
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

describe("Markdown", () => {
  it.each(HOSTILE)("keeps %j as text", (text) => {
    const out = toMarkdown(ir([{ type: "paragraph", inlines: [plain(text)] }]));
    const line = out.split("\n\n").find((part) => part.startsWith(escapeMarkdown(text).slice(0, 4)))!;
    expect(line).not.toMatch(/^(#|>|[-+*=]|\d+[.)]\s|```|\|)/);
    expect(line).not.toContain("<");
    expect(line).not.toMatch(/(^|[^\\])[[\]*_`~|]/);
    expect(line).not.toContain("://");
    expect(line).not.toContain("www.");
    expect(line).not.toContain("\n");
  });

  it("does not let a list marker come from two pieces of text", () => {
    const out = toMarkdown(ir([{ type: "paragraph", inlines: [plain("1"), plain(". item")] }]));
    expect(out).toContain("\n1\\. item\n");
  });

  it("shows the whole address of a link, and only web addresses", () => {
    const at = (href: string) => toMarkdown(ir([{ type: "paragraph", inlines: [linked("aqui", href)] }]));
    expect(at("https://exemplo.org/a")).toContain("aqui (<https://exemplo.org/a>)");
    expect(at("https://exemplo.org/a>b|c")).toContain("(<https://exemplo.org/a%3Eb%7Cc>)");
    expect(at("javascript:alert(1)")).not.toContain("javascript");
  });

  it("keeps code inside its fence and its container", () => {
    const code: IRBlock = { type: "code", text: "a\n```\n# b\r<script>" };
    const out = toMarkdown(ir([{ type: "quote", blocks: [code] }]));
    expect(out).toContain("> ````\n> a\n> ```\n> # b\n> <script>\n> ````");
  });

  it("keeps a table in its cells", () => {
    const table: IRBlock = { type: "table", headers: ["A|B"], widths: [1], rows: [[[plain("x | y\nz")]]] };
    expect(toMarkdown(ir([table]))).toContain("| A\\|B |\n| --- |\n| x \\| y z |");
  });

  it("numbers the sources and prints each footnote once", () => {
    const ref = (first: boolean): IRInline => ({ type: "ref", n: 1, first, locator: null });
    const source = { n: 1, evidenceId: "e1", title: "1. Página", footnote: "1. Página. exemplo.org.", fields: [] };
    const out = toMarkdown(ir([{ type: "paragraph", inlines: [ref(true), plain(" "), ref(false)] }], { sources: [source] }));
    expect(out).toContain("\\[E-1\\][^E-1] \\[E-1\\]\n");
    expect(out).toContain("### \\[E-1\\] 1\\. Página");
    expect(out).toContain("[^E-1]: 1\\. Página. exemplo.org.");
  });
});

describe("HTML", () => {
  it.each(HOSTILE)("keeps %j as text", (text) => {
    const out = toHtml(ir([{ type: "paragraph", inlines: [plain(text)] }], { title: text }), new Map());
    expect(out).toContain(`<p>${escapeHtml(text)}</p>`);
    expect(out).not.toMatch(/<script|<img|<iframe|javascript:alert\(1\)["']/);
    expect(out.match(/<h1>/g)).toHaveLength(1);
  });

  it("escapes every quote", () => {
    expect(escapeHtml(`"><svg onload='x'>&amp;`)).toBe("&quot;&gt;&lt;svg onload=&#39;x&#39;&gt;&amp;amp;");
  });

  it("shows the whole address of a link, and only web addresses", () => {
    const at = (href: string) => toHtml(ir([{ type: "paragraph", inlines: [linked("aqui", href)] }]), new Map());
    expect(at("https://exemplo.org/?a=1&b=\"")).toContain(">https://exemplo.org/?a=1&amp;b=%22</a>");
    expect(at("javascript:alert(1)")).not.toContain("javascript");
  });

  it("has a closed policy, no script and no remote address to load", () => {
    const image: IRBlock = { type: "image", sha256: HASH, alt: 'a"b', caption: "Grafo" };
    const out = toHtml(ir([image]), new Map([[HASH, "QUJD"]]));
    expect(out).toContain("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    expect(out).toContain('<img alt="a&quot;b" src="data:image/png;base64,QUJD">');
    expect(out).not.toMatch(/<script|src="http|url\(/);
    expect(() => toHtml(ir([image]), new Map())).toThrow("não está no cofre");
  });

  it("marks a draft in the page and in the file name", () => {
    const draft = ir([], { draft: true, version: 0, title: "../Caso: x" });
    expect(toHtml(draft, new Map())).toContain('<div class="draft">RASCUNHO</div>');
    expect(toMarkdown(draft)).toMatch(/^\*\*RASCUNHO\*\*/);
    expect(exportName(draft)).toBe("RASCUNHO-Caso-x");
    expect(exportName(ir([]))).toBe("Relatório-v1");
  });
});

describe("values", () => {
  it("drops control and bidirectional characters", () => {
    expect(plain("a\u0000b\u202Ec\u2066d")).toEqual(plain("abcd"));
  });

  it("prints dates in UTC", () => {
    expect(formatMoment("2026-12-02T10:05:59.000Z")).toBe("02/12/2026 10:05 UTC");
    expect(formatMoment("2026-12-02")).toBe("02/12/2026");
    expect(formatMoment("2026-12")).toBe("12/2026");
    expect(formatMoment("2026")).toBe("2026");
    expect(formatMoment("ontem")).toBe("ontem");
  });
});

describe("WhatsMyName", () => {
  it("copies the license of the pinned dataset", () => {
    const path = `${import.meta.dirname}/../../../src-tauri/resources/wmn/wmn-data.json`;
    expect(WMN_LICENSE).toEqual(JSON.parse(readFileSync(path, "utf8")).license);
  });
});
