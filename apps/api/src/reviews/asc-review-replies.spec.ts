import type { AscReviewWithResponse } from '../store-connect/asc-reviews-api';
import {
  ascReplyUpdates,
  replySyncWindow,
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
        },
      },
    ]);
  });

  it('only marks a matched review without a reply as checked', () => {
    expect(
      ascReplyUpdates([stored()], [candidate({ response: null })], checkedAt),
    ).toEqual([{ id: 'review-1', data: { replyCheckedAt: checkedAt } }]);
  });

  it('writes nothing but the check when the reply is already known', () => {
    const known = stored({
      repliedAt: new Date('2026-09-06T17:00:00Z'),
      replyText: STORE_REPLY,
    });

    expect(ascReplyUpdates([known], [candidate()], checkedAt)).toEqual([
      { id: 'review-1', data: { replyCheckedAt: checkedAt } },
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

    expect(update.data).toEqual({ replyCheckedAt: checkedAt });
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

  it('skips a candidate that two stored reviews claim', () => {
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
});

describe('replySyncWindow', () => {
  it('reads up to five pages back to the oldest unreplied review', () => {
    const window = replySyncWindow([
      stored({ id: 'a', reviewedAt: new Date('2026-11-20T00:00:00Z') }),
      stored({ id: 'b', reviewedAt: new Date('2026-10-10T00:00:00Z') }),
      stored({
        id: 'c',
        reviewedAt: new Date('2026-01-01T00:00:00Z'),
        repliedAt: new Date('2026-01-02T00:00:00Z'),
      }),
    ]);

    expect(window).toEqual({ until: '2026-10-07T00:00:00.000Z', maxPages: 5 });
  });

  it('reads one page when every review is replied', () => {
    expect(
      replySyncWindow([
        stored({ repliedAt: new Date('2026-09-06T00:00:00Z') }),
      ]),
    ).toEqual({ until: null, maxPages: 1 });
  });

  it('reads five pages without a date when an unreplied review has no date', () => {
    expect(
      replySyncWindow([
        stored({ id: 'a' }),
        stored({ id: 'b', reviewedAt: null }),
      ]),
    ).toEqual({ until: null, maxPages: 5 });
  });
});
