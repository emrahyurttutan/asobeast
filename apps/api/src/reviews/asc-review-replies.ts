import type { Prisma } from '@prisma/client';
import { addDays } from '../analytics/analytics.support';
import type {
  AscReviewWithResponse,
  AscStoreReply,
  ReviewListQuery,
} from '../store-connect/asc-reviews-api';
import { ASC_REVIEW_LOOKBACK_DAYS } from './asc-review-locator.service';
import {
  matchCustomerReview,
  reviewContentKey,
  type StoredReview,
} from './asc-review-match';

export const ASC_REPLY_SYNC_MAX_PAGES = 5;

/** Rows one batched check may name, well inside the bind parameter limit. */
export const ASC_REPLY_CHECK_BATCH = 1000;

export interface ReplySyncReview extends StoredReview {
  id: string;
  storeReviewId: string | null;
  repliedAt: Date | null;
  replyText: string | null;
}

export interface ReviewReplyUpdate {
  id: string;
  data: Prisma.ReviewUpdateManyMutationInput;
}

export interface ReplyWrite {
  where: Prisma.ReviewWhereInput;
  data: Prisma.ReviewUpdateManyMutationInput;
}

/** What the stored reviews still waiting on a reply look like. */
export interface PendingReplies {
  unreplied: number;
  undated: number;
  oldest: Date | null;
}

type SyncWindow = Pick<ReviewListQuery, 'until' | 'maxPages'>;

export function replySyncWindow(pending: PendingReplies): SyncWindow {
  if (pending.unreplied === 0) return { until: null, maxPages: 1 };
  if (pending.undated > 0 || pending.oldest === null) {
    return { until: null, maxPages: ASC_REPLY_SYNC_MAX_PAGES };
  }
  return {
    until: addDays(pending.oldest, -ASC_REVIEW_LOOKBACK_DAYS).toISOString(),
    maxPages: ASC_REPLY_SYNC_MAX_PAGES,
  };
}

/**
 * The earliest review date a candidate could belong to: the lookback before
 * the oldest candidate. Null when a candidate date is unreadable, since then
 * any stored review may be its match.
 */
export function replyCandidateFloor(
  candidates: AscReviewWithResponse[],
): Date | null {
  let oldest = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    const created = Date.parse(candidate.createdDate);
    if (Number.isNaN(created)) return null;
    if (created < oldest) oldest = created;
  }
  return Number.isFinite(oldest)
    ? addDays(new Date(oldest), -ASC_REVIEW_LOOKBACK_DAYS)
    : null;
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

/** True when the update ties a stored review to its App Store Connect id. */
export const linksReview = (data: ReviewReplyUpdate['data']): boolean =>
  data.storeReviewId !== undefined;

/**
 * A linked review is matched only by its remembered id: when that candidate
 * is not in the read, it gets no update. Candidates any stored review is
 * linked to never reach content matching, so an unlinked twin cannot take
 * them. Unlinked reviews match the rest by content and are linked to the
 * candidate they match, unless two of them claim the same candidate.
 */
export function ascReplyUpdates(
  stored: ReplySyncReview[],
  candidates: AscReviewWithResponse[],
  checkedAt: Date,
): ReviewReplyUpdate[] {
  const byId = new Map(
    candidates.map((candidate) => [candidate.id, candidate]),
  );
  const updates: ReviewReplyUpdate[] = [];
  const linkedIds = new Set<string>();
  const unlinked: ReplySyncReview[] = [];
  for (const review of stored) {
    if (review.storeReviewId === null) {
      unlinked.push(review);
      continue;
    }
    linkedIds.add(review.storeReviewId);
    const match = byId.get(review.storeReviewId);
    if (match) {
      updates.push({
        id: review.id,
        data: replyChanges(review, match.response, checkedAt),
      });
    }
  }
  const byContent = new Map<string, AscReviewWithResponse[]>();
  for (const candidate of candidates) {
    if (linkedIds.has(candidate.id)) continue;
    const key = reviewContentKey(
      candidate.rating,
      candidate.body,
      candidate.title,
    );
    const bucket = byContent.get(key);
    if (bucket) bucket.push(candidate);
    else byContent.set(key, [candidate]);
  }
  const matches = unlinked.flatMap((review) => {
    const match = matchCustomerReview(
      review,
      byContent.get(
        reviewContentKey(review.score, review.text, review.title),
      ) ?? [],
    );
    return match ? [{ review, match }] : [];
  });
  const claims = new Map<string, number>();
  for (const { match } of matches) {
    claims.set(match.id, (claims.get(match.id) ?? 0) + 1);
  }
  for (const { review, match } of matches) {
    if (claims.get(match.id) !== 1) continue;
    updates.push({
      id: review.id,
      data: {
        ...replyChanges(review, match.response, checkedAt),
        storeReviewId: match.id,
      },
    });
  }
  return updates;
}

const onlyChecks = (data: Prisma.ReviewUpdateManyMutationInput): boolean =>
  Object.keys(data).every((key) => key === 'replyCheckedAt');

/** True when the update brings in a reply or a new reply state. */
export const changesReply = (
  data: Prisma.ReviewUpdateManyMutationInput,
): boolean => data.repliedAt !== undefined || data.replyText !== undefined;

/**
 * Turns reply updates into guarded writes. A changed reply gets its own
 * write; reviews that only record the check share one write per reply state
 * as read, so a post or withdraw that ran meanwhile still wins. The updates
 * come from one `ascReplyUpdates` call, so every check carries the same
 * `replyCheckedAt` and a group may take its data from its first review.
 */
export function replyWrites(
  appId: string,
  updates: ReviewReplyUpdate[],
  readReply: ReadonlyMap<string, Date | null>,
): ReplyWrite[] {
  const writes: ReplyWrite[] = [];
  const checks = new Map<
    number | null,
    { repliedAt: Date | null; data: ReviewReplyUpdate['data']; ids: string[] }
  >();
  for (const { id, data } of updates) {
    const repliedAt = readReply.get(id) ?? null;
    if (!onlyChecks(data)) {
      writes.push({
        where: {
          id,
          appId,
          repliedAt,
          // a link the locator wrote during the read stays
          ...(linksReview(data) ? { storeReviewId: null } : {}),
        },
        data,
      });
      continue;
    }
    const state = repliedAt?.getTime() ?? null;
    const group = checks.get(state) ?? { repliedAt, data, ids: [] };
    group.ids.push(id);
    checks.set(state, group);
  }
  for (const { repliedAt, data, ids } of checks.values()) {
    for (let start = 0; start < ids.length; start += ASC_REPLY_CHECK_BATCH) {
      writes.push({
        where: {
          id: { in: ids.slice(start, start + ASC_REPLY_CHECK_BATCH) },
          appId,
          repliedAt,
        },
        data,
      });
    }
  }
  return writes;
}
