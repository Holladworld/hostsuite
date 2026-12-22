import { describe, expect, it } from 'vitest';
import { domainMatchesProductExtension, getCheckoutProviderBlock, getProductProviderName, validateCheckoutItemConfiguration } from '../../lib/billing/checkout-validation';

describe('HostSuite checkout input validation', () => {
  it('rejects fractional and unbounded quantities', () => {
    expect(validateCheckoutItemConfiguration('other', 1.5, {})).toMatchObject({ ok: false });
    expect(validateCheckoutItemConfiguration('other', 101, {})).toMatchObject({ ok: false });
  });

  it('requires one unit for provisionable and individual services', () => {
    expect(validateCheckoutItemConfiguration('hosting', 2, { domain: 'example.com' })).toMatchObject({ ok: false });
    expect(validateCheckoutItemConfiguration('individual_service', 2, { websiteUrl: 'https://example.com' })).toMatchObject({
      ok: false,
      diagnostic: { rule: 'quantity.single_unit_service' },
    });
  });

  it('rejects browser attempts to override provider plan references', () => {
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      domain: 'example.com',
      planRef: 'attacker-controlled-plan',
    })).toMatchObject({ ok: false });
  });

  it('normalizes and accepts a valid hosting configuration', () => {
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      serviceType: 'hosting',
      managementMode: 'self',
      mode: 'existing',
      domain: 'Example.COM',
    })).toEqual({
      ok: true,
      quantity: 1,
      metadata: {
        serviceType: 'hosting',
        managementMode: 'self',
        mode: 'existing',
        domain: 'example.com',
        domainSource: 'existing',
      },
    });
  });

  it('rejects email against a domain that has not been registered', () => {
    expect(validateCheckoutItemConfiguration('email', 1, {
      mode: 'new',
      domain: 'example.com',
      emailAddresses: ['hello@example.com'],
    })).toMatchObject({ ok: false });
  });

  it('allows hosting to accompany a domain registration in the same order', () => {
    // The checkout route separately enforces that mode=new hosting must be
    // paired with the matching domain-registration product in this order.
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      mode: 'new',
      domain: 'example.com',
    })).toMatchObject({ ok: true, metadata: { domain: 'example.com', domainSource: 'new' } });
  });

  it('rejects mismatched service types and unknown configuration keys', () => {
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      serviceType: 'domain',
      domain: 'example.com',
    })).toMatchObject({ ok: false });
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      domain: 'example.com',
      isPaid: true,
    })).toMatchObject({ ok: false });
  });

  const validDomainContact = {
    firstname: 'Test', lastname: 'Customer', email: 'registrant@example.test',
    phonenumber: '08000000000', address1: '10 Test Street', address2: '',
    city: 'Ibadan', state: 'Oyo', zipcode: '200001', country: 'Nigeria',
  };

  it('accepts domain-only checkout configuration without optional add-ons', () => {
    expect(validateCheckoutItemConfiguration('domain', 1, {
      serviceType: 'domain', domain: 'busstu.com', requestedDomain: 'busstu.com',
      domainContact: validDomainContact,
    })).toMatchObject({ ok: true, metadata: { requestedDomain: 'busstu.com' } });
  });

  it('validates optional hosting independently when selected', () => {
    expect(validateCheckoutItemConfiguration('hosting', 1, {
      serviceType: 'hosting', mode: 'new', domain: 'busstu.com',
    })).toMatchObject({ ok: true, metadata: { domain: 'busstu.com', domainSource: 'new' } });
  });

  it('validates optional email setup independently when selected', () => {
    expect(validateCheckoutItemConfiguration('managed_service', 1, {
      setupKind: 'email_setup', domain: 'busstu.com',
      emailAddresses: ['hello@busstu.com'],
    })).toMatchObject({ ok: true, metadata: { domain: 'busstu.com', emailAddresses: ['hello@busstu.com'] } });
  });

  it('validates optional WordPress installation independently when selected', () => {
    expect(validateCheckoutItemConfiguration('managed_service', 1, {
      setupKind: 'wordpress_install', domain: 'busstu.com',
    })).toMatchObject({ ok: true, metadata: { domain: 'busstu.com' } });
  });

  it('reports a safe exact validation rule without returning submitted values', () => {
    const result = validateCheckoutItemConfiguration('domain', 1, { domain: 'busstu.com' });
    expect(result).toMatchObject({
      ok: false,
      diagnostic: { rule: 'domain.domain_and_registrant_required' },
    });
    expect(JSON.stringify(result)).not.toContain('registrant@example.test');
  });

  it('requires complete registrant details for domain registration', () => {
    expect(validateCheckoutItemConfiguration('domain', 1, {
      domain: 'example.com',
    })).toMatchObject({ ok: false });
  });

  it('requires email mailboxes to belong to the selected domain', () => {
    expect(validateCheckoutItemConfiguration('email', 1, {
      domain: 'example.com',
      emailAddresses: ['admin@other.com'],
    })).toMatchObject({ ok: false });
    expect(validateCheckoutItemConfiguration('email', 1, {
      domain: 'example.com',
      emailAddresses: ['admin@example.com'],
    })).toMatchObject({ ok: true });
  });

  it('requires a domain order to use the extension attached to its priced product', () => {
    expect(domainMatchesProductExtension('example.com', { tld: '.com' })).toBe(true);
    expect(domainMatchesProductExtension('example.co.uk', { tld: '.co.uk' })).toBe(true);
    expect(domainMatchesProductExtension('example.net', { tld: '.com' })).toBe(false);
    expect(domainMatchesProductExtension('example.com', {})).toBe(false);
  });

  it('resolves providers independently from each product category', () => {
    expect(getProductProviderName('domain', { domainProvider: 'whoGoHost' })).toBe('whogohost');
    expect(getProductProviderName('hosting', { hostingProvider: 'truehost' })).toBe('truehost');
    expect(getProductProviderName('email', null)).toBe('unconfigured');
    expect(getProductProviderName('hosting', { hostingProvider: 'unknown-vendor' })).toBe('unconfigured');
    expect(getCheckoutProviderBlock('hosting', 'truehost')).toContain('not available for online purchase');
  });

  it('does not block WhoGoHost domain-only checkout when default nameservers are absent', () => {
    const previousEmail = process.env.WHOGOHOST_API_EMAIL;
    const previousKey = process.env.WHOGOHOST_API_KEY;
    const previousNs1 = process.env.WHOGOHOST_DEFAULT_NS1;
    const previousNs2 = process.env.WHOGOHOST_DEFAULT_NS2;
    process.env.WHOGOHOST_API_EMAIL = 'reseller@example.test';
    process.env.WHOGOHOST_API_KEY = 'test-key';
    delete process.env.WHOGOHOST_DEFAULT_NS1;
    delete process.env.WHOGOHOST_DEFAULT_NS2;
    try {
      expect(getCheckoutProviderBlock('domain', 'whogohost')).toBeNull();
    } finally {
      if (previousEmail === undefined) delete process.env.WHOGOHOST_API_EMAIL; else process.env.WHOGOHOST_API_EMAIL = previousEmail;
      if (previousKey === undefined) delete process.env.WHOGOHOST_API_KEY; else process.env.WHOGOHOST_API_KEY = previousKey;
      if (previousNs1 === undefined) delete process.env.WHOGOHOST_DEFAULT_NS1; else process.env.WHOGOHOST_DEFAULT_NS1 = previousNs1;
      if (previousNs2 === undefined) delete process.env.WHOGOHOST_DEFAULT_NS2; else process.env.WHOGOHOST_DEFAULT_NS2 = previousNs2;
    }
  });

  it('blocks product categories without a verified online fulfilment workflow', () => {
    expect(getCheckoutProviderBlock('support')).toContain('verified online fulfilment');
    expect(getCheckoutProviderBlock('website')).toContain('Website deployment');
  });

  it('does not accept arbitrary fulfilment metadata for non-provisioning products', () => {
    expect(validateCheckoutItemConfiguration('support', 1, {})).toMatchObject({ ok: true, metadata: {} });
    expect(validateCheckoutItemConfiguration('support', 1, { serviceType: 'hosting' })).toMatchObject({ ok: false });
  });
});
