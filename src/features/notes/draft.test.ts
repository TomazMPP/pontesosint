import { describe, expect, it } from "vitest";
import type { NoteWithEntities } from "@/repo/notes";
import {
  draftErrors,
  draftOf,
  emptyDraft,
  noteValues,
  pickedEntities,
  sameDraft,
  type EntityLabels,
} from "./draft";

const labels: EntityLabels = new Map([
  ["a", { label: "Ana", type: "person" }],
  ["b", { label: "@ana", type: "account", data: { platform: "github" } }],
]);

const note: NoteWithEntities = {
  id: "n1",
  investigation_id: null,
  kind: "hypothesis",
  title: "Mesma pessoa",
  body: "Duas linhas\nde texto",
  hypothesis_state: "open",
  confidence: 40,
  origin: "user",
  origin_ref: null,
  review_state: "accepted",
  created_at: "2026-12-02T00:00:00.000Z",
  updated_at: "2026-12-02T00:00:00.000Z",
  updated_by: "user",
  deleted_at: null,
  entityIds: ["a", "b"],
};

describe("note drafts", () => {
  it("keeps on a linked account the platform that tells equal handles apart", () => {
    expect(pickedEntities(["b", "a", "gone"], labels)).toEqual([
      { id: "b", label: "@ana", type: "account", data: { platform: "github" }, hint: "GitHub" },
      { id: "a", label: "Ana", type: "person", data: {}, hint: undefined },
    ]);
  });

  it("tells edited drafts from untouched ones, ignoring the order of the entities", () => {
    const base = draftOf(note, labels);
    expect(sameDraft(base, { ...base, entities: [...base.entities].reverse() })).toBe(true);
    expect(sameDraft(base, { ...base, body: "Outro" })).toBe(false);
    expect(sameDraft(base, { ...base, entities: base.entities.slice(1) })).toBe(false);
    expect(sameDraft(base, { ...base, confidence: "" })).toBe(false);
  });

  it("refuses an empty note and a confidence out of range", () => {
    expect(draftErrors(emptyDraft("note", []))).toEqual({ body: "Escreva um título ou um texto." });
    expect(draftErrors({ ...emptyDraft("note", []), title: "Só título" })).toEqual({});
    const hypothesis = { ...emptyDraft("hypothesis", []), body: "x" };
    for (const confidence of ["101", "-1", "4,5", "alta"]) {
      expect(draftErrors({ ...hypothesis, confidence }).confidence).toBeTruthy();
    }
    for (const confidence of ["", "0", "100"]) expect(draftErrors({ ...hypothesis, confidence })).toEqual({});
  });

  it("sends state and confidence only for hypotheses", () => {
    const draft = draftOf(note, labels);
    expect(noteValues(draft, note)).toMatchObject({ hypothesisState: "open", confidence: 40, entityIds: ["a", "b"] });
    expect(noteValues({ ...draft, confidence: " " }, note).confidence).toBeNull();
    expect(noteValues({ ...draft, kind: "conclusion" }, note)).toMatchObject({ hypothesisState: null, confidence: null });

    const conclusion: NoteWithEntities = { ...note, kind: "conclusion", hypothesis_state: null, confidence: 70 };
    expect(noteValues(draftOf(conclusion, labels), conclusion).confidence).toBeUndefined();
  });
});
