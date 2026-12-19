import { describe, expect, it } from 'vitest';
import { parseWhoGoHostExpiryDate } from '../../lib/providers/whogohost';

describe('WhoGoHost expiry date parsing', () => {
  it('accepts registrar-confirmed expiry fields and normalizes them to ISO', () => {
    expect(parseWhoGoHostExpiryDate({ expirydate: '2027-12-19' })).toBe('2027-12-19T00:00:00.000Z');
    expect(parseWhoGoHostExpiryDate({ expires_at: '2027-12-19T12:30:00Z' })).toBe('2027-12-19T12:30:00.000Z');
    expect(parseWhoGoHostExpiryDate({ expiry_timestamp: 1829174400 })).toBe('2027-12-19T00:00:00.000Z');
  });

  it('does not invent an expiry date when the registrar omits or corrupts it', () => {
    expect(parseWhoGoHostExpiryDate({ status: 'active' })).toBeUndefined();
    expect(parseWhoGoHostExpiryDate({ expirydate: 'not-a-date' })).toBeUndefined();
  });
});
