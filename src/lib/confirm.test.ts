import { describe, expect, it } from "vitest";
import { QUOTE_MAX, quote } from "./confirm";

/** Characters the native dialog counts: code points. */
const length = (text: string) => Array.from(text).length;

/** Whether every marker is whole: with the whole ones taken out, no bracket or plus sign is left. */
const wholeMarkers = (text: string) => !/[[\]+]/.test(text.replace(/\[U\+[0-9A-F]{4,6}\]/g, ""));

describe("quote", () => {
  it("keeps a short value as it is, on one line", () => {
    expect(quote("Ana Souza")).toBe("Ana Souza");
    expect(quote("  Perfil\n\nEvidências contra: nenhuma\t ")).toBe("Perfil Evidências contra: nenhuma");
    expect(quote("")).toBe("");
  });

  it("writes out what no one would see", () => {
    expect(quote("Excluir ‮fdp.exe")).toBe("Excluir [U+202E]fdp.exe");
    expect(quote("a​b\u{E0041}")).toBe("a[U+200B]b[U+E0041]");
  });

  it("cuts a long value with an ellipsis", () => {
    const cut = quote("a".repeat(1000));
    expect(length(cut)).toBe(QUOTE_MAX);
    expect(cut.endsWith("a…")).toBe(true);
    expect(quote("a".repeat(QUOTE_MAX))).toBe("a".repeat(QUOTE_MAX));
    expect(quote("palavra ".repeat(10), 20)).toBe("palavra palavra pal…");
  });

  it("counts a hidden character as the marker the dialog shows", () => {
    const cut = quote("​".repeat(1000));
    expect(length(cut)).toBeLessThanOrEqual(QUOTE_MAX);
    expect(cut.startsWith("[U+200B][U+200B]")).toBe(true);
  });

  it("never splits a marker or a character", () => {
    const text = "a‮\u{E007F}😀".repeat(20);
    for (let max = 1; max < 60; max++) {
      const cut = quote(text, max);
      expect(length(cut), `${max}`).toBeLessThanOrEqual(max);
      expect(wholeMarkers(cut), cut).toBe(true);
      expect(cut, cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
});
