import { describe, expect, it } from "vitest";
import type { CanvasCommand } from "@/domain/canvas";
import { marksOf, proposalOf } from "./proposal";

const event = (commands: CanvasCommand[], added: string[], relationIds: string[] = [], touched = added) =>
  ({
    type: "agent",
    batch: { canvasId: "c", baseVersion: 1, actor: "agent:run1", label: "Agente: x", rationale: "x", commands },
    result: { ok: true, version: 2, nodeIds: touched, relationIds },
    addedNodeIds: added,
  }) as const;

const group: CanvasCommand = { op: "group", nodeIds: ["a", "b", "c"], label: "G" };

describe("proposalOf", () => {
  it("says what the batch did, without counting the group as a node", () => {
    const p = proposalOf(event([group], ["a", "b", "c", "d", "e", "g"], ["r1", "r2"]));
    expect(p?.summary).toBe("Agente adicionou 5 nós, agrupou 3 e propôs 2 relações");
    expect(p).toMatchObject({ runId: "run1", label: "Agente: x", rationale: "x" });
  });

  it("uses the singular and names a layout", () => {
    expect(proposalOf(event([], ["a"]))?.summary).toBe("Agente adicionou 1 nó");
    expect(proposalOf(event([], [], ["r"]))?.summary).toBe("Agente propôs 1 relação");
    const layout: CanvasCommand = { op: "layout", algorithm: "stress", scope: { kind: "unpinned" } };
    expect(proposalOf(event([layout], [], [], ["a"]))?.summary).toBe("Agente arrumou o canvas");
  });

  it("does not exist for a batch that leaves nothing behind", () => {
    expect(proposalOf(event([{ op: "highlight", nodeIds: ["a"] }], []))).toBeNull();
  });
});

describe("marksOf", () => {
  it("joins what every open proposal points at", () => {
    const marks = marksOf([
      { nodeIds: ["a"], relationIds: ["r"] },
      { nodeIds: ["a", "b"], relationIds: [] },
    ]);
    expect([...marks.nodeIds]).toEqual(["a", "b"]);
    expect([...marks.relationIds]).toEqual(["r"]);
  });
});
