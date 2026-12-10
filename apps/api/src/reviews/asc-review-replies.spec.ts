import type { AscReviewWithResponse } from '../store-connect/asc-reviews-api';
import {
  ascReplyUpdates,
  linksReview,
  replyCandidateFloor,
  replySyncWindow,
  replyWrites,
  type ReplySyncReview,
} from './asc-review-replies';

const checkedAt = new Date('2026-12-06T05:30:00Z');
const STORE_REPLY = 'Thanks, version 3.5 fixes it.';

const stored = (overrides: Partial<ReplySyncReview> = {}): ReplySyncReview => ({
  id: 'review-1',
  userName: 'sleepless',
  score: 1,
  title: 'Crashes on launch',
  text: 'Every time I open it the app closes.',
  reviewedAt: new Date('2026-09-05T15:12:00Z'),
  storeReviewId: null,
  repliedAt: null,
  replyText: null,
  ...overrides,
});

const candidate = (
  overrides: Partial<AscReviewWithResponse> = {},
): AscReviewWithResponse => ({
  id: 'asc-1',
  rating: 1,
  title: 'Crashes on launch',
  body: 'Every time I open it the app closes.',
  reviewerNickname: 'sleepless',
  createdDate: '2026-09-05T08:12:00-07:00',
  territory: 'USA',
  response: {
    body: STORE_REPLY,
    lastModifiedDate: '2026-09-06T10:00:00-07:00',
    state: 'PUBLISHED',
  },
  ...overrides,
});

describe('ascReplyUpdates', () => {
  it('writes the store reply of a matched review', () => {
    expect(ascReplyUpdates([stored()], [candidate()], checkedAt)).toEqual([
      {
        id: 'review-1',
        data: {
          replyCheckedAt: checkedAt,
          repliedAt: new Date('2026-09-06T17:00:00Z'),
          replyText: STORE_REPLY,
          storeReviewId: 'asc-1',
        },
      },
    ]);
  });

  it('only marks a matched review without a reply as checked', () => {
    expect(
      ascReplyUpdates([stored()], [candidate({ response: null })], checkedAt),
    ).toEqual([
      {
        id: 'review-1',
        data: { replyCheckedAt: checkedAt, storeReviewId: 'asc-1' },
      },
    ]);
  });

  it('writes nothing but the check when the reply is already known', () => {
    const known = stored({
      repliedAt: new Date('2026-09-06T17:00:00Z'),
      replyText: STORE_REPLY,
    });

    expect(ascReplyUpdates([known], [candidate()], checkedAt)).toEqual([
      {
        id: 'review-1',
        data: { replyCheckedAt: checkedAt, storeReviewId: 'asc-1' },
      },
    ]);
  });

  it('never clears a stored reply', () => {
    const replied = stored({
      repliedAt: new Date('2026-10-20T15:00:00Z'),
      replyText: 'Posted from AsoBeast',
    });

    const [update] = ascReplyUpdates(
      [replied],
      [candidate({ response: null })],
      checkedAt,
    );

    expect(update.data).toEqual({
      replyCheckedAt: checkedAt,
      storeReviewId: 'asc-1',
    });
    expect(update.data).not.toHaveProperty('repliedAt');
    expect(update.data).not.toHaveProperty('replyText');
  });

  it('keeps the store reply date even when the review is newer', () => {
    const edited = stored({ reviewedAt: new Date('2026-11-01T00:00:00Z') });

    const [update] = ascReplyUpdates([edited], [candidate()], checkedAt);

    expect(update.data.repliedAt).toEqual(new Date('2026-09-06T17:00:00Z'));
  });

  it('uses the check time when the reply date is unreadable', () => {
    const unreadable = candidate({
      response: { body: STORE_REPLY, lastModifiedDate: '', state: 'PUBLISHED' },
    });

    const [update] = ascReplyUpdates([stored()], [unreadable], checkedAt);

    expect(update.data.repliedAt).toEqual(checkedAt);
  });

  it('skips a review no candidate matches', () => {
    expect(
      ascReplyUpdates(
        [stored()],
        [candidate({ body: 'Something else entirely.' })],
        checkedAt,
      ),
    ).toEqual([]);
  });

  it('still skips a candidate that two unlinked reviews claim', () => {
    const twin = (id: string) =>
      stored({
        id,
        userName: null,
        score: 5,
        title: null,
        text: 'Love it.',
        reviewedAt: null,
      });
    const loved = candidate({
      id: 'asc-love',
      rating: 5,
      title: null,
      body: 'Love it.',
      reviewerNickname: null,
    });

    expect(
      ascReplyUpdates([twin('review-a'), twin('review-b')], [loved], checkedAt),
    ).toEqual([]);
  });

  it('matches a linked review by id even when its text changed', () => {
    const edited = stored({ storeReviewId: 'asc-1', text: 'edited' });
    const old = candidate({ id: 'asc-1', body: 'old' });

    expect(ascReplyUpdates([edited], [old], checkedAt)).toEqual([
      {
        id: 'review-1',
        data: {
          replyCheckedAt: checkedAt,
          repliedAt: new Date('2026-09-06T17:00:00Z'),
          replyText: STORE_REPLY,
        },
      },
    ]);
  });

  it('links an unlinked review it matches by content', () => {
    const [update] = ascReplyUpdates(
      [stored()],
      [candidate({ id: 'asc-2' })],
      checkedAt,
    );

    expect(update.data.storeReviewId).toBe('asc-2');
    expect(linksReview(update.data)).toBe(true);
  });

  it('does not hand a linked candidate to an unlinked twin', () => {
    const linked = stored({ id: 'review-a', storeReviewId: 'asc-1' });
    const twin = stored({ id: 'review-b' });

    const updates = ascReplyUpdates(
      [linked, twin],
      [candidate({ id: 'asc-1' })],
      checkedAt,
    );

    expect(updates.map((update) => update.id)).toEqual(['review-a']);
    expect(updates[0].data).not.toHaveProperty('storeReviewId');
  });

  it('leaves a linked review alone when its candidate is not in the read', () => {
    const linked = stored({ storeReviewId: 'asc-old' });

    expect(
      ascReplyUpdates([linked], [candidate({ id: 'asc-new' })], checkedAt),
    ).toEqual([]);
  });
});

