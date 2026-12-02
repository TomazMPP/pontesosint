import { describe, expect, it } from "vitest";
import { draftError, newDraft, toNewEvidence } from "./draft";

const prefill = { entities: [{ id: "e1", label: "Ana", type: "person" as const }], investigationId: "i1" };

describe("evidence draft", () => {
  it("starts with the prefilled links", () => {
    const d = newDraft(prefill, "image", "Print");
    expect(d).toMatchObject({ title: "Print", kind: "image", entities: prefill.entities, investigationId: "i1" });
  });

  it("requires a title, and a URL only for references", () => {
    const d = newDraft(prefill, "webpage");
    expect(draftError(d, false)).toMatch(/título/);
    expect(draftError({ ...d, title: "Página" }, false)).toBeNull();
    expect(draftError({ ...d, title: "Página" }, true)).toMatch(/URL/);
    expect(draftError({ ...d, title: "Página", url: "javascript:alert(1)" }, false)).toMatch(/http/);
  });

  it("never sets the collection date or the hash", () => {
    const input = toNewEvidence({ ...newDraft(prefill, "text", "Nota"), tool: "  ", publishedAt: "" });
    expect(input).toMatchObject({ entityIds: ["e1"], investigationId: "i1", tool: null, publishedAt: null });
    expect(input).not.toHaveProperty("collectedAt");
    expect(input).not.toHaveProperty("sha256");
  });
});
