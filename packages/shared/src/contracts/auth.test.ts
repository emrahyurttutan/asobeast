import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  API_TOKEN_GRANTS,
  API_TOKEN_SCOPES,
  ENTRY_STEPS,
  type AuthUser,
  type EntryStep,
} from './auth';

describe('entry steps', () => {
  it('names the two steps an account can owe', () => {
    expect(ENTRY_STEPS).toEqual(['confirm-email', 'choose-plan']);
  });

  it('keeps the entry step optional on the account', () => {
    expectTypeOf<AuthUser['entryStep']>().toEqualTypeOf<
      EntryStep | undefined
    >();
  });
});

describe('api token grants', () => {
  it('names reviews:post as the only grant', () => {
    expect(API_TOKEN_GRANTS).toEqual(['reviews:post']);
  });

  it('leaves the scopes at read and write', () => {
    expect(API_TOKEN_SCOPES).toEqual(['read', 'write']);
  });
});
