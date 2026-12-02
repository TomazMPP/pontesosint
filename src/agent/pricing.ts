import type { Usage } from "./types";

/** Micro-dollars per token, from the published prices. Without a price here the cost is unknown. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function costMicroUsd(model: string, usage: Usage): number | null {
  const price = PRICES[model];
  if (!price) return null;
  return Math.ceil(
    usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite,
  );
}
