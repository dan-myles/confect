import { FunctionSpec, Ref } from "@confect/core";
import { Schema } from "effect";
import { describe, expect, test } from "vitest";
import { confectQuery } from "../src/queryOptions";
import { CONFECT_REF_META_KEY } from "../src/ConfectQueryClient";
import { SKIP_SENTINEL } from "../src/internal/keys";

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", {
  id: Schema.String,
}) {}

const queryWithRequiredArgs = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "getOrFail",
    args: Schema.Struct({ id: Schema.String }),
    returns: Schema.Struct({ text: Schema.String }),
    error: NotFound,
  }),
);

const queryNoArgs = Ref.make(
  "notes",
  FunctionSpec.publicQuery({
    name: "list",
    args: Schema.Struct({}),
    returns: Schema.Array(Schema.Struct({ text: Schema.String })),
  }),
);

describe("confectQuery", () => {
  test("builds a queryKey of [tag, functionName, encodedArgs]", () => {
    const opts = confectQuery(queryWithRequiredArgs, { id: "abc" });

    expect(opts.queryKey[0]).toBe("confectQuery");
    expect(opts.queryKey[1]).toBe("notes:getOrFail");
    expect(opts.queryKey[2]).toEqual({ id: "abc" });
  });

  test("stashes the originating ref on `meta` for the bridge", () => {
    const opts = confectQuery(queryWithRequiredArgs, { id: "abc" });

    expect(opts.meta).toBeDefined();
    expect(opts.meta?.[CONFECT_REF_META_KEY]).toBe(queryWithRequiredArgs);
  });

  test("staleTime defaults to Infinity (Convex subs are reactive)", () => {
    const opts = confectQuery(queryNoArgs, {});
    expect(opts.staleTime).toBe(Infinity);
  });

  test("`enabled` is not set on non-skip calls (defaults to true)", () => {
    const opts = confectQuery(queryNoArgs, {});
    expect(opts.enabled).toBeUndefined();
  });

  test("treats omitted args as empty object for a no-arg query", () => {
    const opts = confectQuery(queryNoArgs);
    expect(opts.queryKey[2]).toEqual({});
  });

  test("`skip` produces enabled: false with the skip sentinel", () => {
    const opts = confectQuery(queryWithRequiredArgs, "skip");

    expect(opts.enabled).toBe(false);
    expect(opts.queryKey[2]).toBe(SKIP_SENTINEL);
    expect(opts.queryKey[1]).toBe("notes:getOrFail");
  });

  test("`skip` on a no-arg query also disables and uses the sentinel", () => {
    const opts = confectQuery(queryNoArgs, "skip");

    expect(opts.enabled).toBe(false);
    expect(opts.queryKey[2]).toBe(SKIP_SENTINEL);
  });
});
