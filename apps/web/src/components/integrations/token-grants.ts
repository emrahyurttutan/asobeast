import type { ApiTokenGrant, ApiTokenScope } from "@asobeast/shared";

export const GRANT_LABELS: Record<ApiTokenGrant, string> = {
  "reviews:post": "Can post review replies (writes to the store)",
};

export const GRANT_BADGES: Record<ApiTokenGrant, string> = {
  "reviews:post": "Posts replies",
};

export function grantsFor(
  scope: ApiTokenScope,
  postsReplies: boolean,
): ApiTokenGrant[] {
  return scope === "write" && postsReplies ? ["reviews:post"] : [];
}
