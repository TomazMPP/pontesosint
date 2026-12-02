import { beforeEach, describe, expect, it } from "vitest";
import { useEdits } from "./edits";

const { setPatch, clearSaved } = useEdits.getState();
const patchOf = (id: string) => useEdits.getState().patches[id];

beforeEach(() => useEdits.setState({ patches: {} }));

describe("unsaved evidence edits", () => {
  it("drops the saved fields of that evidence only", () => {
    setPatch("a", { title: "Novo", kind: "image" });
    setPatch("b", { title: "Novo" });
    clearSaved("a", { title: "Novo", kind: "image" });
    expect(patchOf("a")).toEqual({});
    expect(patchOf("b")).toEqual({ title: "Novo" });
  });

  it("keeps what was typed while the save ran", () => {
    const saved = { title: "Novo", publishedAt: "2026-12-02" };
    setPatch("a", saved);
    setPatch("a", { ...saved, title: "Novo título", description: "" });
    clearSaved("a", saved);
    expect(patchOf("a")).toEqual({ title: "Novo título", description: "" });
  });
});
