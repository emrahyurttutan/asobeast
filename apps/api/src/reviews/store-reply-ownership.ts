import type { AscStoreReply } from '../store-connect/asc-reviews-api';
import type { PlayDeveloperReply } from '../store-connect/play/play-publisher-api';

/**
 * The reply App Store Connect shows on a review that AsoBeast did not post,
 * or null. A reply whose id is the one AsoBeast remembers is our own and may
 * be posted over. Any other reply counts, pending or published.
 */
export function foreignAppleReply(
  reply: AscStoreReply | null,
  storeResponseId: string | null,
): AscStoreReply | null {
  if (reply === null || reply.id === storeResponseId) return null;
  return reply;
}

/**
 * The developer reply Google Play shows on a review that AsoBeast did not
 * post, or null. Play gives a reply no id, so a reply whose text is the one
 * AsoBeast last posted (ignoring surrounding spacing) is our own.
 */
export function foreignPlayReply(
  reply: PlayDeveloperReply | null,
  postedText: string | null,
): PlayDeveloperReply | null {
  if (reply === null) return null;
  if (postedText && reply.text.trim() === postedText.trim()) return null;
  return reply;
}
