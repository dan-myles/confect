import { Ref } from "@confect/core";
import {
  hashKey,
  notifyManager,
  type Query,
  type QueryCache,
  type QueryClient,
  type QueryFunction,
  type QueryFunctionContext,
  type QueryKey,
} from "@tanstack/react-query";
import type { ConvexReactClient, Watch } from "convex/react";
import { Option } from "effect";
import {
  type ConfectQueryKey,
  hashConfectQueryKey,
  isConfectQueryKey,
  isSkipKey,
} from "./internal/keys.js";

/**
 * Meta key under which `confectQuery()` stashes the originating `Ref`. The
 * bridge reads this back in `queryFn` and in `subscribeInner` to drive
 * codec-aware encoding/decoding.
 */
export const CONFECT_REF_META_KEY = "confectRef" as const;

type SubscriptionEntry = {
  readonly ref: Ref.AnyPublicQuery;
  readonly watch: Watch<unknown>;
  readonly unsubscribe: () => void;
  readonly queryKey: ConfectQueryKey;
};

const isServer = (): boolean => typeof window === "undefined";

const readRefFromMeta = (
  meta: Record<string, unknown> | undefined,
): Ref.AnyPublicQuery | undefined => {
  if (meta === undefined) return undefined;
  const ref = meta[CONFECT_REF_META_KEY];
  return ref as Ref.AnyPublicQuery | undefined;
};

const readRefFromQuery = (query: Query): Ref.AnyPublicQuery | undefined =>
  readRefFromMeta(query.options.meta);

/**
 * Bridges Convex WebSocket subscriptions into a TanStack Query `QueryClient`.
 *
 * For every `confectQuery(...)` entry that lands in the cache:
 * - subscribes to the underlying Convex query via `ConvexReactClient.watchQuery`
 * - decodes incoming values through the ref's codec and writes them as cache data
 * - decodes typed `ConvexError`s through the ref's error schema and surfaces
 *   them via TanStack's native error channel (with `TError = Ref.Error<R>`)
 *
 * Modeled after `ConvexQueryClient` from `@convex-dev/react-query`, with codec
 * awareness baked into the data path.
 */
export class ConfectQueryClient {
  readonly convexClient: ConvexReactClient;
  private readonly subscriptions: Map<string, SubscriptionEntry> = new Map();
  private cacheUnsubscribe: (() => void) | undefined;
  private _queryClient: QueryClient | undefined;

  constructor(convexClient: ConvexReactClient) {
    this.convexClient = convexClient;
  }

  /**
   * Connect this bridge to a TanStack `QueryClient`. Must be called before any
   * Confect query renders. Typically you call this once during app setup,
   * immediately after constructing both clients.
   */
  connect(queryClient: QueryClient): void {
    if (this.cacheUnsubscribe !== undefined) {
      throw new Error(
        "ConfectQueryClient is already connected to a QueryClient",
      );
    }
    this._queryClient = queryClient;
    this.cacheUnsubscribe = this.subscribeInner(queryClient.getQueryCache());
  }

  /**
   * Tear down all Convex subscriptions and detach from the QueryClient. Useful
   * for tests and HMR.
   */
  disconnect(): void {
    this.cacheUnsubscribe?.();
    this.cacheUnsubscribe = undefined;
    for (const entry of this.subscriptions.values()) {
      entry.unsubscribe();
    }
    this.subscriptions.clear();
    this._queryClient = undefined;
  }

  /**
   * Returns the `queryKeyHashFn` to install as the global default on a
   * `QueryClient`. Confect keys must be hashed by us so the encoded args slot
   * gets serialized deterministically; non-Confect keys fall through to
   * TanStack's standard `hashKey`.
   *
   * TanStack does not honor a per-query `queryKeyHashFn`; this *must* be set
   * on `QueryClient.defaultOptions.queries.queryKeyHashFn`.
   */
  hashFn(
    otherHashFn: (key: ReadonlyArray<unknown>) => string = hashKey,
  ): (key: ReadonlyArray<unknown>) => string {
    return (key) =>
      isConfectQueryKey(key) ? hashConfectQueryKey(key) : otherHashFn(key);
  }

  /**
   * Returns the `queryFn` to install as the global default on a `QueryClient`.
   * Performs the initial fetch via `ConvexReactClient.query`, then decodes the
   * result through the ref's codec.
   *
   * Pass `otherFetch` to handle non-Confect query keys (defaults to throwing).
   */
  queryFn(
    otherFetch: QueryFunction<unknown, QueryKey> = throwBecauseNotConfectQuery,
  ): QueryFunction<unknown, QueryKey> {
    return async (context: QueryFunctionContext<QueryKey>) => {
      if (!isConfectQueryKey(context.queryKey)) {
        return otherFetch(context);
      }
      if (isSkipKey(context.queryKey)) {
        // Should not happen: skipped queries are gated by `enabled: false`.
        throw new Error(
          "ConfectQueryClient.queryFn invoked for a skipped query; check that `enabled` is honored",
        );
      }
      if (isServer()) {
        throw new Error(
          "SSR is not supported by @confect/react-query in v0.1; use `enabled: false` on the server or render client-side only",
        );
      }
      const ref = readRefFromMeta(context.meta);
      if (ref === undefined) {
        throw new Error(
          "ConfectQueryClient.queryFn could not resolve the originating Ref; ensure `confectQuery(ref, args)` was used to build the queryOptions",
        );
      }
      const [, , encodedArgs] = context.queryKey;
      const encodedReturns = await this.convexClient.query(
        Ref.getFunctionReference(ref),
        encodedArgs as Parameters<ConvexReactClient["query"]>[1],
      );
      return Ref.decodeReturnsSync(ref, encodedReturns);
    };
  }

