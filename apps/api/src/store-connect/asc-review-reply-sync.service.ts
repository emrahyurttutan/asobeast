import { Injectable, Logger } from '@nestjs/common';
import { Store } from '@prisma/client';
import { appStoreTerritoryOf } from '@asobeast/shared';
import { PrismaService } from '../prisma/prisma.service';
import { isUniqueViolation } from '../prisma/unique-violation';
import { StoreConnectionService } from './store-connection.service';
import {
  AscError,
  AscForbiddenError,
  AscRateLimitedError,
  AscRejectedKeyError,
} from './asc-errors';
import {
  ascReplyUpdates,
  changesReply,
  linksReview,
  replyCandidateFloor,
  replySyncWindow,
  replyWrites,
  type PendingReplies,
} from '../reviews/asc-review-replies';
import type { AscReviewsApi } from './asc-reviews-api';

const STORE = Store.APP_STORE;

export interface ReplySyncApp {
  id: string;
  storeAppId: string;
  country: string;
}

export interface ReplySyncSummary {
  replyApps: number;
  repliesChanged: number;
  repliesLinked: number;
}

/** What one app's read came to: whether Apple answered, and what was written. */
interface AppOutcome {
  answered: boolean;
  changed: number;
  linked: number;
}

const NOT_ASKED: AppOutcome = { answered: false, changed: 0, linked: 0 };

const failureOf = (error: unknown): string => {
  if (!(error instanceof Error)) return 'unknown error';
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? `${error.name} ${status}` : error.name;
};

/**
 * Most likely an app outside the key's reach: a 403 or 404 that is neither a
 * rejected key nor a role that may not read customer reviews at all.
 */
const unreadableApp = (error: unknown): boolean =>
  error instanceof AscError &&
  !(error instanceof AscRejectedKeyError) &&
  !(error instanceof AscForbiddenError) &&
  (error.status === 403 || error.status === 404);

/**
 * Reads the replies App Store Connect holds for an App Store app's reviews
 * and records them on the reviews the public feed brought in, which carries
 * no developer response. Runs once per store connect sync; a failure of one
 * app leaves the others intact, while a rate limit or a rejected key stops
 * the run so the report sync can record it.
 */
@Injectable()
export class AscReviewReplySync {
  private readonly logger = new Logger(AscReviewReplySync.name);
  private readonly unreadable = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: StoreConnectionService,
  ) {}

  async run(): Promise<ReplySyncSummary> {
    const opened = await this.connections.openAppStoreReviews();
    if (!opened || opened.status === 'rejected') {
      return { replyApps: 0, repliesChanged: 0, repliesLinked: 0 };
    }
    const apps = await this.prisma.app.findMany({
      where: { store: STORE, isCompetitor: false },
      orderBy: { createdAt: 'asc' },
      select: { id: true, storeAppId: true, country: true },
    });
    let replyApps = 0;
    let repliesChanged = 0;
    let repliesLinked = 0;
    for (const app of apps) {
      try {
        const outcome = await this.read(opened.api, app);
        if (outcome.answered) replyApps += 1;
        repliesChanged += outcome.changed;
        repliesLinked += outcome.linked;
      } catch (error) {
        if (
          error instanceof AscRateLimitedError ||
          error instanceof AscRejectedKeyError
        ) {
          throw error;
        }
        this.report(app, error);
      }
    }
    return { replyApps, repliesChanged, repliesLinked };
  }

  private report(app: ReplySyncApp, error: unknown): void {
    const message = `App Store replies for app ${app.id} were not read: ${failureOf(error)}`;
    // The daily sync would repeat the same warning for an app outside the
    // key's reach; say it once per process and keep the rest for debugging.
    if (unreadableApp(error) && this.unreadable.has(app.id)) {
      this.logger.debug(message);
      return;
    }
    if (unreadableApp(error)) this.unreadable.add(app.id);
    this.logger.warn(message);
  }

  private async read(
    api: AscReviewsApi,
    app: ReplySyncApp,
  ): Promise<AppOutcome> {
    const pending = await this.pendingReplies(app.id);
    if (pending === null) return NOT_ASKED;
    // The reply state each write is guarded on is read before App Store
    // Connect, so a post or withdraw that runs during the read still wins.
    // A review missing here had no reply yet.
    const replied = await this.prisma.review.findMany({
      where: { appId: app.id, repliedAt: { not: null } },
      select: { id: true, repliedAt: true },
    });
    const readReply = new Map(replied.map((row) => [row.id, row.repliedAt]));
    const candidates = await api.customerReviewsWithResponses(app.storeAppId, {
      territory: appStoreTerritoryOf(app.country),
      ...replySyncWindow(pending),
    });
    this.unreadable.delete(app.id);
    if (candidates.length === 0)
      return { answered: true, changed: 0, linked: 0 };
    const floor = replyCandidateFloor(candidates);
    const stored = await this.prisma.review.findMany({
      where: {
        appId: app.id,
        ...(floor
          ? {
              // A review already linked to a candidate stays in reach however
              // old it is, so the link is not offered to a second review.
              OR: [
                { reviewedAt: null },
                { reviewedAt: { gte: floor } },
                { storeReviewId: { in: candidates.map((c) => c.id) } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        userName: true,
        score: true,
        title: true,
        text: true,
        reviewedAt: true,
        repliedAt: true,
        replyText: true,
        storeReviewId: true,
      },
    });
    const updates = ascReplyUpdates(stored, candidates, new Date());
    let changed = 0;
    let linked = 0;
    for (const write of replyWrites(app.id, updates, readReply)) {
      let written: { count: number };
      try {
        written = await this.prisma.review.updateMany(write);
      } catch (error) {
        // Another review already holds this store review id: skip the link
        // and keep the rest of the writes going.
        if (isUniqueViolation(error) && linksReview(write.data)) {
          this.logger.warn(
            `App Store review link skipped for app ${app.id}: another review already holds it`,
          );
          continue;
        }
        throw error;
      }
      // A write guarded on the reply state read earlier matches nothing when a
      // post or withdraw landed meanwhile; that is not a change of ours.
      if (written.count > 0) {
        if (changesReply(write.data)) changed += 1;
        if (linksReview(write.data)) linked += 1;
      }
    }
    return { answered: true, changed, linked };
  }

  /** Null when the app has no stored reviews to carry a reply. */
  private async pendingReplies(appId: string): Promise<PendingReplies | null> {
    const unreplied = await this.prisma.review.aggregate({
      where: { appId, repliedAt: null },
      _count: { _all: true, reviewedAt: true },
      _min: { reviewedAt: true },
    });
    const count = unreplied._count._all;
    if (count === 0) {
      const any = await this.prisma.review.findFirst({
        where: { appId },
        select: { id: true },
      });
      if (!any) return null;
    }
    return {
      unreplied: count,
      undated: count - unreplied._count.reviewedAt,
      oldest: unreplied._min.reviewedAt,
    };
  }
}
