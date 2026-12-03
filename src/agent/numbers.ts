/**
 * Numbers as the person reads them, the Brazilian way: "12.345 tokens",
 * "US$ 0,50". The run's limit message and the agent screens share them, so
 * both say the same. A plain space follows "US$": the currency style of Intl
 * would put a no-break space there.
 */

/** A cost in micro-USD, with two to four decimals. */
export function formatCost(microUsd: number): string {
  const usd = (microUsd / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return `US$ ${usd}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("pt-BR");
}
