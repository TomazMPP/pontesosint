import { describe, expect, it } from "vitest";
import { costMicroUsd } from "./pricing";
import type { Usage } from "./types";

const usage = (u: Partial<Usage>): Usage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...u });

describe("costMicroUsd", () => {
  it("prices each kind of token", () => {
    const used = usage({ inputTokens: 1000, outputTokens: 100, cacheReadTokens: 2000, cacheWriteTokens: 10 });
    expect(costMicroUsd("claude-opus-5-5", used)).toBe(4000 + 2000 + 400 + 50);
    expect(costMicroUsd("abliterated-model", used)).toBe(1000 + 300 + 200);
    expect(costMicroUsd("abliterated-model-large-v2", used)).toBe(3000 + 500 + 600);
    expect(costMicroUsd("abliterated-model-large-flash", used)).toBe(1000 + 200 + 200);
  });

  it("does not know the cost of a model without a price", () => {
    expect(costMicroUsd("gpt-x", usage({ inputTokens: 10 }))).toBeNull();
    expect(costMicroUsd("constructor", usage({ inputTokens: 10 }))).toBeNull();
  });

  it("does not take an answer whose usage the provider left out for a free one", () => {
    expect(costMicroUsd("abliterated-model", usage({}))).toBeNull();
    expect(costMicroUsd("abliterated-model", usage({ outputTokens: 50 }))).toBeNull();
    expect(costMicroUsd("claude-opus-5-5", usage({ cacheReadTokens: 100 }))).toBe(20);
  });
});
