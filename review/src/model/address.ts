import {
  readKey,
  readWebAddress,
  type Environment,
  type Key,
} from "../access/access.ts";

/** Where the model is and what opens it: sluice and a pass, a provider and a key, or a fake. */
export interface ModelAddress {
  readonly url: string;
  readonly key: Key;
}

export type ReadAddress =
  | { readonly ok: true; readonly address: ModelAddress }
  | { readonly ok: false; readonly problem: string };

/** Reads both from the environment the command was started with. */
export function readModelAddress(environment: Environment): ReadAddress {
  const url = readWebAddress(environment, "VIZZORI_MODEL_URL");
  if (!url.ok) return url;
  const key = readKey(environment, "VIZZORI_MODEL_TOKEN");
  if (!key.ok) return key;
  return { ok: true, address: { url: url.value, key: key.value } };
}