  private get queryClient(): QueryClient {
    if (this._queryClient === undefined) {
      throw new Error(
        "ConfectQueryClient is not connected to a QueryClient; call `client.connect(queryClient)` first",
      );
    }
    return this._queryClient;
  }

  /**
   * Subscribe to QueryCache events. Mirrors the strategy from
   * `@convex-dev/react-query`'s `ConvexQueryClient.subscribeInner`:
   * - `added`: open a Convex `watchQuery` subscription
   * - `removed`: close it (fires after `gcTime` when the last observer unmounts)
   * - `updated`: ignore — used only to defend against recursion
   */
  private subscribeInner(queryCache: QueryCache): () => void {
    if (isServer()) return () => {};
    return queryCache.subscribe((event) => {
      const queryKey = event.query.queryKey as ReadonlyArray<unknown>;
      if (!isConfectQueryKey(queryKey)) return;
      if (isSkipKey(queryKey)) return;

      switch (event.type) {
        case "added": {
          const ref = readRefFromQuery(event.query);
          if (ref === undefined) {
            // No ref on meta — likely a manually-constructed key. Skip.
            return;
          }
          const [, , encodedArgs] = queryKey;
          const watch = this.convexClient.watchQuery(
            Ref.getFunctionReference(ref),
            encodedArgs as Parameters<ConvexReactClient["watchQuery"]>[1],
            {},
          );
          const unsubscribe = watch.onUpdate(() => {
            this.onUpdateQueryHash(event.query.queryHash);
          });
          this.subscriptions.set(event.query.queryHash, {
            ref,
            watch,
            unsubscribe,
            queryKey,
          });
          // Push any currently-available value immediately. This covers the
          // case where the Convex client already has the result cached from a
          // prior subscription.
          this.onUpdateQueryHash(event.query.queryHash);
          return;
        }
        case "removed": {
          const entry = this.subscriptions.get(event.query.queryHash);
          if (entry === undefined) return;
          entry.unsubscribe();
          this.subscriptions.delete(event.query.queryHash);
          return;
        }
        default:
          // `updated`, `observerAdded`, `observerRemoved`,
          // `observerResultsUpdated`, `observerOptionsUpdated` — no-op.
          // We deliberately do not chase `updated` events even when they
          // originate from us; the recursion guard exists to make this safe.
          return;
      }
    });
  }

  /**
   * Push the current Convex value for `queryHash` into the TanStack cache,
   * decoding via the ref's codec. Called once on subscription start and again
   * on every Convex WebSocket update for that query.
   */
  private onUpdateQueryHash(queryHash: string): void {
    notifyManager.batch(() => {
      const entry = this.subscriptions.get(queryHash);
      if (entry === undefined) return;
      const query = this.queryClient.getQueryCache().get(queryHash);
      if (query === undefined) return;

      let encoded: unknown;
      try {
        encoded = entry.watch.localQueryResult();
      } catch (error) {
        // The Convex client threw — either a typed `ConvexError` or some other
        // failure (network, server runtime). Decode if possible, then surface
        // through TanStack's native error channel.
        const surfaced = decodeOrPassThrough(entry.ref, error);
        query.setState({
          error: surfaced as Error,
          errorUpdateCount: query.state.errorUpdateCount + 1,
          errorUpdatedAt: Date.now(),
          fetchFailureCount: query.state.fetchFailureCount + 1,
          fetchFailureReason: surfaced as Error,
          fetchStatus: "idle",
          status: "error",
        });
        return;
      }

      if (encoded === undefined) {
        // Convex doesn't have a value yet — leave TanStack's `pending` state
        // intact. `queryFn` (the initial fetch) will populate it.
        return;
      }

      let decoded: unknown;
      try {
        decoded = Ref.decodeReturnsSync(entry.ref, encoded);
      } catch (decodeError) {
        // Server returned data the ref's returns schema can't accept. This is
        // a defect — surface as a TanStack error.
        query.setState({
          error: decodeError as Error,
          errorUpdateCount: query.state.errorUpdateCount + 1,
          errorUpdatedAt: Date.now(),
          fetchFailureCount: query.state.fetchFailureCount + 1,
          fetchFailureReason: decodeError as Error,
          fetchStatus: "idle",
          status: "error",
        });
        return;
      }

      this.queryClient.setQueryData(entry.queryKey, decoded);
    });
  }
}

const decodeOrPassThrough = (
  ref: Ref.AnyPublicQuery,
  error: unknown,
): unknown => {
  if (!Ref.isConvexError(error)) return error;
  try {
    const decoded = Ref.decodeErrorSync(ref, error.data);
    return Option.isSome(decoded) ? decoded.value : error;
  } catch {
    // If decoding the error itself fails, fall back to the raw ConvexError so
    // the user at least sees the original failure.
    return error;
  }
};

const throwBecauseNotConfectQuery: QueryFunction<unknown, QueryKey> = (
  context,
) => {
  throw new Error(
    `Query key is not a Confect query key: ${JSON.stringify(context.queryKey)}`,
  );
};
