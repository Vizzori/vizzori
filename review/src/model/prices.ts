/** What an answer is charged for. The four never overlap. */
export interface Tokens {
  readonly input: number;
  readonly cacheWrite: number;
  readonly cacheRead: number;
  readonly output: number;
}

export const NO_TOKENS: Tokens = {
  input: 0,
  cacheWrite: 0,
  cacheRead: 0,
  output: 0,
};

export function sumOf(all: readonly Tokens[]): Tokens {
  return all.reduce(
    (sum, one) => ({
      input: sum.input + one.input,
      cacheWrite: sum.cacheWrite + one.cacheWrite,
      cacheRead: sum.cacheRead + one.cacheRead,
      output: sum.output + one.output,
    }),
    NO_TOKENS,
  );
}

/** In thousandths of a millionth of a dollar for one token, so that every price is a whole number. */
export type Price = Tokens;

const OPUS: Price = {
  input: 4_000,
  cacheWrite: 5_000,
  cacheRead: 200,
  output: 20_000,
};

/**
 * The price table of this release. `cacheWrite` is the price of the cache that lives five minutes,
 * the only one we ask for. A model joins the table when a reviewer uses it.
 * Source: https://platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-27.
 */
const PRICES: ReadonlyMap<string, Price> = new Map([
  ["claude-opus-5-5", OPUS],
  ["claude-opus-5-6", OPUS],
]);

/** What a definition may call a model, so that a release can move it to a newer one. */
const ALIASES: ReadonlyMap<string, string> = new Map([
  ["strong", "claude-opus-5-5"],
  // Of its own, so that the second agent need not be the same model as the first.
  ["verifier", "claude-opus-5-5"],
]);

/** All that `modelNamed` knows. */
export const MODEL_NAMES: readonly string[] = [
  ...ALIASES.keys(),
  ...[...PRICES.keys()].map((model) => `anthropic/${model}`),
];

/** The model behind an alias or behind `anthropic/<model>`, if this release knows its price. */
export function modelNamed(name: string): string | undefined {
  const model = ALIASES.get(name) ?? /^anthropic\/(.+)$/.exec(name)?.[1];
  return model !== undefined && PRICES.has(model) ? model : undefined;
}

export function priceOf(model: string): Price | undefined {
  return PRICES.get(model);
}

/** In millionths of a dollar, rounded up: a limit may be reached early, never late. */
export function costOf(price: Price, tokens: Tokens): number {
  const thousandths =
    price.input * tokens.input +
    price.cacheWrite * tokens.cacheWrite +
    price.cacheRead * tokens.cacheRead +
    price.output * tokens.output;
  return Math.ceil(thousandths / 1_000);
}
