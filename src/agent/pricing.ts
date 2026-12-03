import type { Usage } from "./types";

/** Micro-dollars per token, from the published prices. Without a price here the cost is unknown. */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  // abliteration.ai/pricing, 2026-12: no price for writing the cache.
  "abliterated-model": { input: 1, output: 3, cacheRead: 0.1, cacheWrite: 0 },
  "abliterated-model-large-v2": { input: 3, output: 5, cacheRead: 0.3, cacheWrite: 0 },
  "abliterated-model-large-flash": { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0 },
};

/**
 * Cost of one answer, or null when it cannot be told: a model without a price,
 * or a provider that did not report what it read. Every request carries at
 * least the instructions, so nothing read means nothing was reported, not a
 * free answer.
 */
export function costMicroUsd(model: string, usage: Usage): number | null {
  const price = Object.hasOwn(PRICES, model) ? PRICES[model] : undefined;
  if (!price || usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens === 0) return null;
  return Math.ceil(
    usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead +
      usage.cacheWriteTokens * price.cacheWrite,
  );
}
