import { expect, test, vi } from "vitest";

// Outside the desktop app a Channel cannot be built: Tauri's throws a TypeError.
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(),
  Channel: class {
    constructor() {
      throw new TypeError("Cannot read properties of undefined (reading 'transformCallback')");
    }
  },
}));

import { ipc } from "@/lib/ipc";

test("a scan in the browser preview says it needs the desktop app", async () => {
  await expect(ipc.wmnScan("run", () => {})).rejects.toThrow("Disponível apenas no app desktop.");
});
