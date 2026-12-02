import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosave } from "./autosave";

describe("Autosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("writes the last value of each key once things are quiet", async () => {
    const saved: [string, number][][] = [];
    const auto = new Autosave<number>(async (items) => void saved.push([...items]), 400);
    auto.set("a", 1);
    await vi.advanceTimersByTimeAsync(300);
    auto.set("a", 2);
    auto.set("b", 3);
    await vi.advanceTimersByTimeAsync(399);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual([[["a", 2], ["b", 3]]]);
  });

  it("holds a key until its save ends", async () => {
    let done = () => {};
    const auto = new Autosave<number>(() => new Promise<void>((resolve) => (done = resolve)));
    auto.set("a", 1);
    const flushed = auto.flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(auto.has("a")).toBe(true);
    done();
    await flushed;
    expect(auto.has("a")).toBe(false);
  });

  it("flushes at once, in order, and only when there is something", async () => {
    const saved: number[] = [];
    const auto = new Autosave<number>(async (items) => void saved.push(items.get("a")!));
    auto.set("a", 1);
    await auto.flush();
    auto.set("a", 2);
    await auto.flush();
    await auto.flush();
    expect(saved).toEqual([1, 2]);
  });
});
