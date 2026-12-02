import { describe, expect, it } from "vitest";
import { CLEARED, GLOBAL, isFiltered, readFilters, scopeOf, withFilters } from "./list-filters";

const read = (s: string) => readFilters(new URLSearchParams(s), ["account", "email"]);

describe("list filters in the URL", () => {
  it("reads every filter and ignores unknown values", () => {
    expect(read("q=ana&type=email&scope=global&review=pending&tag=t1&deleted=1")).toEqual({
      q: "ana",
      type: "email",
      scope: GLOBAL,
      review: "pending",
      tag: "t1",
      deleted: true,
    });
    expect(read("type=person&review=x&scope=&deleted=0&tag=")).toEqual({
      q: "",
      type: null,
      scope: null,
      review: null,
      tag: null,
      deleted: false,
    });
  });

  it("changes only the given filters and keeps other params", () => {
    const from = new URLSearchParams("new=1&q=ana&review=pending");
    expect(withFilters(from, { type: "email", q: "" }).toString()).toBe("new=1&review=pending&type=email");
    expect(withFilters(from, { scope: GLOBAL, deleted: true }).get("scope")).toBe("global");
    expect(withFilters(new URLSearchParams("scope=i1"), { scope: null }).toString()).toBe("");
    expect(from.get("q")).toBe("ana");
  });

  it("clears the filters but not the scope", () => {
    const all = new URLSearchParams("q=ana&type=email&scope=global&review=pending&tag=t1&deleted=1");
    expect(withFilters(all, CLEARED).toString()).toBe("scope=global");
    expect(isFiltered(read("scope=global"))).toBe(false);
    expect(isFiltered(read("q=%20"))).toBe(false);
    expect(isFiltered(read("deleted=1"))).toBe(true);
  });

  it("resolves the scope to an investigation that exists, or to the whole base", () => {
    const ids = ["i1", "i2"];
    expect(scopeOf(null, "i1", ids)).toBe("i1");
    expect(scopeOf("i2", "i1", ids)).toBe("i2");
    expect(scopeOf(GLOBAL, "i1", ids)).toBeNull();
    expect(scopeOf(null, null, ids)).toBeNull();
    // The active investigation, or the one of an old link, may have been deleted.
    expect(scopeOf(null, "gone", ids)).toBeNull();
    expect(scopeOf("gone", "i1", ids)).toBeNull();
  });
});