describe('linksReview', () => {
  it('is true only when the update carries a review id', () => {
    expect(linksReview({ replyCheckedAt: checkedAt })).toBe(false);
    expect(
      linksReview({ replyCheckedAt: checkedAt, storeReviewId: 'asc-1' }),
    ).toBe(true);
  });
});

describe('replySyncWindow', () => {
  it('reads up to five pages back to the oldest unreplied review', () => {
    const window = replySyncWindow({
      unreplied: 2,
      undated: 0,
      oldest: new Date('2026-10-10T00:00:00Z'),
    });

    expect(window).toEqual({ until: '2026-10-07T00:00:00.000Z', maxPages: 5 });
  });

  it('reads one page when every review is replied', () => {
    expect(replySyncWindow({ unreplied: 0, undated: 0, oldest: null })).toEqual(
      { until: null, maxPages: 1 },
    );
  });

  it('reads five pages without a date when an unreplied review has no date', () => {
    expect(
      replySyncWindow({
        unreplied: 2,
        undated: 1,
        oldest: new Date('2026-10-10T00:00:00Z'),
      }),
    ).toEqual({ until: null, maxPages: 5 });
  });
});

describe('replyCandidateFloor', () => {
  it('reaches the lookback before the oldest candidate', () => {
    expect(
      replyCandidateFloor([
        candidate({ id: 'a', createdDate: '2026-11-20T00:00:00Z' }),
        candidate({ id: 'b', createdDate: '2026-10-10T00:00:00-07:00' }),
      ]),
    ).toEqual(new Date('2026-10-07T07:00:00Z'));
  });

  it('has no floor when a candidate date is unreadable', () => {
    expect(
      replyCandidateFloor([
        candidate({ id: 'a' }),
        candidate({ id: 'b', createdDate: 'yesterday' }),
      ]),
    ).toBeNull();
  });

  it('has no floor without candidates', () => {
    expect(replyCandidateFloor([])).toBeNull();
  });
});

describe('replyWrites', () => {
  const answeredAt = new Date('2026-09-06T17:00:00Z');
  const readReply = new Map<string, Date | null>([
    ['a', null],
    ['b', null],
    ['c', answeredAt],
    ['d', null],
  ]);

  it('checks unchanged reviews in one write per read reply state', () => {
    const writes = replyWrites(
      'app-1',
      [
        { id: 'a', data: { replyCheckedAt: checkedAt } },
        { id: 'b', data: { replyCheckedAt: checkedAt } },
        { id: 'c', data: { replyCheckedAt: checkedAt } },
      ],
      readReply,
    );

    expect(writes).toEqual([
      {
        where: { id: { in: ['a', 'b'] }, appId: 'app-1', repliedAt: null },
        data: { replyCheckedAt: checkedAt },
      },
      {
        where: { id: { in: ['c'] }, appId: 'app-1', repliedAt: answeredAt },
        data: { replyCheckedAt: checkedAt },
      },
    ]);
  });

  it('writes a changed reply on its own row', () => {
    const data = {
      replyCheckedAt: checkedAt,
      repliedAt: answeredAt,
      replyText: STORE_REPLY,
    };

    expect(
      replyWrites(
        'app-1',
        [
          { id: 'a', data: { replyCheckedAt: checkedAt } },
          { id: 'd', data },
        ],
        readReply,
      ),
    ).toEqual([
      { where: { id: 'd', appId: 'app-1', repliedAt: null }, data },
      {
        where: { id: { in: ['a'] }, appId: 'app-1', repliedAt: null },
        data: { replyCheckedAt: checkedAt },
      },
    ]);
  });

  it('guards a link on the review still having none', () => {
    const data = { replyCheckedAt: checkedAt, storeReviewId: 'asc-1' };

    expect(replyWrites('app-1', [{ id: 'd', data }], readReply)).toEqual([
      {
        where: {
          id: 'd',
          appId: 'app-1',
          repliedAt: null,
          storeReviewId: null,
        },
        data,
      },
    ]);
  });

  it('splits a long check into bounded writes', () => {
    const ids = Array.from({ length: 1001 }, (_, i) => `r${i}`);
    const writes = replyWrites(
      'app-1',
      ids.map((id) => ({ id, data: { replyCheckedAt: checkedAt } })),
      new Map(ids.map((id) => [id, null])),
    );

    expect(
      writes.map((write) => (write.where.id as { in: string[] }).in.length),
    ).toEqual([1000, 1]);
  });
});
