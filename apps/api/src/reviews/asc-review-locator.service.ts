import { Injectable, Logger } from '@nestjs/common';
import { appStoreTerritoryOf } from '@asobeast/shared';
import { addDays } from '../analytics/analytics.support';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/unique-violation';
import type {
  AscReviewsApi,
  ReviewListQuery,
} from '../store-connect/asc-reviews-api';
import { matchCustomerReview, type StoredReview } from './asc-review-match';

export const ASC_REVIEW_LOOKBACK_DAYS = 3;
export const ASC_REVIEW_LOCATE_MAX_PAGES = 5;
export const REVIEW_NOT_IN_APP_STORE_CONNECT =
  "This review was not found in App Store Connect. Apple's feed and App Store Connect can disagree for a few days.";

export class AscReviewNotFoundError extends Error {
  constructor() {
    super(REVIEW_NOT_IN_APP_STORE_CONNECT);
    this.name = 'AscReviewNotFoundError';
  }
}

export interface LocatableReview extends StoredReview {
  id: string;
  storeReviewId: string | null;
  reply: { storeReviewId: string | null } | null;
}

export interface LocatableApp {
  id: string;
  storeAppId: string;
  country: string;
}

const listQuery = (
  country: string,
  { score, reviewedAt }: StoredReview,
): ReviewListQuery => ({
  territory: appStoreTerritoryOf(country),
  rating: score,
  until:
    reviewedAt === null
      ? null
      : addDays(reviewedAt, -ASC_REVIEW_LOOKBACK_DAYS).toISOString(),
  maxPages: ASC_REVIEW_LOCATE_MAX_PAGES,
});

@Injectable()
export class AscReviewLocator {
  private readonly logger = new Logger(AscReviewLocator.name);

  constructor(private readonly prisma: PrismaService) {}

  async locate(
    api: AscReviewsApi,
    app: LocatableApp,
    review: LocatableReview,
  ): Promise<string> {
    const remembered = review.storeReviewId ?? review.reply?.storeReviewId;
    // An id the review or its reply already remembered is theirs; a unique
    // violation then only means another row also holds a copy of it.
    if (remembered) return this.remember(review, remembered, true);
    const found = await api.customerReviews(
      app.storeAppId,
      listQuery(app.country, review),
    );
    const candidates = await this.unheld(app, review, found);
    const match = matchCustomerReview(review, candidates);
    if (!match) throw new AscReviewNotFoundError();
    await this.remember(review, match.id, false);
    if (review.reply) {
      await this.prisma.reviewReply.updateMany({
        where: { reviewId: review.id },
        data: { storeReviewId: match.id },
      });
    }
    return match.id;
  }

  /** Drops the candidates another review of the app is already linked to. */
  private async unheld<T extends { id: string }>(
    app: LocatableApp,
    review: LocatableReview,
    candidates: T[],
  ): Promise<T[]> {
    if (candidates.length === 0) return candidates;
    const held = await this.prisma.review.findMany({
      where: {
        appId: app.id,
        storeReviewId: { in: candidates.map((candidate) => candidate.id) },
        id: { not: review.id },
      },
      select: { storeReviewId: true },
    });
    if (held.length === 0) return candidates;
    const taken = new Set(held.map((row) => row.storeReviewId));
    this.logger.warn(
      `App Store reply lookup for app ${app.id} skipped candidates another review already holds`,
    );
    return candidates.filter((candidate) => !taken.has(candidate.id));
  }

  private async remember(
    review: LocatableReview,
    storeReviewId: string,
    known: boolean,
  ): Promise<string> {
    if (review.storeReviewId === storeReviewId) return storeReviewId;
    try {
      await this.prisma.review.updateMany({
        where: { id: review.id },
        data: { storeReviewId },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // A freshly found id another review took in the meantime belongs to
      // that review: posting to it would answer the wrong review.
      if (!known) throw new AscReviewNotFoundError();
    }
    return storeReviewId;
  }
}
