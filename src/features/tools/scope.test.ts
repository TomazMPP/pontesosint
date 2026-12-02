import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WmnInfo } from "@/lib/ipc";
import {
  categoriesText,
  categoryLabel,
  draftProblems,
  EMPTY_DRAFT,
  leftOutText,
  sitesInScope,
  toggleCategory,
  toRun,
  type SearchDraft,
} from "./scope";

const ADULT = "xx NSFW xx";
const info: WmnInfo = {
  version: "0.1.0",
  userAgent: "Pontes/0.1.0",
  datasetSha: "d".repeat(64),
  datasetCommit: "abc",
  datasetUrl: "https://example.com",
  overridesSha: "e".repeat(64),
  license: [],
  authors: [],
  totalSites: 24,
  categories: [
    { name: "coding", sites: 10, nsfw: false },
    { name: "social", sites: 5, nsfw: false },
    { name: ADULT, sites: 3, nsfw: true },
  ],
  disabled: { captcha: 2, no_tls: 4 },
};
const { categories } = info;
const draft = (over: Partial<SearchDraft> = {}): SearchDraft => ({ ...EMPTY_DRAFT, username: "ana", ...over });

describe("scope of a search", () => {
  it("leaves adult sites out unless the person asks", () => {
    expect(sitesInScope(categories, draft())).toBe(15);
    expect(sitesInScope(categories, draft({ nsfw: true }))).toBe(18);
  });

  it("follows the categories picked", () => {
    const social = draft({ categories: new Set(["social"]) });
    expect(sitesInScope(categories, social)).toBe(5);
    expect(sitesInScope(categories, { ...social, nsfw: true })).toBe(8);
  });

  it("says which sites are never queried, and why", () => {
    expect(leftOutText(info)).toBe("6 sites: sem conexão segura (4), exige captcha (2).");
  });

  it("goes back to all categories when every one is marked again", () => {
    const without = toggleCategory(categories, draft(), "coding");
    expect([...(without.categories ?? [])]).toEqual(["social"]);
    expect(toggleCategory(categories, without, "coding").categories).toBeNull();
  });

  it("refuses a bad name and an empty scope", () => {
    expect(draftProblems(categories, draft())).toEqual({ username: null, scope: null });
    expect(draftProblems(categories, draft({ username: "  ana  " })).username).toBeNull();
    expect(draftProblems(categories, draft({ username: "ana/../x" })).username).not.toBeNull();
    expect(draftProblems(categories, draft({ username: "" })).username).not.toBeNull();
    expect(draftProblems(categories, draft({ categories: new Set() })).scope).not.toBeNull();
    expect(draftProblems(categories, draft({ categories: new Set(), nsfw: true })).scope).toBeNull();
  });
});

describe("the run to open", () => {
  it("has no category filter when all are in", () => {
    expect(toRun(info, draft({ username: " ana " }), null)).toEqual({
      username: "ana",
      categories: null,
      nsfw: false,
      investigationId: null,
      info,
    });
  });

  it("names the adult category next to the ones picked, or Rust would drop it", () => {
    const picked = draft({ categories: new Set(["social"]) });
    expect(toRun(info, picked, "inv").categories).toEqual(["social"]);
    expect(toRun(info, { ...picked, nsfw: true }, "inv")).toMatchObject({
      categories: ["social", ADULT],
      nsfw: true,
      investigationId: "inv",
    });
  });
});

describe("category names", () => {
  it("has one for each category of the dataset", () => {
    const file = new URL("../../../src-tauri/resources/wmn/wmn-data.json", import.meta.url);
    const names = (JSON.parse(readFileSync(file, "utf8")) as { categories: string[] }).categories;
    expect(names.filter((name) => categoryLabel(name) === name)).toEqual([]);
  });

  it("shows an unknown one as it came", () => {
    expect(categoryLabel("novidade")).toBe("novidade");
    expect(categoriesText(null)).toBe("Todas");
    expect(categoriesText(["social", ADULT])).toBe("Redes sociais, Adulto");
  });
});
