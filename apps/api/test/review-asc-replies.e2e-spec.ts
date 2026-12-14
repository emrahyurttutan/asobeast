import './helpers/enable-store-connect';
import { Store } from '@prisma/client';
import type { ReviewList, StoreConnectionState } from '@asobeast/shared';
import { DEFAULT_WORKSPACE_ID } from '../src/common/tenancy/default-workspace';
import { ReviewsService } from '../src/reviews/reviews.service';
import { StoreReportSyncService } from '../src/store-connect/store-report-sync.service';
import type { StoreProviderRegistry } from '../src/store-providers/store-provider.registry';
import type { ReviewResult } from '../src/store-providers/types';
import { ownerAgent } from './helpers/session';
import {
  answer,
  CONNECTION_REQUEST,
  pauseStoreReports,
  refusal,
  startStoreConnectApp,
  type StoreConnectHarness,
} from './helpers/store-connect-harness';
import { asWorkspace } from './helpers/tenancy';
import { clearRateLimitCounters, obliterateQueues } from './obliterate-queues';

const STORE_REPLY = 'Thanks for telling us, version 3.5 fixes the crash.';

const FEED: ReviewResult[] = [
  {
    reviewId: 'rss-1',
    userName: 'sleepless',
    score: 1,
    title: 'Crashes on launch',
    text: 'Every time I open it the app closes.',
    version: '3.4',
    updatedAt: new Date('2026-09-05T15:12:00Z'),
  },
  {
    reviewId: 'rss-2',
    userName: 'fan',
    score: 5,
    text: 'Love it.',
    version: '3.4',
    updatedAt: new Date('2026-09-04T17:00:00Z'),
  },
];

const WITH_RESPONSES = {
  data: [
    {
      type: 'customerReviews',
      id: 'asc-1',
      attributes: {
        rating: 1,
        title: 'Crashes on launch',
        body: 'Every time I open it the app closes.',
        reviewerNickname: 'sleepless',
        createdDate: '2026-09-05T08:12:00-07:00',
        territory: 'USA',
      },
      relationships: {
        response: {
          data: { type: 'customerReviewResponses', id: 'resp-1' },
        },
      },
    },
    {
      type: 'customerReviews',
      id: 'asc-2',
      attributes: {
        rating: 5,
        body: 'Love it.',
        reviewerNickname: 'fan',
        createdDate: '2026-09-04T10:00:00-07:00',
        territory: 'USA',
      },
      relationships: { response: { data: null } },
    },
  ],
  included: [
    {
      type: 'customerReviewResponses',
      id: 'resp-1',
      attributes: {
        responseBody: STORE_REPLY,
        lastModifiedDate: '2026-09-06T10:00:00-07:00',
        state: 'PUBLISHED',
      },
    },
  ],
  links: {},
};

