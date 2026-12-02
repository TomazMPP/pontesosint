import { describe, expect, it } from "vitest";
import { restingPlaces } from "./focus";

const element = (isConnected: boolean, control = false) => ({ isConnected, matches: () => control });

describe("restingPlaces", () => {
  it("offers the containers left, nearest first, and no control", () => {
    const removed = element(false, true);
    const gone = element(false);
    const row = element(true, true);
    const section = element(true);
    const main = element(true);
    expect(restingPlaces([removed, gone, row, section, main])).toEqual([section, main]);
  });

  it("offers nothing before anything had the focus", () => {
    expect(restingPlaces([])).toEqual([]);
  });
});
