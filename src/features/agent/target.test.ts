import { describe, expect, it } from "vitest";
import { Harness } from "@/agent/testing";
import { getTask } from "@/agent/tasks";
import { listCanvases } from "@/repo/canvas";
import { createInvestigation } from "@/repo/investigations";
import { createReport } from "@/repo/reports";
import { pickedTarget, sessionTarget, startBlock, targetOptions } from "./target";

describe("targetOptions", () => {
  it("lists the canvases and the drafts of the investigation, not the final ones", async () => {
    const h = new Harness();
    const inv = (await createInvestigation(h.user, { title: "Caso" })).id;
    const other = (await createInvestigation(h.user, { title: "Outro" })).id;
    const [canvas] = await listCanvases(h.db, inv);
    const draft = await createReport(h.user, { investigationId: inv, title: "Rascunho" });
    const done = await createReport(h.user, { investigationId: inv, title: "Pronto" });
    await createReport(h.user, { investigationId: other, title: "De outro caso" });
    await h.db.execute("UPDATE report SET status = 'final' WHERE id = ?", [done.id]);

    expect(await targetOptions(h.db, "canvas", inv)).toEqual([
      { value: canvas!.id, label: canvas!.name, hint: "0 nós" },
    ]);
    const now = "2026-12-03T10:00:00.000Z";
    await h.db.execute(
      "INSERT INTO canvas_node (id, canvas_id, kind, label, x, y, created_at, updated_at) VALUES ('n', ?, 'text', 'Nota', 0, 0, ?, ?)",
      [canvas!.id, now, now],
    );
    expect((await targetOptions(h.db, "canvas", inv))[0]?.hint).toBe("1 nó");
    expect(await targetOptions(h.db, "report", inv)).toEqual([{ value: draft.id, label: "Rascunho" }]);
  });
});

describe("pickedTarget", () => {
  const options = [
    { value: "a", label: "A" },
    { value: "b", label: "B" },
  ];

  it("keeps the pick while it is listed, and takes the only option there is", () => {
    expect(pickedTarget(options, "b")).toBe("b");
    expect(pickedTarget(options, "gone")).toBeNull();
    expect(pickedTarget(options, undefined)).toBeNull();
    expect(pickedTarget([options[0]!], undefined)).toBe("a");
    expect(pickedTarget([], "a")).toBeNull();
  });
});

describe("startBlock", () => {
  it("asks for an investigation and for the pick the task needs", () => {
    expect(startBlock(getTask("username_search"), false, null)).toBeNull();
    expect(startBlock(getTask("resolve_identities"), false, null)).toContain("dentro de uma investigação");
    expect(startBlock(getTask("resolve_identities"), true, null)).toBeNull();
    expect(startBlock(getTask("investigate"), false, null)).toContain("dentro de uma investigação");
    expect(startBlock(getTask("investigate"), true, null)).toBeNull();
    expect(startBlock(getTask("organize_canvas"), false, "c")).toContain("dentro de uma investigação");
    expect(startBlock(getTask("organize_canvas"), true, null)).toBe("Escolha o canvas.");
    expect(startBlock(getTask("suggest_report"), true, null)).toBe("Escolha o relatório.");
    expect(startBlock(getTask("suggest_report"), true, "r")).toBeNull();
  });
});

describe("sessionTarget", () => {
  it("sends only what the task works on", () => {
    expect(sessionTarget("canvas", "c")).toEqual({ canvasId: "c" });
    expect(sessionTarget("report", "r")).toEqual({ reportId: "r" });
    expect(sessionTarget(undefined, "x")).toBeUndefined();
    expect(sessionTarget("canvas", null)).toBeUndefined();
  });
});
