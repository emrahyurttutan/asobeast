import './helpers/enable-auth';
import { execSync } from 'child_process';
import { join } from 'path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { ApiTokenCreated, ApiTokenItem } from '@asobeast/shared';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { GRANT_NEEDS_WRITE } from '../src/auth/auth.service';
import { testDb } from './helpers/test-db';
import {
  clearRateLimitCounters,
  obliterateQueues,
  pauseQueues,
} from './obliterate-queues';
import { DEFAULT_WORKSPACE_ID } from '../src/common/tenancy/default-workspace';
import { restoreAuthEnv } from './helpers/auth-env';

function sessionCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = raw?.find((entry) => entry.startsWith('asobeast_session='));
  if (!cookie) throw new Error('no session cookie set');
  return cookie.split(';')[0];
}

describe('Token grants (enabled, self-hosted)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaClient;
  let cookie: string;

  beforeAll(async () => {
    execSync('pnpm prisma migrate deploy', {
      cwd: join(__dirname, '..'),
      env: process.env,
      stdio: 'ignore',
    });
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication<App>();
    app.use(cookieParser());
    await app.init();
    await pauseQueues(app);

    prisma = testDb();
    await prisma.workspace.upsert({
      where: { id: DEFAULT_WORKSPACE_ID },
      update: {},
      create: { id: DEFAULT_WORKSPACE_ID, name: 'Default' },
    });
  });

  beforeEach(async () => {
    await clearRateLimitCounters(app);
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "WorkspaceInvite" RESTART IDENTITY CASCADE',
    );
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "User" RESTART IDENTITY CASCADE',
    );
    const register = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'grants@example.com', password: 'supersecret1' })
      .expect(201);
    cookie = sessionCookie(register);
  });

  afterAll(async () => {
    await obliterateQueues(app);
    await prisma.$disconnect();
    await app.close();
    restoreAuthEnv();
  });

  const mint = (body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/auth/tokens')
      .set('Cookie', cookie)
      .send(body);

  it('mints a write token with the reviews:post grant and lists it', async () => {
    const res = await mint({
      name: 'replier',
      scope: 'write',
      grants: ['reviews:post'],
    }).expect(201);
    const created = res.body as ApiTokenCreated;
    expect(created.grants).toEqual(['reviews:post']);

    const list = await request(app.getHttpServer())
      .get('/auth/tokens')
      .set('Cookie', cookie)
      .expect(200);
    const item = (list.body as ApiTokenItem[]).find((t) => t.id === created.id);
    expect(item?.grants).toEqual(['reviews:post']);
  });

  it('refuses the grant on a read token', async () => {
    const explicit = await mint({
      name: 'r',
      scope: 'read',
      grants: ['reviews:post'],
    }).expect(400);
    expect((explicit.body as { message: string }).message).toBe(
      GRANT_NEEDS_WRITE,
    );

    const implicit = await mint({
      name: 'r2',
      grants: ['reviews:post'],
    }).expect(400);
    expect((implicit.body as { message: string }).message).toBe(
      GRANT_NEEDS_WRITE,
    );
  });

  it('refuses an unknown grant', async () => {
    await mint({
      name: 'x',
      scope: 'write',
      grants: ['reviews:delete'],
    }).expect(400);
  });

  it('lists an old token with no grants', async () => {
    const res = await mint({ name: 'old' }).expect(201);
    expect((res.body as ApiTokenCreated).grants).toEqual([]);

    const list = await request(app.getHttpServer())
      .get('/auth/tokens')
      .set('Cookie', cookie)
      .expect(200);
    expect((list.body as ApiTokenItem[])[0].grants).toEqual([]);
  });
});
