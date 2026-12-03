import { describe, expect, it } from "vitest";
import { formatDateTime } from "@/lib/utils";
import { draftOptions } from "./report-options";

const draft = (id: string, title: string, updated_at: string) => ({ id, title, updated_at });

describe("the drafts to choose from", () => {
  it("tell equal titles apart by when each was last changed", () => {
    // New reports of one investigation all start as "Relatório: <investigação>".
    const options = draftOptions([
      draft("r1", "Relatório: Caso", "2026-12-02T20:00:00.000Z"),
      draft("r2", "Relatório: Caso", "2026-11-30T09:30:00.000Z"),
      draft("r3", "Outro", "2026-11-29T09:30:00.000Z"),
    ]);
    expect(options).toEqual([
      { value: "r1", label: `Relatório: Caso · alterado em ${formatDateTime("2026-12-02T20:00:00.000Z")}` },
      { value: "r2", label: `Relatório: Caso · alterado em ${formatDateTime("2026-11-30T09:30:00.000Z")}` },
      { value: "r3", label: "Outro" },
    ]);
    expect(new Set(options.map((o) => o.label)).size).toBe(3);
  });
});
