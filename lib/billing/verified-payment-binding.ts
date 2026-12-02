export function hasExactVerifiedOrderMetadata(metadata: unknown, orderId: string, userId: string): boolean {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
  const value = metadata as Record<string, unknown>;
  return value.order_id === orderId && value.user_id === userId;
}
