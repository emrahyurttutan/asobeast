import type { AscStoreReply } from '../store-connect/asc-reviews-api';
import type { PlayDeveloperReply } from '../store-connect/play/play-publisher-api';
import { foreignAppleReply, foreignPlayReply } from './store-reply-ownership';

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

describe('foreignPlayReply', () => {
  const playReply = (text: string): PlayDeveloperReply => ({
    text,
    lastModified: new Date('2026-10-21T12:00:00Z'),
  });

  it('finds nothing when the store shows no reply', () => {
    expect(foreignPlayReply(null, null)).toBeNull();
    expect(foreignPlayReply(null, 'Thanks')).toBeNull();
  });

  it('treats the same text, apart from spacing, as its own', () => {
    expect(foreignPlayReply(playReply(' Thanks\n'), 'Thanks')).toBeNull();
  });

  it('returns a reply with another text', () => {
    const other = playReply('Hello');
    expect(foreignPlayReply(other, 'Thanks')).toBe(other);
  });

  it('returns the reply when asobeast posted nothing', () => {
    const other = playReply('Thanks');
    expect(foreignPlayReply(other, null)).toBe(other);
  });
});
