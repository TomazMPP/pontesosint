/** Attribution of the WhatsMyName dataset (docs/relatorios.md, section 10). */
import type { IRAttribution } from "./ir";

/** `license` of the pinned dataset, copied unchanged. A test compares the two. */
export const WMN_LICENSE = [
  "Copyright (C) 2015-2026 Micah Hoffman",
  "This work is licensed under the Creative Commons Attribution-ShareAlike",
  "4.0 International License. To view a copy of this license, visit",
  "http://creativecommons.org/licenses/by-sa/4.0/ or send a letter to",
  "Creative Commons, PO Box 1866, Mountain View, CA 94042, USA.",
];

/** `wmn-overrides.json` as this build ships it. A test compares the two. */
export const WMN_OVERRIDES = {
  sha256: "41888f6435975493eb700717e272dc42122abaf57a33c53dff1fcd0dce395605",
  /** Sites left out of every scan, by the reason the file gives. */
  disabled: { account_flow: 31, third_party_key: 2, breach_lookup: 1 },
} as const;

type Reason = keyof typeof WMN_OVERRIDES.disabled;

/** What the sites of each reason do, said of one site and of several. */
const REASON: Record<Reason, readonly [one: string, many: string]> = {
  account_flow: [
    "pergunta a uma tela de cadastro, login ou disponibilidade se o nome está em uso",
    "perguntam a uma tela de cadastro, login ou disponibilidade se o nome está em uso",
  ],
  third_party_key: ["envia uma chave de API de outra pessoa", "enviam uma chave de API de outra pessoa"],
  breach_lookup: [
    "busca em dados tirados de computadores infectados",
    "buscam em dados tirados de computadores infectados",
  ],
};

const SHA256 = /^[0-9a-f]{64}$/;

function listed(items: string[]): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} e ${items.at(-1)}`;
}

function attribution(modifications: string[]): IRAttribution {
  return {
    title: "WhatsMyName",
    lines: [
      "Verificação de contas feita com o dataset WhatsMyName (commit abcb19d, https://github.com/WebBreacher/WhatsMyName).",
      ...WMN_LICENSE,
      "Licença CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/",
      ...modifications,
      "Os resultados são pistas a verificar, não fatos.",
    ],
  };
}

const UNCHANGED = "Modificações: nenhuma nos registros do dataset.";

/**
 * The attribution of a report. `overrides` holds the overrides SHA that each
 * WhatsMyName run the report reaches recorded, `null` where it did not. The
 * overrides are summarized when every run used the list this build knows;
 * otherwise their SHAs are listed, and with none the text stays general.
 */
export function wmnAttribution(overrides: readonly (string | null)[]): IRAttribution {
  const recorded = [...new Set(overrides.filter((s): s is string => s !== null && SHA256.test(s)))].sort();
  const unrecorded = overrides.some((s) => s === null || !SHA256.test(s));
  if (recorded.length === 0) {
    return attribution([`${UNCHANGED} Alguns sites ficam fora da consulta, por uma lista própria do app.`]);
  }
  if (!unrecorded && recorded.length === 1 && recorded[0] === WMN_OVERRIDES.sha256) {
    const counts = Object.entries(WMN_OVERRIDES.disabled) as [Reason, number][];
    const total = counts.reduce((sum, [, n]) => sum + n, 0);
    const reasons = counts.map(([reason, n]) => `${n} que ${REASON[reason][n === 1 ? 0 : 1]}`);
    return attribution([
      `${UNCHANGED} A lista própria do app, wmn-overrides.json (CC BY-SA 4.0), deixa ${total} sites fora da consulta: ${listed(reasons)}.`,
      `SHA-256 da lista: ${WMN_OVERRIDES.sha256}`,
    ]);
  }
  const shas = recorded.length === 1 ? `SHA-256 da lista registrada: ${recorded[0]}.` : `SHA-256 das listas registradas: ${listed(recorded)}.`;
  return attribution([
    `${UNCHANGED} Alguns sites ficam fora da consulta, por uma lista própria do app (wmn-overrides.json, CC BY-SA 4.0).`,
    unrecorded ? `${shas} Algumas buscas não registraram a lista.` : shas,
  ]);
}

/** The attribution when the runs say nothing of their overrides. */
export const WMN_ATTRIBUTION: IRAttribution = wmnAttribution([]);
