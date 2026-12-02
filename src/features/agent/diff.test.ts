import { describe, expect, it } from "vitest";
import { diffRows } from "./diff";

describe("diffRows", () => {
  it("marks what changes and keeps the order of the fields", () => {
    expect(diffRows({ Entidade: "Ana", Status: "Alegação" }, { Entidade: "Ana", Status: "Fato" })).toEqual([
      { label: "Entidade", before: "Ana", after: "Ana", changed: false },
      { label: "Status", before: "Alegação", after: "Fato", changed: true },
    ]);
  });

  it("shows a field that only one side has", () => {
    expect(diffRows({ Nome: "Ana" }, { Situação: "Excluída" })).toEqual([
      { label: "Nome", before: "Ana", after: null, changed: true },
      { label: "Situação", before: null, after: "Excluída", changed: true },
    ]);
  });

  it("writes out what nobody would see", () => {
    expect(diffRows({}, { Valor: "a\u202eb\u{e0041}\nc" })[0].after).toBe("a[U+202E]b[U+E0041]\nc");
  });

  it("takes anything that is not a list of fields as empty", () => {
    expect(diffRows(null, "x")).toEqual([]);
    expect(diffRows({}, { Lista: [1] })[0].after).toBe("[1]");
  });
});
