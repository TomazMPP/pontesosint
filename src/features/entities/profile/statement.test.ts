import { describe, expect, it } from "vitest";
import type { Attribute } from "@/domain/model";
import type { RelationView } from "@/repo/statements";
import {
  attributeText,
  countStances,
  draftErrors,
  draftInput,
  draftOf,
  draftPatch,
  factReminder,
  newDraft,
  ofRelation,
  otherName,
  propsFor,
  relationTypesFor,
  statementText,
  withRationale,
} from "./statement";

const row = {
  id: "a",
  prop: "occupation",
  value: "Jornalista",
  status: "inference",
  confidence: 60,
  credibility: null,
  valid_from: "2019-03-10T15:00:00.000Z",
  valid_to: null,
  investigation_id: "i",
  qualifiers: { rationale: "Porque sim", page: 2 },
} as unknown as Attribute;

describe("draft", () => {
  it("starts as a claim, never as a fact", () => {
    expect(newDraft(null).status).toBe("claim");
  });

  it("becomes repository input", () => {
    const d = { ...newDraft("i"), confidence: "70", validFrom: "03/2019", rationale: " Vi na bio ", evidence: [{ id: "ev", title: "Bio" }] };
    expect(draftErrors(d)).toEqual({});
    expect(draftInput(d)).toEqual({
      status: "claim",
      confidence: 70,
      credibility: null,
      validFrom: "2019-03",
      validTo: null,
      investigationId: "i",
      qualifiers: { rationale: "Vi na bio" },
      evidenceIds: ["ev"],
    });
  });

  it("reports unreadable dates, reversed periods and confidence out of range", () => {
    expect(draftErrors({ ...newDraft(null), confidence: "101" })).toHaveProperty("confidence");
    expect(draftErrors({ ...newDraft(null), validFrom: "ontem" })).toHaveProperty("validFrom");
    expect(draftErrors({ ...newDraft(null), validFrom: "2020", validTo: "2019" })).toHaveProperty("validTo");
    expect(draftErrors({ ...newDraft(null), validFrom: "2019-03", validTo: "2019" })).toEqual({});
  });

  it("edits without losing other qualifiers or the precision of untouched dates", () => {
    const initial = draftOf({ kind: "attribute", row });
    expect(initial).toMatchObject({ confidence: "60", validFrom: "10/03/2019", rationale: "Porque sim" });
    const patch = draftPatch({ ...initial, rationale: "" }, initial, row.qualifiers);
    expect(patch.qualifiers).toEqual({ page: 2 });
    expect(patch.validFrom).toBeUndefined();
    expect(draftPatch({ ...initial, validFrom: "" }, initial, row.qualifiers).validFrom).toBeNull();
  });

  it("keeps the rationale with the other qualifiers", () => {
    expect(withRationale({ page: 2 }, "x")).toEqual({ page: 2, rationale: "x" });
  });
});

describe("text", () => {
  it("shows account status and dates in words", () => {
    expect(attributeText({ prop: "account_status", value: "suspended" })).toBe("Suspensa");
    expect(attributeText({ prop: "birth_date", value: "1990-03-01" })).toBe("01/03/1990");
    expect(attributeText({ prop: "occupation", value: "1990-03-01" })).toBe("1990-03-01");
  });

  it("names the other end of a relation with its platform", () => {
    const end = { other_type: "account", other_label: "@ana_exemplo" } as const;
    expect(otherName({ ...end, other_platform: "github" })).toBe("@ana_exemplo (GitHub)");
    expect(otherName({ ...end, other_platform: "reddit" })).toBe("@ana_exemplo (Reddit)");
    expect(otherName({ ...end, other_platform: null })).toBe("@ana_exemplo");
    expect(otherName({ other_type: "person", other_label: "Ana", other_platform: null })).toBe("Ana");

    const rel = { type: "owns_account", direction: "out", ...end, other_platform: "github" } as RelationView;
    expect(statementText(ofRelation(rel))).toBe("possui a conta @ana_exemplo (GitHub)");
  });

  it("reminds of the evidence for and against", () => {
    const citations = [
      { stance: "supports" as const, evidence_title: "Bio" },
      { stance: "context" as const, evidence_title: "Mapa" },
    ];
    expect(countStances(citations)).toEqual({ supports: 1, contradicts: 0 });
    const text = factReminder("Ocupação: Jornalista", citations);
    expect(text).toBe(
      [
        "Um fato é verificado por você com evidência. A decisão fica no histórico.",
        "",
        "Afirmação: “Ocupação: Jornalista”",
        "Evidências contra: nenhuma",
        "Evidências a favor: 1 (“Bio”)",
      ].join("\n"),
    );
  });

  it("keeps the reminder and the evidence against in sight of a long statement", () => {
    // A statement the agent proposed, long and full of invisible characters.
    const statement = `Ocupação: ${"\u200B".repeat(5000)}`;
    const long = (n: number) => ({ stance: "supports" as const, evidence_title: `${n} ${"\u{E0041}".repeat(1000)}` });
    const citations = [
      ...Array.from({ length: 8 }, (_, n) => long(n)),
      { stance: "contradicts" as const, evidence_title: "Print do perfil" },
    ];
    const text = factReminder(statement, citations);
    const at = (part: string) => text.indexOf(part);
    expect(at("Um fato é verificado por você")).toBe(0);
    expect(at("Afirmação: “Ocupação: [U+200B]")).toBeGreaterThan(0);
    expect(at("Evidências contra: 1 (“Print do perfil”)")).toBeGreaterThan(at("Afirmação"));
    expect(at("Evidências a favor: 8 (“0 [U+E0041]")).toBeGreaterThan(at("Evidências contra"));
    expect(text).toContain("…”; “1 [U+E0041]");
    expect(text.endsWith("…” e mais 3)")).toBe(true);
    // Well under what the native dialog shows, counted as it counts.
    expect(Array.from(text).length).toBeLessThan(2500);
    expect(text.split("\n")).toHaveLength(5);
  });
});

describe("vocabularies", () => {
  it("offers only what makes sense for the type", () => {
    const props = propsFor("domain").map((p) => p.prop);
    expect(props).toContain("registrar");
    expect(props).not.toContain("birth_date");
    expect(relationTypesFor("person", "out").map((r) => r.type)).toContain("owns_account");
    expect(relationTypesFor("account", "out").map((r) => r.type)).not.toContain("owns_account");
    expect(relationTypesFor("account", "in").map((r) => r.type)).toContain("owns_account");
  });
});
