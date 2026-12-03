/**
 * Numbers as the person reads them, the Brazilian way: "12.345 tokens",
 * "US$ 0,50". The run's limit message and the agent screens share them, so
 * both say the same. A plain space follows "US$": the currency style of Intl
 * would put a no-break space there.
 */

/**
 * A cost in micro-USD, with two to four decimals. Below a hundredth of a cent
 * (100 micro-dollars) it takes up to six, which write any whole number of
 * micro-dollars exactly, so a cost that is not zero never reads "US$ 0,00".
 */
export function formatCost(microUsd: number): string {
  const tiny = microUsd > 0 && microUsd < 100;
  const usd = (microUsd / 1_000_000).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: tiny ? 6 : 4,
  });
  return `US$ ${usd}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("pt-BR");
}

/** A count and its noun, singular only for one: "1 passo", "0 passos", "1.000 passos". */
export function formatQuantity(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}