describe('App Store replies read from App Store Connect (e2e)', () => {
  let harness: StoreConnectHarness;
  let owner: Awaited<ReturnType<typeof ownerAgent>>;
  let appId: string;

  const feed = {
    get: () => ({
      store: Store.APP_STORE,
      reviews: () => Promise.resolve(FEED),
    }),
  } as unknown as Pick<StoreProviderRegistry, 'get'>;

  const sync = () =>
    asWorkspace(harness.app, () =>
      harness.app
        .get(ReviewsService)
        .syncReviews({ appId, pages: 1, backfill: false }),
    );

  const storeSync = () =>
    asWorkspace(harness.app, () =>
      harness.app.get(StoreReportSyncService).run('APP_STORE', true),
    );

  const listOf = async (query = '') =>
    (await owner.get(`/apps/${appId}/reviews${query}`).expect(200))
      .body as ReviewList;

  const reviewCalls = () =>
    harness.asc.requests.filter(
      (call) =>
        call.method === 'GET' &&
        /customerReviews/.test(call.absoluteUrl ?? call.path),
    );

  const connectAppStore = async () => {
    await owner
      .put('/store-connections/APP_STORE')
      .send(CONNECTION_REQUEST)
      .expect(200);
    harness.asc.reset();
  };

  const appStoreConnection = async () =>
    (
      (await owner.get('/store-connections').expect(200))
        .body as StoreConnectionState
    ).connections.find((item) => item.store === Store.APP_STORE);

  beforeAll(async () => {
    harness = await startStoreConnectApp(feed);
    owner = await ownerAgent(harness.app);
  }, 60_000);

  beforeEach(async () => {
    harness.asc.reset();
    await harness.prisma.storeConnection.deleteMany({});
    await harness.prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "App", "Keyword" RESTART IDENTITY CASCADE',
    );
    await obliterateQueues(harness.app);
    await pauseStoreReports(harness.app);
    await clearRateLimitCounters(harness.app);
    const app = await harness.prisma.app.create({
      data: {
        workspaceId: DEFAULT_WORKSPACE_ID,
        store: Store.APP_STORE,
        storeAppId: '1234567890',
        country: 'us',
        name: 'Focus',
      },
    });
    appId = app.id;
  });

  afterAll(async () => {
    await harness.prisma.storeConnection.deleteMany({});
    await obliterateQueues(harness.app);
    await harness.app.close();
    await harness.prisma.$disconnect();
  });

  it('marks an App Store review answered in App Store Connect as replied after the store connect sync', async () => {
    await connectAppStore();
    harness.asc.on('GET', /customerReviews/, answer(WITH_RESPONSES));

    await sync();
    await storeSync();

    const replied = await listOf('?replyState=replied');
    expect(replied.reviews.map((review) => review.reviewId)).toEqual(['rss-1']);
    expect(replied.reviews[0].replyText).toBe(STORE_REPLY);
    expect(replied.counts).toMatchObject({ replied: 1, needsReply: 1 });
    expect(reviewCalls()[0].path).toContain(
      '/v1/apps/1234567890/customerReviews?filter[territory]=USA',
    );
  });

  it('leaves the reply state alone after a review sync alone', async () => {
    await connectAppStore();
    harness.asc.on('GET', /customerReviews/, answer(WITH_RESPONSES));

    await sync();

    expect(reviewCalls()).toHaveLength(0);
    const list = await listOf();
    expect(list.reviews).toHaveLength(2);
    expect(list.counts).toMatchObject({ needsReply: 2, replied: 0 });
  });

  it('remembers the matched id and keeps the reply when the review text later changes', async () => {
    await connectAppStore();
    harness.asc.on('GET', /customerReviews/, answer(WITH_RESPONSES));
    await sync();
    await storeSync();

    await harness.prisma.review.updateMany({
      where: { appId, reviewId: 'rss-1' },
      data: { text: 'Every time I open it the app closes. Edited.' },
    });
    await storeSync();

    const remembered = await harness.prisma.review.findFirstOrThrow({
      where: { appId, reviewId: 'rss-1' },
    });
    expect(remembered.storeReviewId).toBe('asc-1');
    const replied = await listOf('?replyState=replied');
    expect(replied.reviews.map((review) => review.reviewId)).toEqual(['rss-1']);
    expect(replied.reviews[0].replyText).toBe(STORE_REPLY);
  });

  it('asks App Store Connect nothing without a connection', async () => {
    await sync();
    await storeSync();

    expect(reviewCalls()).toHaveLength(0);
    const list = await listOf();
    expect(list.reviews).toHaveLength(2);
    expect(list.counts).toMatchObject({ needsReply: 2, replied: 0 });
  });

  it('keeps the report sync when App Store Connect fails the reply read', async () => {
    await connectAppStore();
    const before = await appStoreConnection();
    await sync();
    harness.asc.on('GET', /customerReviews/, refusal(500, 'UNEXPECTED_ERROR'));

    await expect(storeSync()).resolves.not.toBeNull();

    expect(reviewCalls().length).toBeGreaterThan(0);
    const list = await listOf();
    expect(list.reviews).toHaveLength(2);
    expect(list.counts).toMatchObject({ needsReply: 2, replied: 0 });
    expect((await appStoreConnection())?.status).toBe(before?.status);
  });
});
