export type DomainOperation = 'register' | 'renew' | 'transfer';

export function defaultDomainMarkup(tld: string): number {
  const normalized = tld.trim().toLowerCase().replace(/^\.+/, '');
  if (normalized === 'com.ng') return 80;
  if (normalized === 'ng') return 30.5;
  if (normalized === 'com') return 20;
  return 22.5;
}

/** Mark up supplier cost, then round to the nearest ₦100 for customer pricing. */
export function calculateDomainRetailPrice(supplierCost: number, markupPct: number): number {
  if (!Number.isFinite(supplierCost) || supplierCost <= 0
    || !Number.isFinite(markupPct) || markupPct < 0 || markupPct > 500) {
    throw new Error('INVALID_DOMAIN_PRICING_INPUT');
  }
  const roundedRetail = Math.round((supplierCost * (1 + markupPct / 100)) / 100) * 100;
  const breakEvenFloor = Math.ceil(supplierCost / 100) * 100;
  return Math.max(roundedRetail, breakEvenFloor);
}
