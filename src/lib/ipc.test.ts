import { beforeEach, expect, test, vi } from "vitest";

const tauri = vi.hoisted(() => ({
  inApp: true,
  send: (_: ArrayBuffer) => {},
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => tauri.inApp,
  invoke: tauri.invoke,
  Channel: class {
    constructor(onmessage: (message: ArrayBuffer) => void) {
      tauri.send = onmessage;
    }
  },
}));

import { ipc, isRunLimit, type LlmRequest } from "./ipc";

const request: LlmRequest = { runId: "run", provider: "anthropic", path: "/v1/messages", headers: [], body: "{}" };

function chunk(text: string): ArrayBuffer {
  return new TextEncoder().encode(text).buffer;
}

beforeEach(() => {
  tauri.inApp = true;
  tauri.invoke.mockReset();
});

test("a model response is complete only after its last chunk", async () => {
  tauri.invoke.mockResolvedValue({ egressId: "e", status: 200, retryAfter: null, bytes: 4, errorBody: null });
  let text = "";
  let done = false;
  const response = ipc.llmRequest(request, (bytes) => (text += new TextDecoder().decode(bytes))).then((r) => {
    done = true;
    return r;
  });
  tauri.send(chunk("ab"));
  await new Promise((r) => setTimeout(r));
  expect(done).toBe(false);
  tauri.send(chunk("cd"));
  expect((await response).status).toBe(200);
  expect(text).toBe("abcd");
});

test("a refused model request does not wait for chunks", async () => {
  tauri.invoke.mockResolvedValue({ egressId: "e", status: 429, retryAfter: "5", bytes: 9, errorBody: "devagar" });
  expect((await ipc.llmRequest(request, () => {})).errorBody).toBe("devagar");
});

test("the browser preview says the model needs the app", async () => {
  tauri.inApp = false;
  await expect(ipc.llmRequest(request, () => {})).rejects.toThrow("Disponível apenas no app desktop.");
  expect(tauri.invoke).not.toHaveBeenCalled();
});

test("budget errors are told apart", () => {
  expect(isRunLimit("Limite da execução atingido: 25 passos.")).toBe(true);
  expect(isRunLimit(new Error("Execução cancelada."))).toBe(false);
});
