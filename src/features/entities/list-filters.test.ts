import { describe, expect, it } from "vitest";
import { CLEARED, isFiltered, readFilters, withFilters } from "./list-filters";

const read = (s: string) => readFilters(new URLSearchParams(s), ["account", "email"]);

describe("list filters in the URL", () => {
  it("reads every filter and ignores unknown values", () => {
    expect(read("q=ana&type=email&scope=global&review=pending&tag=t1&deleted=1")).toEqual({
      q: "ana",
      type: "email",
      global: true,
      review: "pending",
      tag: "t1",
      deleted: true,
    });
    expect(read("type=person&review=x&scope=other&deleted=0&tag=")).toEqual({
      q: "",
      type: null,
      global: false,
      review: null,
      tag: null,
      deleted: false,
    });
  });

  it("changes only the given filters and keeps other params", () => {
    const from = new URLSearchParams("new=1&q=ana&review=pending");
    expect(withFilters(from, { type: "email", q: "" }).toString()).toBe("new=1&review=pending&type=email");
    expect(withFilters(from, { global: true, deleted: true }).get("scope")).toBe("global");
    expect(from.get("q")).toBe("ana");
  });

  it("clears the filters but not the scope", () => {
    const all = new URLSearchParams("q=ana&type=email&scope=global&review=pending&tag=t1&deleted=1");
    expect(withFilters(all, CLEARED).toString()).toBe("scope=global");
    expect(isFiltered(read("scope=global"))).toBe(false);
    expect(isFiltered(read("q=%20"))).toBe(false);
    expect(isFiltered(read("deleted=1"))).toBe(true);
  });
});
