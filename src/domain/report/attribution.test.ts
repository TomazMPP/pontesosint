import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WMN_ATTRIBUTION, WMN_OVERRIDES, wmnAttribution } from "./attribution";

const OVERRIDES = readFileSync(`${import.meta.dirname}/../../../src-tauri/resources/wmn/wmn-overrides.json`);
const KNOWN = WMN_OVERRIDES.sha256;
const OTHER = "e".repeat(64);

const modifications = (overrides: (string | null)[]) =>
  wmnAttribution(overrides).lines.filter((l) => l.startsWith("Modificações") || l.startsWith("SHA-256"));

describe("the overrides", () => {
  it("are the file this build ships", () => {
    expect(createHash("sha256").update(OVERRIDES).digest("hex")).toBe(KNOWN);
    const { disabled } = JSON.parse(OVERRIDES.toString()) as { disabled: { reason: string; sites: string[] }[] };
    expect(Object.fromEntries(disabled.map((d) => [d.reason, d.sites.length]))).toEqual(WMN_OVERRIDES.disabled);
  });
});

describe("the attribution", () => {
  it("stays general when no run recorded its overrides", () => {
    const general = [
      "Modificações: nenhuma nos registros do dataset. Alguns sites ficam fora da consulta, por uma lista própria do app.",
    ];
    expect(modifications([])).toEqual(general);
    expect(modifications([null, "not a sha"])).toEqual(general);
    expect(WMN_ATTRIBUTION).toEqual(wmnAttribution([]));
  });

  it("summarizes the overrides when every run used the known list", () => {
    expect(modifications([KNOWN, KNOWN])).toEqual([
      "Modificações: nenhuma nos registros do dataset. A lista própria do app, wmn-overrides.json (CC BY-SA 4.0), " +
        "deixa 34 sites fora da consulta: 31 que perguntam a uma tela de cadastro, login ou disponibilidade se o nome " +
        "está em uso, 2 que enviam uma chave de API de outra pessoa e 1 que busca em dados tirados de computadores " +
        "infectados.",
      `SHA-256 da lista: ${KNOWN}`,
    ]);
  });

  it("lists the SHAs when the runs used other lists or did not say", () => {
    expect(modifications([OTHER, KNOWN, OTHER])).toEqual([
      "Modificações: nenhuma nos registros do dataset. Alguns sites ficam fora da consulta, por uma lista própria do app (wmn-overrides.json, CC BY-SA 4.0).",
      `SHA-256 das listas registradas: ${KNOWN} e ${OTHER}.`,
    ]);
    expect(modifications([KNOWN, null])[1]).toBe(
      `SHA-256 da lista registrada: ${KNOWN}. Algumas buscas não registraram a lista.`,
    );
  });

  it("keeps the rest of the text", () => {
    const { title, lines } = wmnAttribution([KNOWN]);
    expect(title).toBe("WhatsMyName");
    expect(lines[0]).toContain("commit abcb19d");
    expect(lines).toContain("Licença CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/");
    expect(lines.at(-1)).toBe("Os resultados são pistas a verificar, não fatos.");
  });
});
