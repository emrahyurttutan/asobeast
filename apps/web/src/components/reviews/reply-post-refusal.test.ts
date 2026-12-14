import { describe, expect, it } from "vitest";
import type { ApiErrorEnvelope } from "@asobeast/shared";
import { ApiError } from "@/lib/api";
import { refetchAfterPostError } from "./reply-post-refusal";

const apiError = (statusCode: number) =>
  new ApiError({
    statusCode,
    error: "x",
    message: "x",
  } as ApiErrorEnvelope);

describe("refetchAfterPostError", () => {
  it("rereads the review after a 409", () => {
    expect(refetchAfterPostError(apiError(409))).toBe(true);
  });

  it("does not reread after a 403", () => {
    expect(refetchAfterPostError(apiError(403))).toBe(false);
  });

  it("does not reread after a plain error", () => {
    expect(refetchAfterPostError(new Error("network"))).toBe(false);
  });
});
