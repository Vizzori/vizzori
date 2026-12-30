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

/** The models that whoever runs vizzori allows. There is no way to a model that is not in it. */
export interface ModelTable {
  /** All that `modelNamed` knows. */
  readonly names: readonly string[];
  /** The model behind an alias or behind `anthropic/<model>`. */
  modelNamed(name: string): string | undefined;
  priceOf(model: string): Price | undefined;
}

/** We speak the language of one provider so far, so every name of a model begins with it. */
const PROVIDER = "anthropic/";

export const isModelName = (name: string): boolean =>
  /^anthropic\/[a-z0-9][a-z0-9.-]*$/.test(name);

/** An alias stands for one of the names that have a price. */
export function modelTable(
  prices: Readonly<Record<string, Price>>,
  aliases: Readonly<Record<string, string>>,
): ModelTable {
  const bare = (name: string): string => name.slice(PROVIDER.length);
  const byName = new Map(
    [
      ...Object.entries(aliases),
      ...Object.keys(prices).map((name) => [name, name] as const),
    ].map(([name, model]) => [name, bare(model)]),
  );
  const byModel = new Map(
    Object.entries(prices).map(([name, price]) => [bare(name), price]),
  );
  return {
    names: [...byName.keys()],
    modelNamed: (name) => byName.get(name),
    priceOf: (model) => byModel.get(model),
  };
}

/**
 * How many tokens a text has at most. Nobody can say it exactly before the provider has counted, so this
 * is meant to be too high: a word has a few letters a token, a sign or a digit is often one by itself,
 * and so is a letter of many a script.
 */
export function tokensIn(text: string): number {
  const other = text.match(/[^\0-\x7f]/g)?.length ?? 0;
  const signs = text.match(/[!-@[-`{-~]/g)?.length ?? 0;
  return Math.ceil(
    other * 1.5 + signs / 1.5 + (text.length - other - signs) / 3,
  );
}

/**
 * So many tokens of a request that nobody has charged yet, as the kind of input that costs the most.
 * Whoever runs vizzori writes the prices, and any of them can be zero.
 */
export function dearestInput(price: Price, tokens: number): Tokens {
  const [first] = (["cacheWrite", "input", "cacheRead"] as const).toSorted(
    (one, other) => price[other] - price[one],
  );
  return { ...NO_TOKENS, [first ?? "input"]: tokens };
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
