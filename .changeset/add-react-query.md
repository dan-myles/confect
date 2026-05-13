---
"@confect/react-query": minor
---

Add `@confect/react-query` package: TanStack Query bindings for Confect refs.

- `ConfectQueryClient` bridges Convex WebSocket subscriptions into a TanStack `QueryClient`'s cache, decoding values through the ref's codec on the way in.
- `confectQuery(ref, args)` returns options for `useQuery`; cache holds already-decoded `Ref.Returns<R>` and typed errors flow through TanStack's native `error` channel as `Ref.Error<R>`.
- `useConfectMutation(ref)` returns a `mutationFn` for use with `useMutation`; preserves the `Either<Returns, Error>` resolution shape for refs with an error schema and resolves directly otherwise.
- `ConfectQueryClientProvider` exposes the client to descendants via React context.

Out of scope for this initial release: SSR, paginated/infinite queries, and a dedicated action hook.
