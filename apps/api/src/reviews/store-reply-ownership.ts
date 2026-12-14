import type { AscStoreReply } from '../store-connect/asc-reviews-api';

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
