import { isConflict } from "@/lib/api";

// A 409 from the post endpoint can mean the store already holds a reply that
// AsoBeast did not post. The API stores it on the review before refusing, so
// rereading shows the review as replied.
export function refetchAfterPostError(error: unknown): boolean {
  return isConflict(error);
}
