import { expect, it } from "vitest";
import type { DriveEvent } from "@/agent/drive";
import { applyEvent, type Live } from "./panel-store";

const after = (events: DriveEvent[]) => events.reduce<Live | undefined>(applyEvent, undefined);

it("puts together what is being written in a step", () => {
  expect(
    after([
      { type: "step", step: 1 },
      { type: "reasoning", delta: "Vou " },
      { type: "reasoning", delta: "ler." },
      { type: "text", delta: "Olá" },
      { type: "text", delta: "!" },
      { type: "tool_input", callId: "a", name: "kb_search", partialJson: "{" },
    ]),
  ).toEqual({ step: 1, text: "Olá!", reasoning: "Vou ler.", tool: "kb_search" });
});

it("starts over at each step", () => {
  expect(after([{ type: "step", step: 1 }, { type: "text", delta: "a" }, { type: "step", step: 2 }])).toEqual({
    step: 2,
    text: "",
    reasoning: "",
    tool: null,
  });
});
