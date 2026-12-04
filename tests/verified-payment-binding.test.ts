import { describe, expect, it } from 'vitest';
import { hasExactVerifiedOrderMetadata } from '../lib/billing/verified-payment-binding';

describe('verified payment order binding', () => {
  const orderId = 'order-123';
  const userId = 'user-456';

  it('accepts only the exact order and customer identifiers', () => {
    expect(hasExactVerifiedOrderMetadata({ order_id: orderId, user_id: userId }, orderId, userId)).toBe(true);
  });

  it('rejects missing, mismatched, or malformed metadata', () => {
    expect(hasExactVerifiedOrderMetadata(undefined, orderId, userId)).toBe(false);
    expect(hasExactVerifiedOrderMetadata({}, orderId, userId)).toBe(false);
    expect(hasExactVerifiedOrderMetadata({ order_id: 'other', user_id: userId }, orderId, userId)).toBe(false);
    expect(hasExactVerifiedOrderMetadata({ order_id: orderId, user_id: 'other' }, orderId, userId)).toBe(false);
    expect(hasExactVerifiedOrderMetadata(['order-123', 'user-456'], orderId, userId)).toBe(false);
    expect(hasExactVerifiedOrderMetadata('invalid', orderId, userId)).toBe(false);
  });
});
