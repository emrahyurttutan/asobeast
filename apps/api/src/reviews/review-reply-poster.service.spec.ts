import {
  BadRequestException,
  ConflictException,
  Logger,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Store } from '@asobeast/shared';
import type { WorkspaceContext } from '../common/tenancy/workspace-context';
import type { PrismaService } from '../prisma/prisma.service';
import {
  AscError,
  AscForbiddenError,
  AscRejectedKeyError,
} from '../store-connect/asc-errors';
import type { AscReviewsApi } from '../store-connect/asc-reviews-api';
import { PlayForbiddenError } from '../store-connect/play/play-publisher-api';
import type { PlayPublisherApi } from '../store-connect/play/play-publisher-api';
import type { StoreConnectionService } from '../store-connect/store-connection.service';
import type { AscReviewLocator } from './asc-review-locator.service';
import {
  REPLY_ROLE_NEEDED,
  STORE_ALREADY_REPLIED,
} from './review-reply-post-errors';
import {
  NO_KEPT_REPLY,
  NOTHING_POSTED,
  OWN_APPS_ONLY,
  PLAY_NO_WITHDRAW,
  ReviewReplyPoster,
} from './review-reply-poster.service';
import type { ReviewsService } from './reviews.service';

const EDITED = new Date('2026-10-20T08:00:00.000Z');

interface Options {
  store?: Store;
  text?: string | null;
  postedAt?: Date | null;
  postedText?: string | null;
  repliedAt?: Date | null;
  replyText?: string | null;
  storeResponseId?: string | null;
  storeReviewId?: string | null;
  reviewStoreReviewId?: string | null;
  competitor?: boolean;
  connection?: 'active' | 'rejected' | null;
}

