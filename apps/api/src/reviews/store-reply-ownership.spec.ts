import type { AscStoreReply } from '../store-connect/asc-reviews-api';
import { foreignAppleReply } from './store-reply-ownership';

const reply = (over: Partial<AscStoreReply> = {}): AscStoreReply => ({
  id: 'resp-1',
  body: 'Thanks',
  lastModifiedDate: '2026-10-01T10:00:00-07:00',
  state: 'PUBLISHED',
  ...over,
});

describe('foreignAppleReply', () => {
  it('finds nothing when the store shows no reply', () => {
    expect(foreignAppleReply(null, null)).toBeNull();
    expect(foreignAppleReply(null, 'resp-1')).toBeNull();
  });

  it('treats the reply asobeast posted as its own', () => {
    expect(foreignAppleReply(reply(), 'resp-1')).toBeNull();
  });

  it('returns a reply with another id', () => {
    const other = reply({ id: 'resp-2' });
    expect(foreignAppleReply(other, 'resp-1')).toBe(other);
    expect(foreignAppleReply(other, null)).toBe(other);
  });

  it('refuses a foreign reply that is still pending', () => {
    const pending = reply({ id: 'resp-2', state: 'PENDING_PUBLISH' });
    expect(foreignAppleReply(pending, 'resp-1')).toBe(pending);
  });
});
