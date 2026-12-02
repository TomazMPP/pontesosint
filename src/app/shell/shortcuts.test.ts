import { describe, expect, it } from "vitest";
import { mayFire } from "./shortcuts";

const el = (tagName: string, extra: { isContentEditable?: boolean; inCanvas?: boolean } = {}) => ({
  tagName,
  isContentEditable: extra.isContentEditable,
  closest: (selector: string) => (extra.inCanvas && selector === ".react-flow" ? {} : null),
});

const fired = (target: ReturnType<typeof el> | null) => ({
  withMod: ["k", "b", "i", "j"].filter((key) => mayFire(key, true, target)).join(""),
  chord: mayFire("g", false, target) && mayFire("e", false, target),
});

describe("global shortcuts", () => {
  it("fire over the page", () => {
    expect(fired(null)).toEqual({ withMod: "kbij", chord: true });
    expect(fired(el("BODY"))).toEqual({ withMod: "kbij", chord: true });
    expect(fired(el("BUTTON"))).toEqual({ withMod: "kbij", chord: true });
  });

  it("leave single keys to fields", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) {
      expect(fired(el(tag))).toEqual({ withMod: "kbij", chord: false });
    }
  });

  it("leave text editors alone, except for the agent panel", () => {
    expect(fired(el("DIV", { isContentEditable: true }))).toEqual({ withMod: "j", chord: false });
  });

  it("leave the canvas alone, its edges and fields included", () => {
    for (const tag of ["DIV", "g", "INPUT"]) {
      expect(fired(el(tag, { inCanvas: true }))).toEqual({ withMod: "j", chord: false });
    }
  });
});
