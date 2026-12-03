import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visible } from "@/agent/visible";
import { clip, QUOTE_MAX, quote } from "./confirm";

/** Characters the native dialog counts: code points. */
const length = (text: string) => Array.from(text).length;

/** Whether every marker is whole: with the whole ones taken out, no bracket or plus sign is left. */
const wholeMarkers = (text: string) => !/[[\]+]/.test(text.replace(/\[U\+[0-9A-F]{4,6}\]/g, ""));

/**
 * The ranges the Rust test walks `native_confirm` against (`UNSEEN_IN_TS` in
 * src-tauri/src/commands.rs). Reading them here holds both sides to one list.
 */
function nativeRanges(): [number, number][] {
  const source = readFileSync(`${import.meta.dirname}/../../src-tauri/src/commands.rs`, "utf8");
  const table = /const UNSEEN_IN_TS: &\[\(u32, u32\)\] = &\[([^\]]*)\];/.exec(source)?.[1] ?? "";
  return Array.from(table.matchAll(/\((0x[0-9A-F]+), (0x[0-9A-F]+)\)/g), ([, from, to]) => [Number(from), Number(to)]);
}

describe("quote", () => {
  it("writes out exactly what the native dialog writes out", () => {
    const ranges = nativeRanges();
    expect(ranges.length).toBeGreaterThan(0);
    const differ: string[] = [];
    for (let code = 0; code <= 0x10ffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const char = String.fromCodePoint(code);
      const hex = code.toString(16).toUpperCase().padStart(4, "0");
      const native = ranges.some(([from, to]) => from <= code && code <= to) && !"\n\r\t".includes(char);
      if ((quote(char) === `[U+${hex}]`) !== native) differ.push(`U+${hex}`);
    }
    expect(differ).toEqual([]);
  });

  it("keeps a short value as it is, on one line", () => {
    expect(quote("Ana Souza")).toBe("Ana Souza");
    expect(quote("  Perfil\n\nEvidências contra: nenhuma\t ")).toBe("Perfil Evidências contra: nenhuma");
    expect(quote("")).toBe("");
  });

  it("writes out what no one would see", () => {
    expect(quote("Excluir \u202Efdp.exe")).toBe("Excluir [U+202E]fdp.exe");
    expect(quote("a\u200Bb\u{E0041}")).toBe("a[U+200B]b[U+E0041]");
  });

  it("cuts a long value with an ellipsis", () => {
    const cut = quote("a".repeat(1000));
    expect(length(cut)).toBe(QUOTE_MAX);
    expect(cut.endsWith("a…")).toBe(true);
    expect(quote("a".repeat(QUOTE_MAX))).toBe("a".repeat(QUOTE_MAX));
    expect(quote("palavra ".repeat(10), 20)).toBe("palavra palavra pal…");
  });

  it("counts a hidden character as the marker the dialog shows", () => {
    const cut = quote("\u200B".repeat(1000));
    expect(length(cut)).toBeLessThanOrEqual(QUOTE_MAX);
    expect(cut.startsWith("[U+200B][U+200B]")).toBe(true);
  });

  it("never splits a marker or a character", () => {
    const text = "a\u202E\u{E007F}😀".repeat(20);
    for (let max = 1; max < 60; max++) {
      const cut = quote(text, max);
      expect(length(cut), `${max}`).toBeLessThanOrEqual(max);
      expect(wholeMarkers(cut), cut).toBe(true);
      expect(cut, cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
});

describe("clip", () => {
  it("keeps line breaks and counts the tail in the limit", () => {
    expect(clip("Antes\nValor: Recife", 100)).toBe("Antes\nValor: Recife");
    expect(clip("Antes\nValor: Recife", 12, "… (mais)")).toBe("Ante… (mais)");
    expect(length(clip("x".repeat(50), 20, "… (mais)"))).toBe(20);
  });

  it("never splits a marker or a character", () => {
    const text = visible("a\u{202E}\u{E007F}😀\n".repeat(20));
    for (let max = 3; max < 60; max++) {
      const cut = clip(text, max, "…");
      expect(length(cut), `${max}`).toBeLessThanOrEqual(max);
      expect(wholeMarkers(cut), cut).toBe(true);
      expect(cut, cut).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });
});
