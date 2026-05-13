import { Ref } from "@confect/core";

/**
 * Stable tag for Confect query keys. Lets the bridge and hash function
 * distinguish Confect keys from arbitrary TanStack Query keys.
 */
export const CONFECT_QUERY_KEY_TAG = "confectQuery" as const;

/**
 * Sentinel placed in the encoded-args slot of a query key when the caller
 * passed `"skip"`. Must not collide with any real encoded args object.
 */
export const SKIP_SENTINEL = "__confect_skip__" as const;

/**
 * Query-key shape used for every Confect query in the TanStack cache.
 *
 * - `[0]` — fixed tag
 * - `[1]` — Convex function name (e.g. `"notes:list"`), already a stable string
 * - `[2]` — encoded args (the result of `Ref.encodeArgsSync`), or `SKIP_SENTINEL`
 */
export type ConfectQueryKey = readonly [
  tag: typeof CONFECT_QUERY_KEY_TAG,
  functionName: string,
  encodedArgs: unknown,
];

export const makeKey = <Ref_ extends Ref.AnyPublicQuery>(
  ref: Ref_,
  args: Ref.Args<Ref_>,
): ConfectQueryKey => [
  CONFECT_QUERY_KEY_TAG,
  Ref.getConvexFunctionName(ref),
  Ref.encodeArgsSync(ref, args),
];

export const makeSkipKey = (ref: Ref.AnyPublicQuery): ConfectQueryKey => [
  CONFECT_QUERY_KEY_TAG,
  Ref.getConvexFunctionName(ref),
  SKIP_SENTINEL,
];

export const isConfectQueryKey = (
  key: ReadonlyArray<unknown>,
): key is ConfectQueryKey =>
  key.length === 3 && key[0] === CONFECT_QUERY_KEY_TAG;

export const isSkipKey = (key: ConfectQueryKey): boolean =>
  key[2] === SKIP_SENTINEL;

export const hashConfectQueryKey = (key: ConfectQueryKey): string =>
  `${CONFECT_QUERY_KEY_TAG}|${key[1]}|${JSON.stringify(key[2])}`;
