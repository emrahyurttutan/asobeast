import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import {
  AscError,
  AscForbiddenError,
  AscRateLimitedError,
  AscRejectedKeyError,
} from './asc-errors';
import type { AscReviewsApi, AscReviewWithResponse } from './asc-reviews-api';
import type { StoreConnectionService } from './store-connection.service';
import { AscReviewReplySync } from './asc-review-reply-sync.service';

const APP = { id: 'app-1', storeAppId: '123', country: 'us' };
const REVIEW_TEXT = 'Every time I open it the app closes.';
const STORE_REPLY = 'Thanks, version 3.5 fixes it.';

const storedReview = {
  id: 'review-1',
  userName: 'sleepless',
  score: 1,
  title: 'Crashes on launch',
  text: REVIEW_TEXT,
  reviewedAt: new Date('2026-10-10T00:00:00Z'),
  repliedAt: null,
  replyText: null,
  storeReviewId: null,
};

const answered: AscReviewWithResponse = {
  id: 'asc-1',
  rating: 1,
  title: 'Crashes on launch',
  body: REVIEW_TEXT,
  reviewerNickname: 'sleepless',
  createdDate: '2026-10-09T17:00:00-07:00',
  territory: 'USA',
  response: {
    body: STORE_REPLY,
    lastModifiedDate: '2026-10-11T10:00:00-07:00',
    state: 'PUBLISHED',
  },
};

function build(options: {
  opened?: 'none' | 'rejected' | 'active';
  answer?: () => Promise<AscReviewWithResponse[]>;
  pending?: { all: number; dated: number; oldest: Date | null };
  anyReview?: boolean;
  apps?: Array<{ id: string; storeAppId: string; country: string }>;
}) {
  const customerReviewsWithResponses = jest
    .fn<
      Promise<AscReviewWithResponse[]>,
      Parameters<AscReviewsApi['customerReviewsWithResponses']>
    >()
    .mockImplementation(options.answer ?? (() => Promise.resolve([answered])));
  const opened = options.opened ?? 'active';
  const openAppStoreReviews = jest.fn().mockResolvedValue(
    opened === 'none'
      ? null
      : {
          id: 'connection-1',
          status: opened,
          api: { customerReviewsWithResponses },
        },
  );
  const pending = options.pending ?? {
    all: 1,
    dated: 1,
    oldest: storedReview.reviewedAt,
  };
  const aggregate = jest.fn().mockResolvedValue({
    _count: { _all: pending.all, reviewedAt: pending.dated },
    _min: { reviewedAt: pending.oldest },
  });
  const findFirst = jest
    .fn()
    .mockResolvedValue(options.anyReview === false ? null : { id: 'review-1' });
  const findMany = jest.fn().mockResolvedValue([storedReview]);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const appFindMany = jest.fn().mockResolvedValue(options.apps ?? [APP]);
  const prisma = {
    app: { findMany: appFindMany },
    review: { aggregate, findFirst, findMany, updateMany },
  };
  const sync = new AscReviewReplySync(
    prisma as unknown as PrismaService,
    { openAppStoreReviews } as unknown as StoreConnectionService,
  );
  return {
    sync,
    appFindMany,
    openAppStoreReviews,
    customerReviewsWithResponses,
    aggregate,
    findFirst,
    findMany,
    updateMany,
  };
}

