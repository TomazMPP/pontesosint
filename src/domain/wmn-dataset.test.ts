import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WMN_DATASET } from "./wmn-dataset";

const resource = (name: string) => readFileSync(new URL(`../../src-tauri/resources/wmn/${name}`, import.meta.url));

describe("attribution of the WhatsMyName dataset", () => {
  const data = resource("wmn-data.json");

  it("names the pinned file", () => {
    expect(createHash("sha256").update(data).digest("hex")).toBe(WMN_DATASET.sha256);
    expect(resource("README.md").toString()).toContain(WMN_DATASET.commit);
  });

  it("keeps the license and the authors unaltered", () => {
    const { license, authors } = JSON.parse(data.toString()) as { license: string[]; authors: string[] };
    expect(WMN_DATASET.license).toEqual(license);
    expect(WMN_DATASET.authors).toEqual(authors);
  });

  it("counts the sites of the overrides", () => {
    const { disabled } = JSON.parse(resource("wmn-overrides.json").toString()) as { disabled: { sites: string[] }[] };
    expect(disabled.flatMap((d) => d.sites)).toHaveLength(WMN_DATASET.overriddenSites);
  });
});
