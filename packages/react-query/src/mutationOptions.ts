import { Ref } from "@confect/core";
import { useMutation as useConvexMutation } from "convex/react";
import { Cause, Effect, Either, Exit } from "effect";

/**
 * Resolved value type for a Confect mutation/action invocation:
 * - `Promise<A>` when the ref does not declare a typed error schema
 * - `Promise<Either<A, E>>` when it does
 *
 * Matches the semantics of the corresponding helper in `@confect/react`.
 */
export type InvokeReturn<Ref_ extends Ref.Any> = [Ref.Error<Ref_>] extends [
  never,
]
  ? Promise<Ref.Returns<Ref_>>
  : Promise<Either.Either<Ref.Returns<Ref_>, Ref.Error<Ref_>>>;

const invokeAsEither = async <Ref_ extends Ref.Any>(
  ref: Ref_,
  invoke: (
    fnRef: Ref.FunctionReference<Ref_>,
    encodedArgs: unknown,
  ) => PromiseLike<unknown>,
  args: Ref.OptionalArgs<Ref_>,
): Promise<Either.Either<Ref.Returns<Ref_>, Ref.Error<Ref_>>> => {
  const exit = await Effect.runPromiseExit(
    Ref.runWithCodec(ref, (args[0] ?? {}) as Ref.Args<Ref_>, invoke).pipe(
      Effect.catchTag("ParseError", Effect.die),
      Effect.either,
    ),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};

/**
 * Returns a function suitable for use as TanStack's `mutationFn`.
 *
 * If the ref declares an `error` schema, the returned promise resolves to an
 * `Either` with the decoded `returns` on the right and the decoded typed
 * error on the left. Otherwise it resolves directly to the decoded `returns`.
 * Non-typed errors (network failures, server defects, etc.) reject the
 * promise — which is what TanStack expects for retry/backoff to apply.
 *
 * Usage:
 *
 * ```ts
 * const createTask = useConfectMutation(refs.public.tasks.create);
 * const { mutate, mutateAsync } = useMutation({ mutationFn: createTask });
 * ```
 */
export const useConfectMutation = <Mutation extends Ref.AnyPublicMutation>(
  ref: Mutation,
): ((...args: Ref.OptionalArgs<Mutation>) => InvokeReturn<Mutation>) => {
  const functionReference = Ref.getFunctionReference(ref);
  const actualMutation = useConvexMutation(functionReference);

  return ((...args: Ref.OptionalArgs<Mutation>) =>
    invokeAsEither(ref, (_, encodedArgs) => actualMutation(encodedArgs), args).then(
      (either) => (Ref.hasErrorSchema(ref) ? either : Either.getOrThrow(either)),
    )) as (...args: Ref.OptionalArgs<Mutation>) => InvokeReturn<Mutation>;
};
