import { describe, expect, it } from "vitest";
import type { MergeCard, MergeSignal } from "@/agent/types";
import { machineNote, machineProposed, mergeRows, shownTier, signalLine, tierOptions } from "./merge";

const card: MergeCard = {
  a: "Ana Souza",
  b: "ana‮souza",
  root: "Ana Souza",
  alsoJoins: [],
  tier: "probable",
  probability: 0.9412,
  for: [{ signal: "manual", strength: "medium", detail: "Mesma foto", evidenceId: "ev1", reported_by: "agent:r1" }],
  against: [{ signal: "location_conflict", strength: "weak", detail: null, evidenceId: "gone" }],
  evidence: [{ id: "ev1", title: "Perfil" }],
  proposedBy: "agent:r1",
};

describe("tierOptions", () => {
  it("offers the tier asked for and the ones below, never verified", () => {
    expect(tierOptions("probable").map((o) => o.label)).toEqual(["Provável", "Possível"]);
    expect(tierOptions("possible").map((o) => o.value)).toEqual(["possible"]);
  });
});

describe("mergeRows", () => {
  it("says what joins what, with the tier the person picked", () => {
    expect(mergeRows(card, "possible")).toEqual([
      { label: "Registros", value: "Ana Souza e ana[U+202E]souza" },
      { label: "Responde pelo grupo", value: "Ana Souza" },
      { label: "Também entram", value: "Nenhum outro registro" },
      { label: "Nível", value: "Possível" },
      { label: "Probabilidade", value: "94% pela regra escrita" },
      { label: "Proposta de", value: "Agente" },
    ]);
    const rows = mergeRows({ ...card, alsoJoins: ["Cris", "Davi"], proposedBy: null }, "probable");
    expect(rows.find((r) => r.label === "Também entram")?.value).toBe("Cris, Davi");
    expect(rows.find((r) => r.label === "Proposta de")?.value).toBe("Ninguém");
  });
});

describe("shownTier", () => {
  it("follows the edit while pending and what was approved after", () => {
    expect(shownTier(card, null, null)).toBe("probable");
    expect(shownTier(card, { tier: "possible", reason: "x" }, null)).toBe("possible");
    // Decided with an edit: the card no longer holds the edit, the approval does.
    expect(shownTier(card, null, { aId: "a", bId: "b", tier: "possible", reason: "x" })).toBe("possible");
    expect(shownTier(card, null, { aId: "a", bId: "b", reason: "só o motivo" })).toBe("probable");
  });
});

describe("signalLine", () => {
  it("names the strength, the kind and the evidence by its title", () => {
    expect(signalLine(card.for[0]!, card)).toEqual({
      strength: "Médio",
      kind: "Relatado pelo agente",
      detail: "Mesma foto",
      evidence: "Perfil",
    });
    expect(signalLine(card.against[0]!, card)).toEqual({
      strength: "Fraco",
      kind: "Localizações diferentes",
      detail: null,
      evidence: "gone",
    });
  });

  it("says who reported a signal, as the review screen does", () => {
    const line = (s: Partial<MergeSignal>) =>
      signalLine({ signal: "manual", strength: "weak", detail: null, evidenceId: null, ...s }, card).kind;
    expect(line({ reported_by: "user" })).toBe("Registrado à mão");
    // A card made before signals kept their reporter: nobody is named.
    expect(line({})).toBe("Registrado");
    expect(line({ reported_by: "tool:wmn" })).toBe("Relatado por uma ferramenta");
    // A kind the comparison computes is never the agent's: what it reports is kept as manual (signalFrom).
    expect(line({ reported_by: "agent:r1" })).toBe("Relatado pelo agente");
    // The comparison's own kinds are named by their kind, by nobody or by the person who closed the pair.
    expect(line({ signal: "same_avatar" })).toBe("Mesmo avatar");
    expect(line({ signal: "same_avatar", reported_by: "user" })).toBe("Mesmo avatar");
  });

  it("knows a pair the agent proposed", () => {
    expect(machineProposed(card)).toBe(true);
    expect(machineProposed({ ...card, proposedBy: "user" })).toBe(false);
  });

  it("says the agent text may be among the signals, not that all of it is", () => {
    // Computed signals and the ones the person adds sit on the same pair.
    expect(machineNote(card)).toBe("O agente propôs o par, e parte do texto dos sinais pode ser dele.");
    expect(machineNote({ ...card, proposedBy: "user" })).toBeNull();
  });
});
