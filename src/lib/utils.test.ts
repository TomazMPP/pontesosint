import { describe, expect, it } from "vitest";
import { formatBytes, formatDate } from "./utils";

describe("formatDate", () => {
  it("keeps the calendar day of a date without time", () => {
    expect(formatDate("2026-12-02")).toBe("02/12/2026");
  });

  it("shows what it cannot read as it came, and a dash for nothing", () => {
    expect(formatDate("sem data")).toBe("sem data");
    expect(formatDate(null)).toBe("—");
  });
});

describe("formatBytes", () => {
  it("writes the decimal with a comma, as Portuguese does", () => {
    expect(formatBytes(2048)).toBe("2,0 KB");
    expect(formatBytes(1536)).toBe("1,5 KB");
    expect(formatBytes(5 * 1024 * 1024 + 300 * 1024)).toBe("5,3 MB");
    expect(formatBytes(3.25 * 1024 ** 3)).toBe("3,3 GB");
  });

  it("keeps the units and the rounding: whole bytes, one decimal below 10, none from 10", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1,0 KB");
    expect(formatBytes(10 * 1024)).toBe("10 KB");
    expect(formatBytes(1023 * 1024)).toBe("1023 KB");
    expect(formatBytes(2048 * 1024 ** 3)).toBe("2048 GB");
  });

  it("gives a dash for nothing", () => {
    expect(formatBytes(null)).toBe("—");
    expect(formatBytes(undefined)).toBe("—");
  });
});
