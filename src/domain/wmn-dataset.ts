/**
 * The pinned WhatsMyName dataset and the attribution its license asks for. The
 * license and the authors stay as the file has them; a test compares both.
 */
export const WMN_DATASET = {
  url: "https://github.com/WebBreacher/WhatsMyName",
  commit: "abcb19d6809f0e963e353819c571133b45b6a106",
  sha256: "a8b8385bee4b4c79f1fcdd458749ec89ba9d8dab94230353d09020b90b436324",
  /** Date of the final dataset, when the project was archived. */
  archivedOn: "09/11/2026",
  licenseName: "CC BY-SA 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  license: [
    "Copyright (C) 2015-2026 Micah Hoffman",
    "This work is licensed under the Creative Commons Attribution-ShareAlike",
    "4.0 International License. To view a copy of this license, visit",
    "http://creativecommons.org/licenses/by-sa/4.0/ or send a letter to",
    "Creative Commons, PO Box 1866, Mountain View, CA 94042, USA.",
  ],
  authors: [
    "3xp0rt",
    "AlexisPradoOficial",
    "funnyzak",
    "jschibberges",
    "mbiesiad",
    "Micah Hoffman",
    "mtedholm",
    "NovaCode37",
    "Owen Ross",
  ],
  /** Sites listed in `wmn-overrides.json`. */
  overriddenSites: 34,
} as const;