function harness(options: Options = {}) {
  const store = options.store ?? 'APP_STORE';
  const writes: { reply?: unknown; created?: unknown; review?: unknown } = {};
  const tx = {
    reviewReply: {
      upsert: jest.fn((args: { create: unknown; update: unknown }) => {
        writes.reply = args.update;
        writes.created = args.create;
        return Promise.resolve({});
      }),
      updateMany: jest.fn((args: { data: unknown }) => {
        writes.reply = args.data;
        return Promise.resolve({ count: 1 });
      }),
    },
    review: {
      updateMany: jest.fn((args: { data: unknown }) => {
        writes.review = args.data;
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const prisma = {
    app: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'app-1',
        store,
        storeAppId: store === 'APP_STORE' ? '1234' : 'com.focus',
        country: 'us',
        isCompetitor: options.competitor ?? false,
      }),
    },
    review: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue({
        id: 'rev-1',
        reviewId: 'store-review-1',
        userName: 'Jordan',
        score: 2,
        title: 'Crashes',
        text: 'It crashes',
        reviewedAt: EDITED,
        storeReviewId: options.reviewStoreReviewId ?? null,
        repliedAt: options.repliedAt ?? null,
        replyText: options.replyText ?? null,
        reply:
          options.text === null
            ? null
            : {
                text: options.text ?? '  Thanks, fixed in 3.5  ',
                storeReviewId: options.storeReviewId ?? null,
                storeResponseId: options.storeResponseId ?? null,
                postedAt: options.postedAt ?? null,
                postedText: options.postedText ?? null,
              },
      }),
    },
    withTransaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const asc = {
    customerReview: jest
      .fn()
      .mockResolvedValue({ id: 'asc-review-9', response: null }),
    respond: jest.fn().mockResolvedValue({
      id: 'response-1',
      state: 'PENDING_PUBLISH',
      lastModifiedDate: '',
    }),
    deleteResponse: jest.fn().mockResolvedValue(undefined),
  };
  const play = {
    review: jest.fn().mockResolvedValue({ reply: null }),
    reply: jest.fn().mockResolvedValue({ replyText: 'x', lastEdited: EDITED }),
  };
  const opened = <A>(api: A) =>
    options.connection === null
      ? null
      : { status: options.connection ?? 'active', api };
  const connections = {
    openAppStoreReviews: jest.fn(() =>
      Promise.resolve(opened(asc as unknown as AscReviewsApi)),
    ),
    openPlayPublisher: jest.fn(() =>
      Promise.resolve(opened(play as unknown as PlayPublisherApi)),
    ),
    markReplyAccess: jest.fn().mockResolvedValue(undefined),
    markRejected: jest.fn().mockResolvedValue(undefined),
  };
  const locator = { locate: jest.fn().mockResolvedValue('asc-review-9') };
  const reviews = { item: jest.fn().mockResolvedValue({ id: 'rev-1' }) };
  const poster = new ReviewReplyPoster(
    prisma as unknown as PrismaService,
    { require: () => 'ws_1' } as unknown as WorkspaceContext,
    connections as unknown as StoreConnectionService,
    locator as unknown as AscReviewLocator,
    reviews as unknown as ReviewsService,
  );
  return { poster, prisma, asc, play, connections, locator, writes, tx };
}

const USER = { userId: 'user-1', tokenId: null };

describe('ReviewReplyPoster', () => {
  it('refuses a review without kept text before opening a connection', async () => {
    const { poster, connections } = harness({ text: null });

    const refusal = poster.post('app-1', 'rev-1', USER);
    await expect(refusal).rejects.toBeInstanceOf(BadRequestException);
    await expect(refusal).rejects.toThrow(NO_KEPT_REPLY);
    expect(connections.openAppStoreReviews).not.toHaveBeenCalled();
  });

  it('holds the text to the store limit before any request', async () => {
    const { poster, connections } = harness({
      store: 'GOOGLE_PLAY',
      text: 'a'.repeat(351),
    });

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toThrow(
      'at most 350 characters',
    );
    expect(connections.openPlayPublisher).not.toHaveBeenCalled();
  });

  it('refuses the review of a competitor', async () => {
    const { poster, connections } = harness({ competitor: true });

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toThrow(
      OWN_APPS_ONLY,
    );
    expect(connections.openAppStoreReviews).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown app or review', async () => {
    const { poster, prisma } = harness();
    prisma.review.findFirst.mockResolvedValueOnce(null);
    await expect(poster.post('app-1', 'gone', USER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    prisma.app.findFirst.mockResolvedValueOnce(null);
    await expect(poster.post('gone', 'rev-1', USER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each([
    ['without a connection', null, 'Connect App Store Connect in Integrations'],
    [
      'for a rejected connection',
      'rejected' as const,
      'refused the connected key',
    ],
  ])('answers 409 %s', async (_, connection, message) => {
    const { poster, asc } = harness({ connection });

    const refusal = poster.post('app-1', 'rev-1', USER);
    await expect(refusal).rejects.toBeInstanceOf(ConflictException);
    await expect(refusal).rejects.toThrow(message);
    expect(asc.respond).not.toHaveBeenCalled();
  });

  it('locates an app store review, responds with the kept text and records the post', async () => {
    const { poster, asc, locator, writes, connections } = harness();

    await expect(poster.post('app-1', 'rev-1', USER)).resolves.toEqual({
      review: { id: 'rev-1' },
    });

    expect(locator.locate).toHaveBeenCalledWith(
      asc,
      expect.objectContaining({ storeAppId: '1234', country: 'us' }),
      expect.objectContaining({ id: 'rev-1' }),
    );
    expect(asc.respond).toHaveBeenCalledWith(
      'asc-review-9',
      'Thanks, fixed in 3.5',
    );
    expect(writes.reply).toMatchObject({
      postedText: 'Thanks, fixed in 3.5',
      postState: 'pending',
      storeReviewId: 'asc-review-9',
      storeResponseId: 'response-1',
      postedByUserId: 'user-1',
    });
    const { postedAt, repliedAt } = writes.reply as Record<string, Date>;
    expect(postedAt).toBeInstanceOf(Date);
    expect(repliedAt).toBe(postedAt);
    expect(writes.review).toEqual({
      repliedAt: postedAt,
      replyText: 'Thanks, fixed in 3.5',
    });
    expect(connections.markReplyAccess).toHaveBeenCalledWith(
      'APP_STORE',
      'allowed',
    );
  });

  it('reads the located review live before it responds', async () => {
    const { poster, asc } = harness();

    await poster.post('app-1', 'rev-1', USER);

    expect(asc.customerReview).toHaveBeenCalledWith('asc-review-9');
    expect(asc.customerReview.mock.invocationCallOrder[0]).toBeLessThan(
      asc.respond.mock.invocationCallOrder[0],
    );
  });

  it('refuses with 409 and keeps the reply the store shows when it is not ours', async () => {
    const { poster, asc, prisma, tx, connections } = harness({
      storeResponseId: 'ours',
    });
    asc.customerReview.mockResolvedValue({
      id: 'asc-review-9',
      response: {
        id: 'theirs',
        body: 'Written in the console',
        lastModifiedDate: '2026-10-02T10:00:00.000Z',
        state: 'PUBLISHED',
      },
    });

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(asc.respond).not.toHaveBeenCalled();
    expect(prisma.review.updateMany).toHaveBeenCalledWith({
      where: { id: 'rev-1', appId: 'app-1' },
      data: {
        repliedAt: new Date('2026-10-02T10:00:00.000Z'),
        replyText: 'Written in the console',
      },
    });
    expect(tx.reviewReply.upsert).not.toHaveBeenCalled();
    expect(connections.markReplyAccess).not.toHaveBeenCalled();
    expect(connections.markRejected).not.toHaveBeenCalled();
  });

  it('keeps reply text out of the log when keeping the foreign reply fails', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    try {
      const { poster, asc, prisma } = harness({ storeResponseId: 'ours' });
      asc.customerReview.mockResolvedValue({
        id: 'asc-review-9',
        response: {
          id: 'theirs',
          body: 'Secret store reply',
          lastModifiedDate: '2026-10-02T10:00:00.000Z',
          state: 'PUBLISHED',
        },
      });
      prisma.review.updateMany.mockRejectedValue(
        new Error('Invalid invocation: replyText: "Secret store reply"'),
      );

      await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
        ConflictException,
      );

      expect(warn).toHaveBeenCalled();
      expect(JSON.stringify(warn.mock.calls)).not.toContain('Secret store');
      expect(asc.respond).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('posts over the reply it posted itself', async () => {
    const { poster, asc } = harness({ storeResponseId: 'ours' });
    asc.customerReview.mockResolvedValue({
      id: 'asc-review-9',
      response: {
        id: 'ours',
        body: 'Old',
        lastModifiedDate: '2026-10-02T10:00:00.000Z',
        state: 'PUBLISHED',
      },
    });

    await poster.post('app-1', 'rev-1', USER);

    expect(asc.respond).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the live read fails', async () => {
    const { poster, asc } = harness();
    asc.customerReview.mockRejectedValue(
      new AscError('down', 500, 'UNEXPECTED_ERROR'),
    );

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeDefined();

    expect(asc.respond).not.toHaveBeenCalled();
  });

  it('locates again when the live read finds the remembered id gone', async () => {
    const { poster, asc, locator } = harness({ storeReviewId: 'asc-stale' });
    locator.locate
      .mockResolvedValueOnce('asc-stale')
      .mockResolvedValueOnce('asc-fresh');
    asc.customerReview
      .mockRejectedValueOnce(new AscError('gone', 404, 'NOT_FOUND'))
      .mockResolvedValueOnce({ id: 'asc-fresh', response: null });

    await poster.post('app-1', 'rev-1', USER);

    expect(asc.respond).toHaveBeenCalledWith(
      'asc-fresh',
      'Thanks, fixed in 3.5',
    );
  });

  it('records the token a reply was posted with', async () => {
    const { poster, writes } = harness();

    await poster.post('app-1', 'rev-1', { userId: 'user-1', tokenId: 'tok-1' });

    expect(writes.reply).toMatchObject({
      postedByUserId: 'user-1',
      postedByTokenId: 'tok-1',
    });
    expect(writes.created).toMatchObject({ postedByTokenId: 'tok-1' });
  });

  it('keeps the post on a reply discarded while it was being posted', async () => {
    const { poster, writes } = harness();

    await poster.post('app-1', 'rev-1', USER);

    expect(writes.created).toMatchObject({
      reviewId: 'rev-1',
      appId: 'app-1',
      workspaceId: 'ws_1',
      text: 'Thanks, fixed in 3.5',
      postedText: 'Thanks, fixed in 3.5',
      storeResponseId: 'response-1',
    });
  });

  it('locates the review again when the remembered app store id is gone', async () => {
    const { poster, asc, locator, writes } = harness({
      storeReviewId: 'asc-stale',
    });
    locator.locate
      .mockResolvedValueOnce('asc-stale')
      .mockResolvedValueOnce('asc-fresh');
    asc.respond.mockRejectedValueOnce(new AscError('gone', 404, 'NOT_FOUND'));

    await poster.post('app-1', 'rev-1', USER);

    const [, , relocated] = locator.locate.mock.lastCall as [
      unknown,
      unknown,
      { reply: { storeReviewId: string | null } },
    ];
    expect(relocated.reply.storeReviewId).toBeNull();
    expect(asc.respond).toHaveBeenLastCalledWith(
      'asc-fresh',
      'Thanks, fixed in 3.5',
    );
    expect(writes.reply).toMatchObject({ storeReviewId: 'asc-fresh' });
  });

  it('replaces a stale review id after Apple answers 404', async () => {
    const { poster, asc, locator, writes } = harness({
      reviewStoreReviewId: 'asc-stale',
      storeReviewId: 'asc-stale',
    });
    locator.locate
      .mockResolvedValueOnce('asc-stale')
      .mockResolvedValueOnce('asc-fresh');
    asc.respond.mockRejectedValueOnce(new AscError('gone', 404, 'NOT_FOUND'));

    await poster.post('app-1', 'rev-1', USER);

    expect(locator.locate).toHaveBeenCalledTimes(2);
    const [, , relocated] = locator.locate.mock.lastCall as [
      unknown,
      unknown,
      { storeReviewId: string | null; reply: { storeReviewId: string | null } },
    ];
    expect(relocated.storeReviewId).toBeNull();
    expect(relocated.reply.storeReviewId).toBeNull();
    expect(asc.respond).toHaveBeenLastCalledWith(
      'asc-fresh',
      'Thanks, fixed in 3.5',
    );
    expect(writes.reply).toMatchObject({ storeReviewId: 'asc-fresh' });
  });

  it('locates again when only the review remembers an id that is gone', async () => {
    const { poster, asc, locator } = harness({
      reviewStoreReviewId: 'asc-stale',
    });
    locator.locate
      .mockResolvedValueOnce('asc-stale')
      .mockResolvedValueOnce('asc-fresh');
    asc.respond.mockRejectedValueOnce(new AscError('gone', 404, 'NOT_FOUND'));

    await poster.post('app-1', 'rev-1', USER);

    expect(locator.locate).toHaveBeenCalledTimes(2);
  });

  it('does not locate again after a 404 on a review it just located', async () => {
    const { poster, asc, locator } = harness();
    asc.respond.mockRejectedValueOnce(new AscError('gone', 404, 'NOT_FOUND'));

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(locator.locate).toHaveBeenCalledTimes(1);
  });

  it('answers the post even when recording the reply access fails', async () => {
    const { poster, connections } = harness();
    connections.markReplyAccess.mockRejectedValueOnce(new Error('db down'));

    await expect(poster.post('app-1', 'rev-1', USER)).resolves.toEqual({
      review: { id: 'rev-1' },
    });
  });

  it('records a response apple already published as published', async () => {
    const { poster, asc, writes } = harness();
    asc.respond.mockResolvedValueOnce({
      id: 'response-1',
      state: 'PUBLISHED',
      lastModifiedDate: '',
    });

    await poster.post('app-1', 'rev-1', USER);

    expect(writes.reply).toMatchObject({ postState: 'published' });
  });

  it('replies to a google play review by its store id and records the post as published', async () => {
    const { poster, play, writes, locator } = harness({ store: 'GOOGLE_PLAY' });

    await poster.post('app-1', 'rev-1', USER);

    expect(play.reply).toHaveBeenCalledWith(
      'com.focus',
      'store-review-1',
      'Thanks, fixed in 3.5',
    );
    expect(locator.locate).not.toHaveBeenCalled();
    expect(writes.reply).toMatchObject({
      postedAt: EDITED,
      repliedAt: EDITED,
      postState: 'published',
      storeResponseId: null,
    });
    expect(writes.review).toEqual({
      repliedAt: EDITED,
      replyText: 'Thanks, fixed in 3.5',
    });
  });

  describe('on google play', () => {
    const THEIRS = {
      text: 'Written in Play Console',
      lastModified: new Date('2026-10-02T10:00:00.000Z'),
    };

    it('reads the review live before it replies', async () => {
      const { poster, play } = harness({ store: 'GOOGLE_PLAY' });

      await poster.post('app-1', 'rev-1', USER);

      expect(play.review).toHaveBeenCalledWith('com.focus', 'store-review-1');
      expect(play.review.mock.invocationCallOrder[0]).toBeLessThan(
        play.reply.mock.invocationCallOrder[0],
      );
    });

    it('refuses with 409 and keeps the reply the store shows when it is not ours', async () => {
      const { poster, play, prisma, tx, connections } = harness({
        store: 'GOOGLE_PLAY',
        postedText: 'Our words',
      });
      play.review.mockResolvedValue({ reply: THEIRS });

      const refusal = poster.post('app-1', 'rev-1', USER);

      await expect(refusal).rejects.toBeInstanceOf(ConflictException);
      await expect(refusal).rejects.toThrow(STORE_ALREADY_REPLIED.GOOGLE_PLAY);
      expect(play.reply).not.toHaveBeenCalled();
      expect(prisma.review.updateMany).toHaveBeenCalledWith({
        where: { id: 'rev-1', appId: 'app-1' },
        data: { repliedAt: THEIRS.lastModified, replyText: THEIRS.text },
      });
      expect(tx.reviewReply.upsert).not.toHaveBeenCalled();
      expect(connections.markReplyAccess).not.toHaveBeenCalled();
      expect(connections.markRejected).not.toHaveBeenCalled();
    });

    it('posts over the reply it posted itself', async () => {
      const { poster, play } = harness({
        store: 'GOOGLE_PLAY',
        postedText: 'Thanks, fixed in 3.4',
      });
      play.review.mockResolvedValue({
        reply: { ...THEIRS, text: ' Thanks, fixed in 3.4 ' },
      });

      await poster.post('app-1', 'rev-1', USER);

      expect(play.reply).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the live read fails', async () => {
      const { poster, play, tx } = harness({ store: 'GOOGLE_PLAY' });
      play.review.mockRejectedValue(new PlayForbiddenError('no', 403));

      await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      expect(play.reply).not.toHaveBeenCalled();
      expect(tx.reviewReply.upsert).not.toHaveBeenCalled();
    });

    it('falls back to the synced reply when the review is no longer in the store read', async () => {
      const { poster, play, prisma } = harness({
        store: 'GOOGLE_PLAY',
        postedText: 'Our words',
        repliedAt: THEIRS.lastModified,
        replyText: THEIRS.text,
      });
      play.review.mockResolvedValue(null);

      await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
        ConflictException,
      );

      expect(play.reply).not.toHaveBeenCalled();
      expect(prisma.review.updateMany).not.toHaveBeenCalled();
    });

    it('posts when the review is gone from the store read and was never replied to', async () => {
      const { poster, play } = harness({ store: 'GOOGLE_PLAY' });
      play.review.mockResolvedValue(null);

      await poster.post('app-1', 'rev-1', USER);

      expect(play.reply).toHaveBeenCalledTimes(1);
    });

    it('posts when the synced reply is the one it posted', async () => {
      const { poster, play } = harness({
        store: 'GOOGLE_PLAY',
        postedText: 'Our words',
        repliedAt: THEIRS.lastModified,
        replyText: 'Our words',
      });
      play.review.mockResolvedValue(null);

      await poster.post('app-1', 'rev-1', USER);

      expect(play.reply).toHaveBeenCalledTimes(1);
    });

    it('keeps reply text out of the log when keeping the foreign reply fails', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      try {
        const { poster, play, prisma } = harness({ store: 'GOOGLE_PLAY' });
        play.review.mockResolvedValue({ reply: THEIRS });
        prisma.review.updateMany.mockRejectedValue(
          new Error('Invalid invocation: replyText: "Written in Play"'),
        );

        await expect(
          poster.post('app-1', 'rev-1', USER),
        ).rejects.toBeInstanceOf(ConflictException);

        expect(warn).toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls)).not.toContain('Written in');
        expect(play.reply).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });
  });

  it.each([
    ['APP_STORE' as const, new AscForbiddenError('no', 403, 'FORBIDDEN_ERROR')],
    ['GOOGLE_PLAY' as const, new PlayForbiddenError('no', 403)],
  ])(
    'turns a missing %s role into 403 and remembers it',
    async (store, error) => {
      const { poster, asc, play, connections, tx } = harness({ store });
      asc.respond.mockRejectedValueOnce(error);
      play.reply.mockRejectedValueOnce(error);

      const refusal = poster.post('app-1', 'rev-1', USER);
      await expect(refusal).rejects.toBeInstanceOf(ForbiddenException);
      await expect(refusal).rejects.toThrow(REPLY_ROLE_NEEDED[store]);
      expect(connections.markReplyAccess).toHaveBeenCalledWith(
        store,
        'forbidden',
      );
      expect(connections.markRejected).not.toHaveBeenCalled();
      expect(tx.reviewReply.upsert).not.toHaveBeenCalled();
    },
  );

  it('turns a rejected key into 422 and marks the connection rejected', async () => {
    const { poster, asc, connections, tx } = harness();
    asc.respond.mockRejectedValueOnce(
      new AscRejectedKeyError('revoked', 401, 'NOT_AUTHORIZED'),
    );

    await expect(poster.post('app-1', 'rev-1', USER)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(connections.markRejected).toHaveBeenCalledWith(
      'APP_STORE',
      expect.stringContaining('refused this key'),
    );
    expect(connections.markReplyAccess).not.toHaveBeenCalled();
    expect(tx.reviewReply.upsert).not.toHaveBeenCalled();
  });

  it('clears the token when a reply is withdrawn', async () => {
    const { poster, writes } = harness({
      postedAt: EDITED,
      storeResponseId: 'response-1',
    });

    await poster.withdraw('app-1', 'rev-1');

    expect(writes.reply).toMatchObject({ postedByTokenId: null });
  });

  it('withdraws an app store response and clears both halves', async () => {
    const { poster, asc, writes } = harness({
      postedAt: EDITED,
      storeResponseId: 'response-1',
    });

    await poster.withdraw('app-1', 'rev-1');

    expect(asc.deleteResponse).toHaveBeenCalledWith('response-1');
    expect(writes.reply).toEqual({
      postedAt: null,
      postedText: null,
      postState: null,
      storeResponseId: null,
      postedByUserId: null,
      postedByTokenId: null,
      repliedAt: null,
    });
    expect(writes.review).toEqual({ repliedAt: null, replyText: null });
  });

  it('refuses to withdraw a google play reply with 409', async () => {
    const { poster, connections } = harness({
      store: 'GOOGLE_PLAY',
      postedAt: EDITED,
    });

    await expect(poster.withdraw('app-1', 'rev-1')).rejects.toThrow(
      PLAY_NO_WITHDRAW,
    );
    expect(connections.openPlayPublisher).not.toHaveBeenCalled();
  });

  it('answers 404 when nothing was posted', async () => {
    const { poster, asc } = harness();

    const refusal = poster.withdraw('app-1', 'rev-1');
    await expect(refusal).rejects.toBeInstanceOf(NotFoundException);
    await expect(refusal).rejects.toThrow(NOTHING_POSTED);
    expect(asc.deleteResponse).not.toHaveBeenCalled();
  });
});
