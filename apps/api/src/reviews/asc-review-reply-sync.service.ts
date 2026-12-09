import { Injectable, Logger } from '@nestjs/common';
import { appStoreTerritoryOf } from '@asobeast/shared';
import { PrismaService } from '../prisma/prisma.service';
import { StoreConnectionService } from '../store-connect/store-connection.service';
import {
  AscError,
  AscForbiddenError,
  AscRejectedKeyError,
} from '../store-connect/asc-errors';
import {
  ascReplyUpdates,
  replyCandidateFloor,
  replySyncWindow,
  replyWrites,
  type PendingReplies,
} from './asc-review-replies';

export interface ReplySyncApp {
  id: string;
  storeAppId: string;
  country: string;
}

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
 * no developer response. Best effort: a failure leaves the feed sync intact.
 */
@Injectable()
export class AscReviewReplySync {
  private readonly logger = new Logger(AscReviewReplySync.name);
  private readonly unreadable = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: StoreConnectionService,
  ) {}

  async sync(app: ReplySyncApp): Promise<void> {
    try {
      await this.read(app);
    } catch (error) {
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
  }

  private async read(app: ReplySyncApp): Promise<void> {
    const opened = await this.connections.openAppStoreReviews();
    if (!opened || opened.status === 'rejected') return;
    const pending = await this.pendingReplies(app.id);
    if (pending === null) return;
    // The reply state each write is guarded on is read before App Store
    // Connect, so a post or withdraw that runs during the read still wins.
    // A review missing here had no reply yet.
    const replied = await this.prisma.review.findMany({
      where: { appId: app.id, repliedAt: { not: null } },
      select: { id: true, repliedAt: true },
    });
    const readReply = new Map(replied.map((row) => [row.id, row.repliedAt]));
    const candidates = await opened.api.customerReviewsWithResponses(
      app.storeAppId,
      {
        territory: appStoreTerritoryOf(app.country),
        ...replySyncWindow(pending),
      },
    );
    this.unreadable.delete(app.id);
    if (candidates.length === 0) return;
    const floor = replyCandidateFloor(candidates);
    const stored = await this.prisma.review.findMany({
      where: {
        appId: app.id,
        ...(floor
          ? { OR: [{ reviewedAt: null }, { reviewedAt: { gte: floor } }] }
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
    for (const write of replyWrites(app.id, updates, readReply)) {
      await this.prisma.review.updateMany(write);
    }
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
