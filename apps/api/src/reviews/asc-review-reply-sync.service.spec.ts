import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import { AscError } from '../store-connect/asc-errors';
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
  const findMany = jest.fn().mockResolvedValue([storedReview]);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const prisma = { review: { findMany, updateMany } };
  const sync = new AscReviewReplySync(
    prisma as unknown as PrismaService,
    { openAppStoreReviews } as unknown as StoreConnectionService,
  );
  return { sync, customerReviewsWithResponses, findMany, updateMany };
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
});
