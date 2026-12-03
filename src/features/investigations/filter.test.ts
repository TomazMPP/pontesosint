import { describe, expect, it } from "vitest";
import type { Investigation } from "@/domain/model";
import { filterInvestigations, isOpen, viewOptions } from "./filter";

const row = (title: string, over: Partial<Investigation> = {}): Investigation => ({
  id: title,
  title,
  purpose: null,
  summary: null,
  status: "active",
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
  deleted_at: null,
  ...over,
});

const rows = [
  row("Operação Ponte", { purpose: "Verificação de identidade" }),
  row("Pausada", { status: "paused" }),
  row("Encerrada", { status: "closed" }),
  row("Arquivada", { status: "archived" }),
  row("Excluída", { deleted_at: "2026-12-02T00:00:00.000Z" }),
];
const titles = (view: Parameters<typeof filterInvestigations>[1], text = "") =>
  filterInvestigations(rows, view, text).map((i) => i.title);

describe("filterInvestigations", () => {
  it("shows active and paused ones by default, never the deleted", () => {
    expect(titles("open")).toEqual(["Operação Ponte", "Pausada"]);
    expect(titles("active")).toEqual(["Operação Ponte"]);
    expect(titles("closed")).toEqual(["Encerrada"]);
    expect(titles("archived")).toEqual(["Arquivada"]);
    expect(titles("deleted")).toEqual(["Excluída"]);
  });

  it("leaves a deleted case out of the open view, whatever its status", () => {
    const deleted = [row("Pausada excluída", { status: "paused", deleted_at: "2026-12-02T00:00:00.000Z" })];
    expect(filterInvestigations(deleted, "open", "")).toEqual([]);
    expect(filterInvestigations(deleted, "paused", "")).toEqual([]);
    expect(isOpen("active") && isOpen("paused")).toBe(true);
    expect(isOpen("closed") || isOpen("archived")).toBe(false);
  });

  it("matches title, purpose and summary ignoring accents and case", () => {
    expect(titles("open", "operacao")).toEqual(["Operação Ponte"]);
    expect(titles("open", " IDENTIDADE ")).toEqual(["Operação Ponte"]);
    expect(titles("open", "nada")).toEqual([]);
  });
});

describe("viewOptions", () => {
  it("labels each view and counts what it holds", () => {
    expect(viewOptions(rows).map((o) => `${o.label} ${o.hint}`)).toEqual([
      "Ativas e pausadas 2",
      "Ativas 1",
      "Pausadas 1",
      "Encerradas 1",
      "Arquivadas 1",
      "Excluídas 1",
    ]);
  });
});
