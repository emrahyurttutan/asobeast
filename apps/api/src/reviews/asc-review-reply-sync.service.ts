import { Injectable, Logger } from '@nestjs/common';
import { appStoreTerritoryOf } from '@asobeast/shared';
import { PrismaService } from '../prisma/prisma.service';
import { StoreConnectionService } from '../store-connect/store-connection.service';
import { ascReplyUpdates, replySyncWindow } from './asc-review-replies';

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
 * Reads the replies App Store Connect holds for an App Store app's reviews
 * and records them on the reviews the public feed brought in, which carries
 * no developer response. Best effort: a failure leaves the feed sync intact.
 */
@Injectable()
export class AscReviewReplySync {
  private readonly logger = new Logger(AscReviewReplySync.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: StoreConnectionService,
  ) {}

  async sync(app: ReplySyncApp): Promise<void> {
    try {
      await this.read(app);
    } catch (error) {
      this.logger.warn(
        `App Store replies for app ${app.id} were not read: ${failureOf(error)}`,
      );
    }
  }

  private async read(app: ReplySyncApp): Promise<void> {
    const opened = await this.connections.openAppStoreReviews();
    if (!opened || opened.status === 'rejected') return;
    const stored = await this.prisma.review.findMany({
      where: { appId: app.id },
      select: {
        id: true,
        userName: true,
        score: true,
        title: true,
        text: true,
        reviewedAt: true,
        repliedAt: true,
        replyText: true,
      },
    });
    if (stored.length === 0) return;
    const candidates = await opened.api.customerReviewsWithResponses(
      app.storeAppId,
      {
        territory: appStoreTerritoryOf(app.country),
        ...replySyncWindow(stored),
      },
    );
    const readReply = new Map(stored.map((row) => [row.id, row.repliedAt]));
    for (const { id, data } of ascReplyUpdates(
      stored,
      candidates,
      new Date(),
    )) {
      // A post or withdraw that ran while App Store Connect was being read
      // wins: the write only lands on a row whose reply is still as read.
      await this.prisma.review.updateMany({
        where: { id, appId: app.id, repliedAt: readReply.get(id) ?? null },
        data,
      });
    }
  }
}
