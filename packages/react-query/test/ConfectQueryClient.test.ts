import { FunctionSpec, Ref } from "@confect/core";
import { hashKey, QueryClient, QueryObserver } from "@tanstack/react-query";
import type { ConvexReactClient, Watch } from "convex/react";
import { ConvexError } from "convex/values";
import { Schema } from "effect";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

// The bridge no-ops `subscribeInner` when `typeof window === "undefined"`
// (i.e. on the server). Vitest runs in Node by default, so we stub a fake
// window before any test runs to exercise the browser code path.
beforeAll(() => {
  vi.stubGlobal("window", globalThis);
});
afterAll(() => {
  vi.unstubAllGlobals();
});
import {
  CONFECT_REF_META_KEY,
  ConfectQueryClient,
} from "../src/ConfectQueryClient";
import { confectQuery } from "../src/queryOptions";

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const queryNoError = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "list",
    args: Schema.Struct({}),
    returns: Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
);

const queryWithError = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "getOrFail",
    args: Schema.Struct({ id: Schema.String }),
    returns: Schema.Struct({ text: Schema.String }),
    error: NotFound,
  }),
);

class FakeWatch<T> implements Watch<T> {
  private value: T | undefined;
  private error: unknown | undefined;
  private listeners: Set<() => void> = new Set();

  constructor(initial: T | undefined = undefined) {
    this.value = initial;
  }

  onUpdate(callback: () => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  localQueryResult(): T | undefined {
    if (this.error !== undefined) throw this.error;
    return this.value;
  }

  journal() {
    return undefined;
  }

  setValue(next: T): void {
    this.value = next;
    this.error = undefined;
    this.listeners.forEach((cb) => cb());
  }

  setError(error: unknown): void {
    this.error = error;
    this.listeners.forEach((cb) => cb());
  }
}

const makeFakeConvexClient = () => {
  const watches: FakeWatch<unknown>[] = [];
  const watchQuery = vi.fn(() => {
    const watch = new FakeWatch<unknown>();
    watches.push(watch);
    return watch;
  });
  const query = vi.fn();
  return {
    convex: {
      watchQuery,
      query,
    } as unknown as ConvexReactClient,
    watches,
    watchQuery,
    query,
  };
};

const makeQueryClient = (bridge: ConfectQueryClient) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        queryKeyHashFn: bridge.hashFn(),
        queryFn: bridge.queryFn(),
        retry: false,
      },
    },
  });
  bridge.connect(queryClient);
  return queryClient;
};

/**
 * Observe a query so the cache fires its `added` event. Returns a cleanup
 * function that destroys the observer (which will fire `removed` after gcTime,
 * not synchronously — fine for these tests).
 */
const observe = (queryClient: QueryClient, options: unknown) => {
  const observer = new QueryObserver(
    queryClient,
    options as ConstructorParameters<typeof QueryObserver>[1],
  );
  const unsubscribe = observer.subscribe(() => {});
  return () => {
    unsubscribe();
    observer.destroy();
  };
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ConfectQueryClient", () => {
  test("hashFn produces a stable string for Confect keys", () => {
    const bridge = new ConfectQueryClient(
      {} as unknown as ConvexReactClient,
    );
    const fn = bridge.hashFn();
    const hash = fn(["confectQuery", "notes:list", {}]);
    expect(hash).toBe('confectQuery|notes:list|{}');
  });

  test("hashFn falls through to default for non-Confect keys", () => {
    const bridge = new ConfectQueryClient(
      {} as unknown as ConvexReactClient,
    );
    const fn = bridge.hashFn();
    const key = ["other", { a: 1 }];
    expect(fn(key)).toBe(hashKey(key));
  });

  test("opens a watchQuery subscription when a Confect query is added to the cache", () => {
    const { convex, watchQuery } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryNoError, {});
    const cleanup = observe(queryClient, opts);

    expect(watchQuery).toHaveBeenCalledTimes(1);
    const callArgs = watchQuery.mock.calls[0] as unknown as unknown[];
    expect(callArgs[1]).toEqual({});

    cleanup();
    bridge.disconnect();
  });

  test("writes decoded data to the cache when the watch resolves", () => {
    const { convex, watches } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryNoError, {});
    const cleanup = observe(queryClient, opts);

    const watch = watches[0];
    expect(watch).toBeDefined();
    watch!.setValue([{ text: "hello" }]);

    const data = queryClient.getQueryData(opts.queryKey);
    expect(data).toEqual([{ text: "hello" }]);

    cleanup();
    bridge.disconnect();
  });

  test("decodes a typed ConvexError and pushes it through the error channel", () => {
    const { convex, watches } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryWithError, { id: "abc" });
    const cleanup = observe(queryClient, opts);
    const watch = watches[0];
    expect(watch).toBeDefined();

    watch!.setError(new ConvexError({ _tag: "NotFound", id: "abc" }));

    const query = queryClient
      .getQueryCache()
      .find({ queryKey: opts.queryKey });
    expect(query?.state.status).toBe("error");
    expect(query?.state.error).toBeInstanceOf(NotFound);
    expect((query?.state.error as NotFound).id).toBe("abc");

    cleanup();
    bridge.disconnect();
  });

  test("surfaces a non-typed error untouched through the error channel", () => {
    const { convex, watches } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryWithError, { id: "abc" });
    const cleanup = observe(queryClient, opts);
    const watch = watches[0];
    expect(watch).toBeDefined();

    const transportError = new Error("network down");
    watch!.setError(transportError);

    const query = queryClient
      .getQueryCache()
      .find({ queryKey: opts.queryKey });
    expect(query?.state.status).toBe("error");
    expect(query?.state.error).toBe(transportError);

    cleanup();
    bridge.disconnect();
  });

  test("does nothing on `added` for Confect-shaped keys without a ref on meta", () => {
    const { convex, watchQuery } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const cleanup = observe(queryClient, {
      queryKey: ["confectQuery", "notes:list", {}],
      // No `meta`. The bridge cannot resolve a ref.
    });

    expect(watchQuery).not.toHaveBeenCalled();

    cleanup();
    bridge.disconnect();
  });

  test("skipped queries don't trigger watchQuery", () => {
    const { convex, watchQuery } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryWithError, "skip");
    const cleanup = observe(queryClient, opts);

    expect(watchQuery).not.toHaveBeenCalled();

    cleanup();
    bridge.disconnect();
  });

  test("disconnect tears down all open Convex subscriptions", () => {
    const { convex, watches } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const queryClient = makeQueryClient(bridge);

    const opts = confectQuery(queryNoError, {});
    const cleanup = observe(queryClient, opts);

    bridge.disconnect();

    // After disconnect, subsequent watch updates must not push into TanStack.
    const before = queryClient.getQueryData(opts.queryKey);
    watches[0]?.setValue([{ text: "ignored" }]);
    const after = queryClient.getQueryData(opts.queryKey);
    expect(after).toBe(before);

    cleanup();
  });

  test("connect throws if called twice", () => {
    const { convex } = makeFakeConvexClient();
    const bridge = new ConfectQueryClient(convex);
    const qc = new QueryClient();
    bridge.connect(qc);
    expect(() => bridge.connect(qc)).toThrow();
    bridge.disconnect();
  });

  test("meta carries the originating ref end-to-end", () => {
    const opts = confectQuery(queryWithError, { id: "abc" });
    expect(opts.meta?.[CONFECT_REF_META_KEY]).toBe(queryWithError);
  });
});
