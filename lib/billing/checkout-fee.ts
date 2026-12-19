export type CheckoutFeeRule = {
  percentageFee: number;
  fixedFee: number;
  feeCap: number | null;
};

/** Mirror the server's two-decimal NGN checkout-fee calculation for previews only. */
export function calculateCheckoutFee(subtotal: number, rule: CheckoutFeeRule | null | undefined): number {
  if (!rule || !Number.isFinite(subtotal) || subtotal <= 0) return 0;
  const percentage = Number.isFinite(rule.percentageFee) && rule.percentageFee >= 0 ? rule.percentageFee : 0;
  const fixed = Number.isFinite(rule.fixedFee) && rule.fixedFee >= 0 ? rule.fixedFee : 0;
  const calculated = Math.round((subtotal * percentage / 100 + fixed) * 100) / 100;
  if (rule.feeCap === null || !Number.isFinite(rule.feeCap) || rule.feeCap < 0) return calculated;
  return Math.min(calculated, rule.feeCap);
}
