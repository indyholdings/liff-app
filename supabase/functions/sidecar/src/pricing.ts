// What Claude calls cost, from the token counts on each response.
//
// USD per million tokens, Anthropic first-party API rates (checked 2026-11-30).
// Cache writes use the 5-minute rate (1.25x input); cache reads are 0.1x input,
// except Claude Opus 5.5 ($0.20). Haiku 5.5 prices hold for prompts up to 100K
// tokens, which every Sidecar call is. A model not listed is priced as Opus 5.5,
// so an unknown model never looks cheaper than it may be.

export interface Price { input: number; output: number; cacheWrite: number; cacheRead: number; }

const PRICES: { prefix: string; label: string; price: Price }[] = [
  { prefix: "claude-haiku-5-5", label: "Claude Haiku 5.5", price: { input: 0.10, output: 0.50, cacheWrite: 0.125, cacheRead: 0.01 } },
  { prefix: "claude-opus-5-5", label: "Claude Opus 5.5", price: { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.20 } },
  { prefix: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", price: { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.10 } },
  { prefix: "claude-opus-5", label: "Claude Opus 5", price: { input: 5, output: 25, cacheWrite: 6.25, cacheRead: 0.50 } },
];

export const DEFAULT_USD_THB = 33;

export function priceFor(model: string): { label: string; price: Price; known: boolean } {
  const hit = PRICES.find((p) => model.startsWith(p.prefix));
  return hit ? { label: hit.label, price: hit.price, known: true } : { label: model, price: PRICES[1].price, known: false };
}

export function priceList() {
  return PRICES.map((p) => ({ model: p.prefix, label: p.label, ...p.price }));
}

export interface TokenCounts { input_tokens: number; output_tokens: number; cache_write_tokens: number; cache_read_tokens: number; }

export function costUsd(model: string, t: TokenCounts): number {
  const { price } = priceFor(model);
  return (t.input_tokens * price.input + t.output_tokens * price.output +
    t.cache_write_tokens * price.cacheWrite + t.cache_read_tokens * price.cacheRead) / 1_000_000;
}
