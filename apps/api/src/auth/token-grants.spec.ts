import { grantsOf } from './auth.service';

describe('grantsOf', () => {
  it('keeps known grants', () => {
    expect(grantsOf({ grants: ['reviews:post'] })).toEqual(['reviews:post']);
  });

  it('drops grants it does not know', () => {
    expect(grantsOf({ grants: ['reviews:post', 'billing:edit'] })).toEqual([
      'reviews:post',
    ]);
  });

  it('returns nothing for a token without grants', () => {
    expect(grantsOf({ grants: [] })).toEqual([]);
  });
});
