import { describe, expect, it } from "vitest";
import { navName } from "./nav";

describe("the name of a sidebar row", () => {
  it("is the label alone without a count", () => {
    expect(navName("Revisão", undefined)).toBe("Revisão");
    expect(navName("Revisão", 0)).toBe("Revisão");
  });

  it("says the full count, not the short pill", () => {
    expect(navName("Revisão", 1)).toBe("Revisão, 1 pendente");
    expect(navName("Revisão", 120)).toBe("Revisão, 120 pendentes");
  });
});
