import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { AscError, AscForbiddenError } from '../store-connect/asc-errors';
import type {
  AscReviewsApi,
  AscReviewWithResponse,
} from '../store-connect/asc-reviews-api';
import type { StoreConnectionService } from '../store-connect/store-connection.service';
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
  const prisma = { review: { aggregate, findFirst, findMany, updateMany } };
  const sync = new AscReviewReplySync(
    prisma as unknown as PrismaService,
    { openAppStoreReviews } as unknown as StoreConnectionService,
  );
  return {
    sync,
    customerReviewsWithResponses,
    aggregate,
    findFirst,
    findMany,
    updateMany,
  };
}

describe('AscReviewReplySync.sync', () => {
  afterEach(() => jest.restoreAllMocks());

  it('does nothing without an App Store connection', async () => {
    const { sync, findMany, customerReviewsWithResponses } = build({
      opened: 'none',
    });

    await sync.sync(APP);

    expect(findMany).not.toHaveBeenCalled();
    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
  });

  it('does not ask App Store Connect for an app without reviews', async () => {
    const { sync, customerReviewsWithResponses } = build({
      pending: { all: 0, dated: 0, oldest: null },
      anyReview: false,
    });

    await sync.sync(APP);

    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
  });

  it('reads one page when every stored review is replied', async () => {
    const { sync, customerReviewsWithResponses } = build({
      pending: { all: 0, dated: 0, oldest: null },
    });

    await sync.sync(APP);

    expect(customerReviewsWithResponses).toHaveBeenCalledWith('123', {
      territory: 'USA',
      until: null,
      maxPages: 1,
    });
  });

  it('loads stored reviews only from the lookback before the oldest candidate', async () => {
    const { sync, findMany } = build({});

    await sync.sync(APP);

    const [{ where }] = findMany.mock.calls[1] as [{ where: unknown }];
    expect(where).toEqual({
      appId: 'app-1',
      OR: [
        { reviewedAt: null },
        { reviewedAt: { gte: new Date('2026-10-07T00:00:00Z') } },
      ],
    });
  });

  it('loads no review text when App Store Connect returns no reviews', async () => {
    const { sync, findMany, updateMany } = build({
      answer: () => Promise.resolve([]),
    });

    await sync.sync(APP);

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

    await sync.sync(APP);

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

    await sync.sync(APP);

    expect(customerReviewsWithResponses).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('writes the reply state of matched reviews', async () => {
    const { sync, customerReviewsWithResponses, updateMany } = build({});

    await sync.sync(APP);

    expect(customerReviewsWithResponses).toHaveBeenCalledWith('123', {
      territory: 'USA',
      until: '2026-10-07T00:00:00.000Z',
      maxPages: 5,
    });
    expect(updateMany).toHaveBeenCalledTimes(1);
    const [{ where, data }] = updateMany.mock.calls[0] as [
      { where: unknown; data: Record<string, unknown> },
    ];
    expect(where).toEqual({ id: 'review-1', appId: 'app-1', repliedAt: null });
    expect(data.replyCheckedAt).toBeInstanceOf(Date);
    expect(data.repliedAt).toEqual(new Date('2026-10-11T17:00:00Z'));
    expect(data.replyText).toBe(STORE_REPLY);
  });

  it('swallows an App Store Connect failure', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { sync, updateMany } = build({
      answer: () => Promise.reject(new AscError('forbidden', 403, null)),
    });

    await expect(sync.sync(APP)).resolves.toBeUndefined();

    expect(updateMany).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const [message] = warn.mock.calls[0] as [string];
    expect(message).toContain('app-1');
    expect(message).toContain('403');
    expect(message).not.toContain(REVIEW_TEXT);
  });

  it('warns once per app the key cannot read, then only logs it', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const debug = jest
      .spyOn(Logger.prototype, 'debug')
      .mockImplementation(() => undefined);
    const { sync } = build({
      answer: () => Promise.reject(new AscError('not found', 404, null)),
    });

    await sync.sync(APP);
    await sync.sync(APP);
    await sync.sync({ ...APP, id: 'app-2' });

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

    await sync.sync(APP);
    await sync.sync(APP);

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

    await sync.sync(APP);
    await sync.sync(APP);
    await sync.sync(APP);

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

    await sync.sync(APP);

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

    await sync.sync(APP);
    await sync.sync(APP);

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

    await sync.sync(APP);
    aggregate.mockResolvedValueOnce({
      _count: { _all: 0, reviewedAt: 0 },
      _min: { reviewedAt: null },
    });
    findFirst.mockResolvedValueOnce(null);
    await sync.sync(APP);
    await sync.sync(APP);

    expect(warn).toHaveBeenCalledTimes(1);
  });
});
