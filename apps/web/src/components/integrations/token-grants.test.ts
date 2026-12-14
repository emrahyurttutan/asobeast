import { describe, expect, it } from "vitest";
import { grantsFor } from "./token-grants";

describe("grantsFor", () => {
  it("grants reviews:post to a write token that asks for it", () => {
    expect(grantsFor("write", true)).toEqual(["reviews:post"]);
  });

  it("grants nothing when the box is unchecked", () => {
    expect(grantsFor("write", false)).toEqual([]);
  });

  it("never grants on a read token, even with a stale checked box", () => {
    expect(grantsFor("read", true)).toEqual([]);
  });
});
