import { describe, expect, it } from "vitest";
import { bitsText, decisionLabels, endLabel, probabilityText, reasonText, signalLabel, signalName } from "./identity";

describe("decisionLabels", () => {
  it("speaks of people only when the records are people", () => {
    expect(decisionLabels("person").positive).toBe("Mesma pessoa");
    expect(decisionLabels("account")).toMatchObject({ positive: "Mesmo registro", negative: "Registros diferentes" });
  });
});

describe("numbers", () => {
  it("signs the weight", () => {
    expect(bitsText(8)).toBe("+8 bits");
    expect(bitsText(-1)).toBe("−1 bit");
    expect(bitsText(2.5)).toBe("+2,5 bits");
  });

  it("never shows certainty", () => {
    expect(probabilityText(0.5)).toBe("0,50");
    expect(probabilityText(0.9999)).toBe("mais de 0,99");
    expect(probabilityText(0.0001)).toBe("menos de 0,01");
  });
});

describe("labels", () => {
  it("names the known signals and shows unknown ones as they are", () => {
    expect(signalLabel("same_username")).toBe("Mesmo nome de usuário");
    expect(signalLabel("shared_friend")).toBe("shared friend");
  });

  it("says when a machine reported a signal, which nobody checked", () => {
    expect(signalName({ signal: "manual", reported_by: "agent:run1" })).toBe("Relatado pelo agente");
    expect(signalName({ signal: "manual", reported_by: "tool:run2" })).toBe("Relatado por uma ferramenta");
    expect(signalName({ signal: "shared_friend", reported_by: "agent:run1" })).toBe("shared friend, relatado pelo agente");
    expect(signalName({ signal: "manual", reported_by: "user" })).toBe("Registrado à mão");
    expect(signalName({ signal: "manual" })).toBe("Registrado à mão");
    expect(signalName({ signal: "same_name" })).toBe("Mesmo nome");
  });

  it("names an end of a pair as the screens do: an account says its platform", () => {
    const account = { id: "e1", label: "@ana", type: "account" as const, data: { platform: "github" } };
    expect(endLabel(account)).toBe("@ana (GitHub)");
    expect(endLabel({ ...account, deleted: true })).toBe("@ana (GitHub) (excluído)");
    expect(endLabel({ id: "e2", label: "@ana", type: "account" })).toBe("@ana");
    expect(endLabel({ id: "p1", label: "Ana", type: "person", deleted: true })).toBe("Ana (excluído)");
  });

  it("says why a pair is here", () => {
    expect(reasonText({ reason: "same_label", prop: null, value: "Ana" })).toBe("Mesmo nome: Ana");
    expect(reasonText({ reason: "same_selector", prop: "uses_email", value: "a@b.c" })).toBe("Os dois: usa o e-mail a@b.c");
    expect(reasonText({ reason: "same_attribute", prop: "alias", value: "ana" })).toContain("ana");
    expect(reasonText({ reason: "proposed", prop: null, value: "agent:run1" })).toBe("Proposto por: Agente");
  });
});
