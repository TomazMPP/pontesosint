import { describe, expect, it } from "vitest";
import type { PendingItem, PendingRef } from "@/repo/review";
import { citationText, decisionText, refWarnings, sentenceText, withoutDecided } from "./pending";

const ana: PendingRef = { id: "e1", label: "Ana", type: "person", data: {}, reviewState: "accepted" };
const conta: PendingRef = {
  id: "e2",
  label: "@anadev",
  type: "account",
  data: { platform: "github" },
  reviewState: "pending",
};

const item = (over: Partial<PendingItem>): PendingItem => ({
  kind: "attribute",
  id: "x1",
  origin: "agent",
  originRef: "run1",
  createdAt: "2026-11-01T00:00:00.000Z",
  status: "claim",
  confidence: 50,
  subject: ana,
  object: null,
  prop: "occupation",
  value: "Jornalista",
  noteKind: null,
  investigationId: null,
  rationale: null,
  citations: 0,
  contradictions: 0,
  ...over,
});

describe("sentenceText", () => {
  it("reads each kind of proposal", () => {
    expect(sentenceText(item({}))).toBe("Ocupação de Ana: Jornalista");
    expect(sentenceText(item({ kind: "relation", prop: "owns_account", value: null, object: conta }))).toBe(
      "Ana possui a conta @anadev (GitHub)",
    );
    expect(sentenceText(item({ kind: "entity", subject: conta, prop: null, value: null }))).toBe(
      "Cadastrar conta @anadev (GitHub)",
    );
    expect(sentenceText(item({ kind: "entity", subject: { ...conta, type: "url" } }))).toBe("Cadastrar URL @anadev");
    expect(sentenceText(item({ kind: "note", subject: null, noteKind: "hypothesis", value: "Uma só" }))).toBe(
      "Hipótese: Uma só",
    );
    expect(sentenceText(item({ kind: "note", subject: null, noteKind: "note", value: null }))).toBe("Nota: sem título");
  });

  it("tells apart two accounts with one handle", () => {
    const reddit = { ...conta, id: "e3", data: { platform: "reddit" } };
    expect(sentenceText(item({ kind: "entity", subject: reddit, prop: null, value: null }))).toBe(
      "Cadastrar conta @anadev (Reddit)",
    );
    expect(sentenceText(item({ subject: reddit, prop: "display_name", value: "Ana" }))).toBe(
      "Nome de exibição de @anadev (Reddit): Ana",
    );
    expect(sentenceText(item({ kind: "entity", subject: { ...conta, data: {} }, prop: null, value: null }))).toBe(
      "Cadastrar conta @anadev",
    );
  });

  it("writes dates the way people read them", () => {
    expect(sentenceText(item({ prop: "birth_date", value: "1990-05-01" }))).not.toContain("1990-05-01");
  });
});

describe("refWarnings", () => {
  it("says when a statement refers to a record that is not accepted", () => {
    expect(refWarnings(item({}))).toEqual([]);
    expect(refWarnings(item({ kind: "relation", object: conta }))).toEqual([
      "O registro @anadev (GitHub) também aguarda revisão",
    ]);
    expect(refWarnings(item({ subject: { ...ana, reviewState: "rejected" } }))).toEqual(["O registro Ana foi rejeitado na revisão"]);
    expect(refWarnings(item({ kind: "entity", subject: conta }))).toEqual([]);
  });
});

describe("citationText", () => {
  it("counts the citations and the ones against", () => {
    expect(citationText({ citations: 0, contradictions: 0 })).toBe("Sem citações");
    expect(citationText({ citations: 1, contradictions: 0 })).toBe("1 citação");
    expect(citationText({ citations: 3, contradictions: 1 })).toBe("3 citações, 1 contradiz");
    expect(citationText({ citations: 3, contradictions: 2 })).toBe("3 citações, 2 contradizem");
  });
});

describe("withoutDecided", () => {
  it("keeps the rest of the selection", () => {
    const chosen = new Set(["attribute:x1", "attribute:x2", "note:x1"]);
    expect([...withoutDecided(chosen, [item({})])]).toEqual(["attribute:x2", "note:x1"]);
    expect([...withoutDecided(chosen, [item({ id: "x9" })])]).toEqual([...chosen]);
  });
});

describe("decisionText", () => {
  it("agrees in number and says when nothing changed", () => {
    expect(decisionText(1, "accepted")).toBe("1 proposta aceita.");
    expect(decisionText(4, "rejected")).toBe("4 propostas rejeitadas.");
    expect(decisionText(0, "accepted")).toContain("Nada mudou");
  });
});
