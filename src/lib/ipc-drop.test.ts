import { beforeEach, expect, test, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  inApp: true,
  channels: [] as ((count: number) => void)[],
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => tauri.inApp,
  invoke: tauri.invoke,
  Channel: class {
    constructor(onmessage: (count: number) => void) {
      tauri.channels.push(onmessage);
    }
  },
}));

vi.mock("@tauri-apps/api/event", () => {
  throw new Error("the drop count does not come through a Tauri event");
});

/** A fresh ipc module: which channel Rust has is module state. */
async function fresh() {
  vi.resetModules();
  return (await import("./ipc")).onFilesDropped;
}

/** Rust sends a count through the channel it was given last. */
function drop(count: number) {
  tauri.channels.at(-1)?.(count);
}

beforeEach(() => {
  tauri.inApp = true;
  tauri.channels = [];
  tauri.invoke.mockReset();
  tauri.invoke.mockResolvedValue(undefined);
});

test("the browser preview never asks for drops", async () => {
  const onFilesDropped = await fresh();
  tauri.inApp = false;
  const heard: number[] = [];
  const stop = onFilesDropped((count) => heard.push(count));
  drop(3);
  stop();
  expect(heard).toEqual([]);
  expect(tauri.invoke).not.toHaveBeenCalled();
  expect(tauri.channels).toEqual([]);
});

test("every listener hears a drop through one channel", async () => {
  const onFilesDropped = await fresh();
  const first: number[] = [];
  const second: number[] = [];
  const stopFirst = onFilesDropped((count) => first.push(count));
  const stopSecond = onFilesDropped((count) => second.push(count));

  expect(tauri.channels).toHaveLength(1);
  expect(tauri.invoke).toHaveBeenCalledTimes(1);
  expect(tauri.invoke).toHaveBeenCalledWith("drop_watch", { onDrop: expect.anything() }, undefined);

  drop(2);
  stopFirst();
  drop(0);
  expect(first).toEqual([2]);
  expect(second).toEqual([2, 0]);

  stopSecond();
  drop(1);
  expect(second).toEqual([2, 0]);

  // Listening again uses the channel Rust already has.
  const third: number[] = [];
  const stopThird = onFilesDropped((count) => third.push(count));
  drop(4);
  stopThird();
  expect(third).toEqual([4]);
  expect(tauri.invoke).toHaveBeenCalledTimes(1);
});

test("the same callback twice is two listeners", async () => {
  const onFilesDropped = await fresh();
  const heard: number[] = [];
  const hear = (count: number) => heard.push(count);
  const stopOne = onFilesDropped(hear);
  onFilesDropped(hear);
  drop(1);
  stopOne();
  drop(2);
  expect(heard).toEqual([1, 1, 2]);
});

test("a refused watch is asked again by the next listener", async () => {
  const onFilesDropped = await fresh();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  tauri.invoke.mockRejectedValueOnce(new Error("refused"));
  onFilesDropped(() => {});
  await new Promise((r) => setTimeout(r));
  const heard: number[] = [];
  onFilesDropped((count) => heard.push(count));
  expect(tauri.invoke).toHaveBeenCalledTimes(2);
  drop(5);
  expect(heard).toEqual([5]);
  warn.mockRestore();
});

test("a refused watch says why in the console", async () => {
  const onFilesDropped = await fresh();
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const refused = new Error("refused");
  tauri.invoke.mockRejectedValueOnce(refused);
  onFilesDropped(() => {});
  await new Promise((r) => setTimeout(r));
  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("drop_watch"), refused);

  // An accepted watch says nothing.
  onFilesDropped(() => {});
  await new Promise((r) => setTimeout(r));
  expect(tauri.invoke).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});
