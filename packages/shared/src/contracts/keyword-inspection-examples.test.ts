import { describe, expect, it } from 'vitest';
import { KEYWORD_INSPECTION_EXAMPLES } from './keyword-inspection-examples';

describe('KEYWORD_INSPECTION_EXAMPLES', () => {
  it('shows every status under its own name', () => {
    expect(KEYWORD_INSPECTION_EXAMPLES.pending.status).toBe('PENDING');
    expect(KEYWORD_INSPECTION_EXAMPLES.done.status).toBe('DONE');
    expect(KEYWORD_INSPECTION_EXAMPLES.failed.status).toBe('FAILED');
  });

  it('answers a batch with one pending inspection per requested item, in order', () => {
    const { batchRequest, batch } = KEYWORD_INSPECTION_EXAMPLES;

    expect(
      batch.items.map(({ keyword, store, country, status }) => ({
        keyword,
        store,
        country,
        status,
      })),
    ).toEqual(
      batchRequest.items.map((item) => ({ ...item, status: 'PENDING' })),
    );
  });

  it('round trips through JSON unchanged', () => {
    expect(JSON.parse(JSON.stringify(KEYWORD_INSPECTION_EXAMPLES))).toEqual(
      KEYWORD_INSPECTION_EXAMPLES,
    );
  });
});
