/**
 * Short, customer-safe messages shared by checkout and service flows.
 * Technical causes belong in server logs, never in these messages.
 */
export const customerMessages = {
  plansUnavailable: 'Plans are temporarily unavailable. Please try again shortly.',
  domainUnavailable: 'This domain is no longer available. Please choose another domain.',
  domainCheckFailed: 'We could not confirm availability right now. Please try again shortly.',
  domainSearchFailed: 'We could not search for domains right now. Please try again shortly.',
  domainPriceUnavailable: 'We could not confirm the current registration price. Please try again shortly.',
  domainNotForSale: 'This domain extension is not available for online registration yet.',
  domainPriceChanged: 'The domain price has changed. Please return to domain search and review the new price before continuing.',
  checkoutUnavailable: 'This service is temporarily unavailable for online checkout. Please try again later.',
  paymentUnavailable: 'Payment is temporarily unavailable. Please try again shortly.',
  paymentStartFailed: 'We could not start your payment. Please try again shortly.',
  paymentPageFailed: 'We could not open the payment page. Your order is saved. Please try again.',
  accountConnectionFailed: 'We could not connect to your account. Please refresh the page or try again shortly.',
  signInFailed: 'We could not sign you in. Check your email and password, then try again.',
  paymentCheckFailed: 'We could not check your payment right now. Please try again shortly.',
  accessDenied: 'You do not have permission to view that page.',
  billingLoadFailed: 'We could not load your billing information. Please try again.',
  renewalUpdateFailed: 'We could not update your renewal settings. Please try again.',
  paymentMethodFailed: 'We could not open the payment settings. Please try again.',
  supportPaymentFailed: 'We could not start payment for this request. Please try again.',
  websiteProjectFailed: 'We could not open your website project. Please try again.',
  websiteSaveFailed: 'We could not save your website details. Please try again.',
  websiteGenerateFailed: 'We could not create your website draft. Please try again.'
} as const;