describe('AscReviewReplySync.run', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does nothing without an App Store connection', async () => {
    const { sync, findMany, customerReviewsWithResponses } = build({
      opened: 'none',
    });

    await sync.run();

    expect(findMany).not.toHaveBeenCalled();
    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
  });

  it('does not ask App Store Connect for an app without reviews', async () => {
    const { sync, customerReviewsWithResponses } = build({
      pending: { all: 0, dated: 0, oldest: null },
      anyReview: false,
    });

    await sync.run();

    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
  });

  it('reads one page when every stored review is replied', async () => {
    const { sync, customerReviewsWithResponses } = build({
      pending: { all: 0, dated: 0, oldest: null },
    });

    await sync.run();

    expect(customerReviewsWithResponses).toHaveBeenCalledWith('123', {
      territory: 'USA',
      until: null,
      maxPages: 1,
    });
  });

  it('loads no review text when App Store Connect returns no reviews', async () => {
    const { sync, findMany, updateMany } = build({
      answer: () => Promise.resolve([]),
    });

    await sync.run();

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('records the check of unanswered reviews in one write', async () => {
    const { sync, findMany, updateMany } = build({
      answer: () =>
        Promise.resolve([
          { ...answered, response: null },
          {
            ...answered,
            id: 'asc-2',
            body: 'Second',
            createdDate: '2026-10-12T00:00:00Z',
            response: null,
          },
        ]),
    });
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { ...storedReview, storeReviewId: 'asc-1' },
      {
        ...storedReview,
        id: 'review-2',
        storeReviewId: 'asc-2',
        text: 'Second',
        reviewedAt: new Date('2026-10-12T00:00:00Z'),
      },
    ]);

    await sync.run();

    expect(updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = updateMany.mock.calls[0] as [
      { where: unknown; data: Record<string, unknown> },
    ];
    expect(where).toEqual({
      id: { in: ['review-1', 'review-2'] },
      appId: 'app-1',
      repliedAt: null,
    });
    expect(Object.keys(data)).toEqual(['replyCheckedAt']);
  });

  it('does nothing while the connection is rejected', async () => {
    const { sync, customerReviewsWithResponses, updateMany } = build({
      opened: 'rejected',
    });

    await sync.run();

    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('writes the reply state of matched reviews', async () => {
    const { sync, customerReviewsWithResponses, updateMany } = build({});

    await sync.run();

    expect(customerReviewsWithResponses).toHaveBeenCalledWith('123', {
      territory: 'USA',
      until: '2026-10-07T00:00:00.000Z',
      maxPages: 5,
    });
    expect(updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = updateMany.mock.calls[0] as [
      { where: unknown; data: Record<string, unknown> },
    ];
    expect(where).toEqual({
      id: 'review-1',
      appId: 'app-1',
      repliedAt: null,
      storeReviewId: null,
    });
    expect(data.replyCheckedAt).toBeInstanceOf(Date);
    expect(data.repliedAt).toEqual(new Date('2026-10-11T17:00:00Z'));
    expect(data.replyText).toBe(STORE_REPLY);
  });

  it('throws a rate limit so the report sync can record it', async () => {
    const { sync, updateMany } = build({
      answer: () =>
        Promise.reject(new AscRateLimitedError('slow down', 429, null)),
    });

    await expect(sync.run()).rejects.toBeInstanceOf(AscRateLimitedError);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('throws a rejected key so the report sync can reject the connection', async () => {
    const { sync } = build({
      answer: () =>
        Promise.reject(
          new AscRejectedKeyError('revoked', 401, 'NOT_AUTHORIZED'),
        ),
    });

    await expect(sync.run()).rejects.toBeInstanceOf(AscRejectedKeyError);
  });

  it('keeps reading the next app after one app fails', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, customerReviewsWithResponses, updateMany } = build({
      apps: [APP, { ...APP, id: 'app-2', storeAppId: '456' }],
    });
    customerReviewsWithResponses
      .mockRejectedValueOnce(new AscError('forbidden', 403, null))
      .mockResolvedValueOnce([answered]);

    const summary = await sync.run();

    expect(customerReviewsWithResponses).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({
      replyApps: 1,
      repliesChanged: 1,
      repliesLinked: 1,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('app-1');
    expect(message).toContain('403');
    expect(message).not.toContain(REVIEW_TEXT);
  });

  it('reads only the home storefront of each app', async () => {
    const { sync, customerReviewsWithResponses } = build({
      apps: [APP, { ...APP, id: 'app-2', storeAppId: '456', country: 'tr' }],
    });

    await sync.run();

    const territories = customerReviewsWithResponses.mock.calls.map(
      ([, options]) => options.territory,
    );
    expect(territories).toEqual(['USA', 'TUR']);
  });

  it('asks only for non-competitor App Store apps, oldest first', async () => {
    const { sync, appFindMany } = build({});

    await sync.run();

    expect(appFindMany).toHaveBeenCalledWith({
      where: { store: 'APP_STORE', isCompetitor: false },
      orderBy: { createdAt: 'asc' },
      select: { id: true, storeAppId: true, country: true },
    });
  });

  it('skips a link another review already holds', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, findMany, updateMany } = build({
      answer: () =>
        Promise.resolve([
          answered,
          {
            ...answered,
            id: 'asc-2',
            body: 'Second',
            createdDate: '2026-10-12T00:00:00Z',
          },
        ]),
    });
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      storedReview,
      {
        ...storedReview,
        id: 'review-2',
        text: 'Second',
        reviewedAt: new Date('2026-10-12T00:00:00Z'),
      },
    ]);
    updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const summary = await sync.run();

    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(summary).toEqual({
      replyApps: 1,
      repliesChanged: 1,
      repliesLinked: 1,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('app-1');
    expect(message).not.toContain(REVIEW_TEXT);
    expect(message).not.toContain('Second');
  });

  it('does not treat other write errors as a skipped link', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, updateMany } = build({});
    updateMany.mockRejectedValueOnce(new Error('connection lost'));

    const summary = await sync.run();

    expect(summary).toEqual({
      replyApps: 0,
      repliesChanged: 0,
      repliesLinked: 0,
    });
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('were not read: Error');
  });

  it('does not count a reply write that matched no review', async () => {
    const { sync, updateMany } = build({});
    updateMany.mockResolvedValueOnce({ count: 0 });

    const summary = await sync.run();

    expect(updateMany).toHaveBeenCalledTimes(1);
    expect(summary).toEqual({
      replyApps: 1,
      repliesChanged: 0,
      repliesLinked: 0,
    });
  });

  it('does not skip a unique violation raised by a check-only write', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, findMany, updateMany } = build({
      answer: () => Promise.resolve([{ ...answered, response: null }]),
    });
    findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...storedReview, storeReviewId: 'asc-1' }]);
    updateMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const summary = await sync.run();

    expect(summary).toEqual({
      replyApps: 0,
      repliesChanged: 0,
      repliesLinked: 0,
    });
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('were not read: PrismaClientKnownRequestError');
    expect(message).not.toContain('another review already holds');
  });

  it('loads reviews already linked to a candidate outside the date floor', async () => {
    const { sync, findMany } = build({});

    await sync.run();

    const [{ where }] = findMany.mock.calls[1] as [{ where: unknown }];
    expect(where).toEqual({
      appId: 'app-1',
      OR: [
        { reviewedAt: null },
        { reviewedAt: { gte: new Date('2026-10-07T00:00:00Z') } },
        { storeReviewId: { in: ['asc-1'] } },
      ],
    });
  });

  it('counts apps read and replies changed', async () => {
    const { sync } = build({
      apps: [APP, { ...APP, id: 'app-2', storeAppId: '456' }],
    });

    const summary = await sync.run();

    expect(summary).toEqual({
      replyApps: 2,
      repliesChanged: 2,
      repliesLinked: 2,
    });
  });

  it('counts a link without a reply as linked, not as a changed reply', async () => {
    const { sync } = build({
      answer: () => Promise.resolve([{ ...answered, response: null }]),
    });

    const summary = await sync.run();

    expect(summary).toEqual({
      replyApps: 1,
      repliesChanged: 0,
      repliesLinked: 1,
    });
  });

  it('counts a check of unanswered reviews as no change', async () => {
    const { sync, findMany } = build({
      answer: () => Promise.resolve([{ ...answered, response: null }]),
    });
    findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ ...storedReview, storeReviewId: 'asc-1' }]);

    const summary = await sync.run();

    expect(summary).toEqual({
      replyApps: 1,
      repliesChanged: 0,
      repliesLinked: 0,
    });
  });

  it('warns once per app the key cannot read, then only logs it', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const debug = jest
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
    const { sync, appFindMany } = build({
      answer: () => Promise.reject(new AscError('not found', 404, null)),
    });

    await sync.run();
    await sync.run();
    appFindMany.mockResolvedValueOnce([{ ...APP, id: 'app-2' }]);
    await sync.run();

    expect(warn).toHaveBeenCalledTimes(2);
    expect(debug).toHaveBeenCalledTimes(1);
    const [message] = debug.mock.calls[0] as [string];
    expect(message).toContain('app-1');
    expect(message).toContain('404');
  });

  it('keeps warning about failures other than an unreadable app', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync } = build({
      answer: () => Promise.reject(new AscError('unavailable', 503, null)),
    });

    await sync.run();
    await sync.run();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('warns again when an app that was read turns unreadable', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, customerReviewsWithResponses } = build({});
    const notFound = new AscError('not found', 404, null);
    customerReviewsWithResponses
      .mockRejectedValueOnce(notFound)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(notFound);

    await sync.run();
    await sync.run();
    await sync.run();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('reads the reply state before App Store Connect, so a withdraw during the read wins', async () => {
    const postedAt = new Date('2026-10-11T17:00:00Z');
    const { sync, customerReviewsWithResponses, findMany, updateMany } = build(
      {},
    );
    findMany
      .mockResolvedValueOnce([{ id: 'review-1', repliedAt: postedAt }])
      .mockResolvedValueOnce([storedReview]);

    await sync.run();

    const [{ where: snapshot }] = findMany.mock.calls[0] as [
      { where: unknown },
    ];
    expect(snapshot).toEqual({ appId: 'app-1', repliedAt: { not: null } });
    expect(findMany.mock.invocationCallOrder[0]).toBeLessThan(
      customerReviewsWithResponses.mock.invocationCallOrder[0],
    );
    const [{ where }] = updateMany.mock.calls[0] as [{ where: unknown }];
    expect(where).toEqual({
      id: 'review-1',
      appId: 'app-1',
      repliedAt: postedAt,
      storeReviewId: null,
    });
  });

  it('keeps warning when the key may not read customer reviews at all', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync } = build({
      answer: () =>
        Promise.reject(new AscForbiddenError('forbidden', 403, 'FORBIDDEN')),
    });

    await sync.run();
    await sync.run();

    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('does not forget an unreadable app on a run that never reached it', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    const { sync, customerReviewsWithResponses, aggregate, findFirst } = build(
      {},
    );
    const notFound = new AscError('not found', 404, null);
    customerReviewsWithResponses.mockRejectedValue(notFound);

    await sync.run();
    aggregate.mockResolvedValueOnce({
      _count: { _all: 0, reviewedAt: 0 },
      _min: { reviewedAt: null },
    });
    findFirst.mockResolvedValueOnce(null);
    await sync.run();
    await sync.run();

    expect(warn).toHaveBeenCalledTimes(1);
  });
});
