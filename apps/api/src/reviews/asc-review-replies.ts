import type { Prisma } from '@prisma/client';
import { addDays } from '../analytics/analytics.support';
import type {
  AscReviewWithResponse,
  AscStoreReply,
  ReviewListQuery,
} from '../store-connect/asc-reviews-api';
import { ASC_REVIEW_LOOKBACK_DAYS } from './asc-review-locator.service';
import { matchCustomerReview, type StoredReview } from './asc-review-match';

export const ASC_REPLY_SYNC_MAX_PAGES = 5;

export interface ReplySyncReview extends StoredReview {
  id: string;
  repliedAt: Date | null;
  replyText: string | null;
}

export interface ReviewReplyUpdate {
  id: string;
  data: Prisma.ReviewUpdateManyMutationInput;
}

type SyncWindow = Pick<ReviewListQuery, 'until' | 'maxPages'>;

export function replySyncWindow(stored: ReplySyncReview[]): SyncWindow {
  const unreplied = stored.filter((review) => review.repliedAt === null);
  if (unreplied.length === 0) return { until: null, maxPages: 1 };
  if (unreplied.some((review) => review.reviewedAt === null)) {
    return { until: null, maxPages: ASC_REPLY_SYNC_MAX_PAGES };
  }
  const oldest = Math.min(
    ...unreplied.map((review) => (review.reviewedAt as Date).getTime()),
  );
  return {
    until: addDays(new Date(oldest), -ASC_REVIEW_LOOKBACK_DAYS).toISOString(),
    maxPages: ASC_REPLY_SYNC_MAX_PAGES,
  };
}

const replyDate = (reply: AscStoreReply, checkedAt: Date): Date => {
  const parsed = Date.parse(reply.lastModifiedDate);
  return Number.isNaN(parsed) ? checkedAt : new Date(parsed);
};

function replyChanges(
  review: ReplySyncReview,
  reply: AscStoreReply | null,
  checkedAt: Date,
): Prisma.ReviewUpdateManyMutationInput {
  if (reply === null) return { replyCheckedAt: checkedAt };
  const repliedAt = replyDate(reply, checkedAt);
  return {
    replyCheckedAt: checkedAt,
    ...(repliedAt.getTime() !== review.repliedAt?.getTime()
      ? { repliedAt }
      : {}),
    ...(reply.body && reply.body !== review.replyText
      ? { replyText: reply.body }
      : {}),
  };
}

export function ascReplyUpdates(
  stored: ReplySyncReview[],
  candidates: AscReviewWithResponse[],
  checkedAt: Date,
): ReviewReplyUpdate[] {
  const matches = stored.flatMap((review) => {
    const match = matchCustomerReview(review, candidates);
    return match ? [{ review, match }] : [];
  });
  const claims = new Map<string, number>();
  for (const { match } of matches) {
    claims.set(match.id, (claims.get(match.id) ?? 0) + 1);
  }
  return matches
    .filter(({ match }) => claims.get(match.id) === 1)
    .map(({ review, match }) => ({
      id: review.id,
      data: replyChanges(review, match.response, checkedAt),
    }));
}
