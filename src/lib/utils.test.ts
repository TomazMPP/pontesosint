import { describe, expect, it } from "vitest";
import { formatDate } from "./utils";

describe("formatDate", () => {
  it("keeps the calendar day of a date without time", () => {
    expect(formatDate("2026-12-02")).toBe("02/12/2026");
  });

  it("shows what it cannot read as it came, and a dash for nothing", () => {
    expect(formatDate("sem data")).toBe("sem data");
    expect(formatDate(null)).toBe("—");
  });
});
