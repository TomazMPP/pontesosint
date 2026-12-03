// public/freeze-prototype.js runs in a fresh vm realm, so the freeze does not
// leak into the test process.
import { readFileSync } from "node:fs";
import { runInContext, createContext, type Context } from "node:vm";
import { describe, expect, it } from "vitest";

const SCRIPT = readFileSync(new URL("../../public/freeze-prototype.js", import.meta.url), "utf8");

function frozenRealm(): Context {
  const ctx = createContext({});
  runInContext(SCRIPT, ctx);
  return ctx;
}

/** Runs strict-mode code in the realm and returns its result. */
function run(ctx: Context, code: string): unknown {
  return runInContext(`"use strict";\n${code}`, ctx);
}

/** Name of the error the code throws in the realm, or null. instanceof would
 * fail across realms. */
function thrown(ctx: Context, code: string): string | null {
  try {
    run(ctx, code);
    return null;
  } catch (e) {
    return (e as Error).name;
  }
}

describe("freeze-prototype.js", () => {
  it("freezes Object.prototype", () => {
    const ctx = frozenRealm();
    expect(run(ctx, "Object.isFrozen(Object.prototype)")).toBe(true);
  });

  it("lets objects override inherited properties (d3-color's define)", () => {
    const ctx = frozenRealm();
    const out = run(
      ctx,
      `function Color() {}
       const prototype = { brighter() { return 1; } };
       Color.prototype = prototype;
       prototype.constructor = Color;
       const own = Object.getOwnPropertyDescriptor(prototype, "constructor");
       ({ same: new Color().constructor === Color, own: !!own && own.writable && own.enumerable,
          plain: ({}).constructor === Object })`,
    );
    expect(out).toEqual({ same: true, own: true, plain: true });
  });

  it("keeps the built-ins working", () => {
    const ctx = frozenRealm();
    const out = run(
      ctx,
      `const o = { a: 1 };
       o.toString = () => "custom";
       [String(o), ({}).toString(), Object.prototype.toString.call([]), o.hasOwnProperty("a"),
        Object.assign({}, { constructor: 1, valueOf: 2 }).valueOf, JSON.stringify({ toString: 3 })]`,
    );
    expect(out).toEqual(["custom", "[object Object]", "[object Array]", true, 2, '{"toString":3}']);
  });

  it("blocks writes to Object.prototype", () => {
    const ctx = frozenRealm();
    for (const code of [
      "Object.prototype.polluted = 1",
      "({}).__proto__.polluted = 1",
      "Object.prototype.toString = () => 'x'",
      "Object.defineProperty(Object.prototype, 'polluted', { value: 1 })",
    ]) {
      expect(thrown(ctx, code), code).toBe("TypeError");
    }
    expect(run(ctx, "[({}).polluted, ({}).toString(), ({}).constructor === Object]")).toEqual([
      undefined,
      "[object Object]",
      true,
    ]);
  });

  it("stops a naive merge from polluting through __proto__", () => {
    const ctx = frozenRealm();
    const merge = `function merge(target, source) {
      for (const key in source) {
        if (typeof source[key] === "object" && source[key] !== null) merge(target[key] ??= {}, source[key]);
        else target[key] = source[key];
      }
      return target;
    }`;
    expect(thrown(ctx, `${merge}; merge({}, JSON.parse('{"__proto__": {"polluted": 1}}'))`)).toBe("TypeError");
    expect(thrown(ctx, `${merge}; merge({}, JSON.parse('{"constructor": {"prototype": {"polluted": 1}}}'))`)).toBe(
      "TypeError",
    );
    expect(run(ctx, "({}).polluted")).toBeUndefined();
  });

  it("lets every inherited built-in be overridden, like a plain assignment", () => {
    const ctx = frozenRealm();
    const out = run(
      ctx,
      `Object.getOwnPropertyNames(Object.prototype).filter((n) => n !== "__proto__").map((n) => {
         const o = {}; o[n] = 1; return [n, Object.getOwnPropertyDescriptor(o, n)];
       })`,
    ) as [string, PropertyDescriptor][];
    expect(out.length).toBeGreaterThan(10);
    for (const [name, desc] of out) {
      expect(desc, name).toEqual({ value: 1, writable: true, enumerable: true, configurable: true });
    }
  });

  it("keeps the built-ins out of for...in", () => {
    const ctx = frozenRealm();
    expect(run(ctx, "const keys = []; for (const k in { a: 1 }) keys.push(k); keys")).toEqual(["a"]);
  });

  it("still throws on frozen objects", () => {
    const ctx = frozenRealm();
    expect(thrown(ctx, "const f = Object.freeze({}); f.toString = 1")).toBe("TypeError");
  });

  it("follows Reflect.set on a receiver with its own property", () => {
    const ctx = frozenRealm();
    // Native Reflect.set returns false on the read-only receiver; the setter
    // throws instead. Either way the value stays.
    const out = run(
      ctx,
      `const ro = Object.defineProperty({}, "valueOf", { value: 1, writable: false, configurable: true });
       try { Reflect.set(Object.prototype, "valueOf", 2, ro); } catch {}
       const rw = { valueOf: 1 };
       Reflect.set(Object.prototype, "valueOf", 2, rw);
       [ro.valueOf, rw.valueOf]`,
    );
    expect(out).toEqual([1, 2]);
  });

  it("is idempotent", () => {
    const ctx = frozenRealm();
    runInContext(SCRIPT, ctx);
    expect(run(ctx, "const o = {}; o.constructor = 1; o.constructor")).toBe(1);
  });
});

// The protection only exists if the page loads the script before anything
// else, and Tauri's plain freeze, which would run first and bring the crash
// back, stays off.
describe("freeze-prototype.js wiring", () => {
  it("is the first script of index.html, classic and blocking", () => {
    const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    const scripts = [...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts[0]).toBe('<script src="/freeze-prototype.js">');
    expect(html.indexOf(scripts[0])).toBeLessThan(html.indexOf("</head>"));
  });

  it("keeps Tauri's freezePrototype off", () => {
    const conf = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
    expect(conf.app.security.freezePrototype).toBe(false);
  });
});
