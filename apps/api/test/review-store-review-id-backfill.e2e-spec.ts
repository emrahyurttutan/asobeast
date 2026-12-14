import { execSync } from 'child_process';
import { join } from 'path';
import { PrismaClient, Store } from '@prisma/client';
import { DEFAULT_WORKSPACE_ID } from '../src/common/tenancy/default-workspace';
import { migrationSql } from './helpers/migration-sql';
import { testDb } from './helpers/test-db';

const backfillOf = (sql: string): string => {
  const start = sql.indexOf('-- backfill:start');
  const end = sql.indexOf('-- backfill:end');
  if (start < 0 || end < start) throw new Error('no backfill block');
  return sql.slice(start + '-- backfill:start'.length, end).trim();
};

describe('the review store review id migration backfill', () => {
  const backfill = backfillOf(migrationSql('review_store_review_id'));
  let prisma: PrismaClient;

  beforeAll(async () => {
    execSync('pnpm prisma migrate deploy', {
      cwd: join(__dirname, '..'),
      env: process.env,
      stdio: 'ignore',
    });
    prisma = testDb();
    await prisma.workspace.upsert({
      where: { id: DEFAULT_WORKSPACE_ID },
      update: {},
      create: { id: DEFAULT_WORKSPACE_ID, name: 'Default' },
    });
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "App", "Keyword" RESTART IDENTITY CASCADE',
    );
    const appStore = await prisma.app.create({
      data: {
        workspaceId: DEFAULT_WORKSPACE_ID,
        store: Store.APP_STORE,
        storeAppId: '1234567890',
        country: 'us',
        name: 'Focus',
      },
    });
    const play = await prisma.app.create({
      data: {
        workspaceId: DEFAULT_WORKSPACE_ID,
        store: Store.GOOGLE_PLAY,
        storeAppId: 'com.example.focus',
        country: 'us',
        name: 'Focus Play',
      },
    });
    const seed = async (
      app: { id: string },
      reviewId: string,
      storeReviewId?: string,
    ) => {
      const review = await prisma.review.create({
        data: {
          appId: app.id,
          reviewId,
          score: 3,
          text: `Text of ${reviewId}`,
          storeReviewId: null,
        },
      });
      if (storeReviewId) {
        await prisma.reviewReply.create({
          data: {
            reviewId: review.id,
            appId: app.id,
            workspaceId: DEFAULT_WORKSPACE_ID,
            text: 'Thanks',
            storeReviewId,
          },
        });
      }
    };
    await seed(appStore, 'rev_linked', 'asc-linked');
    await seed(appStore, 'rev_unlinked');
    await seed(appStore, 'rev_dup_a', 'asc-dup');
    await seed(appStore, 'rev_dup_b', 'asc-dup');
    await seed(play, 'rev_play');
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const idOf = async (reviewId: string) =>
    (await prisma.review.findFirstOrThrow({ where: { reviewId } }))
      .storeReviewId;

  it('copies the App Store Connect id a reply remembered onto its review', async () => {
    await prisma.$executeRawUnsafe(backfill);

    await expect(idOf('rev_linked')).resolves.toBe('asc-linked');
  });

  it('leaves reviews without a remembered id empty', async () => {
    await prisma.$executeRawUnsafe(backfill);

    await expect(idOf('rev_unlinked')).resolves.toBeNull();
    await expect(idOf('rev_play')).resolves.toBeNull();
  });

  it('copies neither of two replies that remember the same id', async () => {
    await prisma.$executeRawUnsafe(backfill);

    await expect(idOf('rev_dup_a')).resolves.toBeNull();
    await expect(idOf('rev_dup_b')).resolves.toBeNull();
  });

  it('runs twice without changing the result', async () => {
    await prisma.$executeRawUnsafe(backfill);
    await prisma.$executeRawUnsafe(backfill);

    await expect(idOf('rev_linked')).resolves.toBe('asc-linked');
    await expect(idOf('rev_dup_a')).resolves.toBeNull();
    await expect(idOf('rev_unlinked')).resolves.toBeNull();
  });
});
