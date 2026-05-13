import { Ref } from "@confect/core";
import type { UseQueryOptions } from "@tanstack/react-query";
import { CONFECT_REF_META_KEY } from "./ConfectQueryClient.js";
import {
  type ConfectQueryKey,
  makeKey,
  makeSkipKey,
} from "./internal/keys.js";

/**
 * Same args-or-skip shape used by `@confect/react`'s `useQuery`: queries with
 * no required args may omit `args`, queries with required args must pass them
 * (or `"skip"`).
 */
type ConfectQueryArgs<Query extends Ref.AnyPublicQuery> =
  keyof Ref.Args<Query> extends never
    ? [args?: Ref.Args<Query> | "skip"]
    : [args: Ref.Args<Query> | "skip"];

/**
 * Build TanStack `useQuery` options for a Confect `Ref`.
 *
 * The returned options carry the originating ref on `meta` so the bridge
 * (`ConfectQueryClient`) can drive codec-aware encoding/decoding without a
 * global registry.
 *
 * Requires `ConfectQueryClient.queryFn()` to be installed as the default
 * `queryFn` on your `QueryClient`. See package README for the setup snippet.
 *
 * Usage:
 *
 * ```ts
 * const { data, error, isPending } = useQuery(
 *   confectQuery(refs.public.tasks.list, { limit: 10 }),
 * );
 * ```
 *
 * `data` is the already-decoded `Ref.Returns<R>`; `error` is the decoded
 * typed error (`Ref.Error<R>`) when the ref declares one, or any other thrown
 * error otherwise.
 */
export function confectQuery<Query extends Ref.AnyPublicQuery>(
  ref: Query,
  ...rest: ConfectQueryArgs<Query>
): UseQueryOptions<
  Ref.Returns<Query>,
  Ref.Error<Query> | Error,
  Ref.Returns<Query>,
  ConfectQueryKey
> {
  const args = rest[0];
  const meta = { [CONFECT_REF_META_KEY]: ref } as Record<string, unknown>;

  if (args === "skip") {
    return {
      queryKey: makeSkipKey(ref),
      enabled: false,
      staleTime: Infinity,
      meta,
    };
  }

  return {
    queryKey: makeKey(ref, (args ?? {}) as Ref.Args<Query>),
    staleTime: Infinity,
    meta,
  };
}
