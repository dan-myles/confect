import { FunctionSpec, Ref } from "@confect/core";
import { ConvexError } from "convex/values";
import { Either, Schema } from "effect";
import {
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
} from "vitest";
import { type InvokeReturn, useConfectMutation } from "../src/mutationOptions";

const useConvexMutationMock = vi.fn();

vi.mock("convex/react", () => ({
  useMutation: (...args: unknown[]) => useConvexMutationMock(...args),
}));

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const mutationWithError = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "deleteOrFail",
    args: Schema.Struct({ id: Schema.String }),
    returns: Schema.Null,
    error: NotFound,
  }),
);

const mutationNoError = Ref.make(
  "notes",
  FunctionSpec.publicMutation({
    name: "insert",
    args: Schema.Struct({ text: Schema.String }),
    returns: Schema.String,
  }),
);

beforeEach(() => {
  useConvexMutationMock.mockReset();
});

describe("useConfectMutation", () => {
  test("InvokeReturn shape varies by error schema presence", () => {
    expectTypeOf<InvokeReturn<typeof mutationNoError>>().toEqualTypeOf<
      Promise<string>
    >();
    expectTypeOf<InvokeReturn<typeof mutationWithError>>().toEqualTypeOf<
      Promise<Either.Either<null, NotFound>>
    >();
  });

  test("resolves directly to decoded value when ref has no error schema", async () => {
    const inner = vi.fn().mockResolvedValue("note-1");
    useConvexMutationMock.mockReturnValue(inner);

    const mutate = useConfectMutation(mutationNoError);
    await expect(mutate({ text: "hi" })).resolves.toBe("note-1");
  });

  test("resolves to Either.Right when ref has an error schema and call succeeds", async () => {
    const inner = vi.fn().mockResolvedValue(null);
    useConvexMutationMock.mockReturnValue(inner);

    const mutate = useConfectMutation(mutationWithError);
    const either = await mutate({ id: "abc" });

    expect(Either.isRight(either)).toBe(true);
    if (Either.isRight(either)) expect(either.right).toBeNull();
  });

  test("resolves to Either.Left for a typed ConvexError matching the schema", async () => {
    const inner = vi
      .fn()
      .mockRejectedValue(new ConvexError({ _tag: "NotFound", id: "abc" }));
    useConvexMutationMock.mockReturnValue(inner);

    const mutate = useConfectMutation(mutationWithError);
    const either = await mutate({ id: "abc" });

    expect(Either.isLeft(either)).toBe(true);
    if (Either.isLeft(either)) {
      expect(either.left).toBeInstanceOf(NotFound);
      expect((either.left as NotFound).id).toBe("abc");
    }
  });

  test("rejects with the original error for non-ConvexError failures", async () => {
    const transportError = new Error("network down");
    const inner = vi.fn().mockRejectedValue(transportError);
    useConvexMutationMock.mockReturnValue(inner);

    const mutate = useConfectMutation(mutationNoError);
    await expect(mutate({ text: "hi" })).rejects.toBe(transportError);
  });

  test("rejects with the ConvexError when ref has no error schema", async () => {
    const convexError = new ConvexError({ _tag: "Anything", id: "abc" });
    const inner = vi.fn().mockRejectedValue(convexError);
    useConvexMutationMock.mockReturnValue(inner);

    const mutate = useConfectMutation(mutationNoError);
    await expect(mutate({ text: "hi" })).rejects.toBe(convexError);
  });

  test("calls useConvexMutation with the underlying function reference", () => {
    useConvexMutationMock.mockReturnValue(vi.fn());

    useConfectMutation(mutationWithError);

    expect(useConvexMutationMock).toHaveBeenCalledTimes(1);
    const passed = useConvexMutationMock.mock.calls[0]?.[0];
    expect(passed).toBeDefined();
  });
});
