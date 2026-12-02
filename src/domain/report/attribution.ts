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

export const WMN_ATTRIBUTION: IRAttribution = {
  title: "WhatsMyName",
  lines: [
    "Verificação de contas feita com o dataset WhatsMyName (commit abcb19d, https://github.com/WebBreacher/WhatsMyName).",
    ...WMN_LICENSE,
    "Licença CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/",
    "Modificações: nenhuma nos registros do dataset. Alguns sites ficam fora da consulta, por uma lista própria do app.",
    "Os resultados são pistas a verificar, não fatos.",
  ],
};
