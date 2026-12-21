import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWhoGoHostTldPricingCatalogue, getWhoGoHostTldPricingForExtension, whogohostProvider } from '../../lib/providers/whogohost';
import type { DomainRegistrationInput } from '../../lib/providers/types';

const input: DomainRegistrationInput = {
  domain: 'example.com',
  regperiod: 1,
  nameservers: ['ns1.example.test', 'ns2.example.test'],
  contacts: {
    registrant: { firstname: 'Test', lastname: 'User', email: 'test@example.test', address1: '1 Test Street', address2: '', city: 'Lagos', state: 'Lagos', zipcode: '100001', country: 'Nigeria', phonenumber: '+2348000000000' },
    admin: { firstname: 'Test', lastname: 'User', email: 'test@example.test', address1: '1 Test Street', address2: '', city: 'Lagos', state: 'Lagos', zipcode: '100001', country: 'Nigeria', phonenumber: '+2348000000000' },
    tech: { firstname: 'Test', lastname: 'User', email: 'test@example.test', address1: '1 Test Street', address2: '', city: 'Lagos', state: 'Lagos', zipcode: '100001', country: 'Nigeria', phonenumber: '+2348000000000' },
    billing: { firstname: 'Test', lastname: 'User', email: 'test@example.test', address1: '1 Test Street', address2: '', city: 'Lagos', state: 'Lagos', zipcode: '100001', country: 'Nigeria', phonenumber: '+2348000000000' },
  },
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('WhoGoHost bulk catalogue pricing', () => {
  it('covers every supplier extension across bounded sync batches without using per-domain pricing', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    const tlds = ['com', 'com.ng', 'ng', 'net', 'org', 'co.uk', 'info', 'biz', 'online'];
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/tlds')) {
        return new Response(JSON.stringify(tlds), { status: 200 });
      }
      if (url.endsWith('/tlds/pricing')) {
        return new Response(JSON.stringify(tlds.map((tld) => ({
          tld, currencyCode: 'NGN', years: [1],
          registrationPrice: 10000, renewalPrice: 11000, transferPrice: 9000,
        }))), { status: 200 });
      }
      throw new Error('Unexpected individual pricing endpoint: ' + url);
    }));

    const collected: string[] = [];
    let offset = 0;
    let complete = false;
    while (!complete) {
      const page = await getWhoGoHostTldPricingCatalogue({ offset, limit: 4 });
      expect(page.ok).toBe(true);
      if (!page.ok) return;
      collected.push(...page.data.rows.map((row) => row.tld));
      offset = page.data.nextOffset;
      complete = page.data.complete;
    }

    expect(collected).toEqual(tlds.map((tld) => '.' + tld).sort((a, b) => a.localeCompare(b)));
    expect(new Set(collected).size).toBe(tlds.length);
    expect(calls.filter((url) => url.endsWith('/tlds'))).toHaveLength(3);
    expect(calls.filter((url) => url.endsWith('/tlds/pricing'))).toHaveLength(3);
    expect(calls.some((url) => url.includes('/order/pricing/domains/'))).toBe(false);
  });

  it('finds checkout extensions beyond the first 100 supplier TLDs', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    const tlds = Array.from({ length: 105 }, (_, index) => 'ext' + String.fromCharCode(97 + Math.floor(index / 676), 97 + Math.floor(index / 26) % 26, 97 + index % 26));
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/tlds')) return new Response(JSON.stringify(tlds), { status: 200 });
      if (url.endsWith('/tlds/pricing')) return new Response(JSON.stringify(tlds.map((tld) => ({
        tld, currencyCode: 'NGN', years: [1], registrationPrice: 5000,
        renewalPrice: 5500, transferPrice: 4500,
      }))), { status: 200 });
      throw new Error('Unexpected individual pricing endpoint: ' + url);
    }));

    const result = await getWhoGoHostTldPricingForExtension('extaea');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.tld).toBe('.extaea');
    expect(result.data.prices.register).toBe(5000);
    expect(calls.filter((url) => url.endsWith('/tlds'))).toHaveLength(2);
    expect(calls.filter((url) => url.endsWith('/tlds/pricing'))).toHaveLength(2);
    expect(calls.some((url) => url.includes('/order/pricing/domains/'))).toBe(false);
  });

  it('returns the requested full TLD catalogue page from the supported bulk endpoint', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/tlds')) {
        return new Response(JSON.stringify(['com', 'com.ng']), { status: 200 });
      }
      if (url.endsWith('/tlds/pricing')) {
        return new Response(JSON.stringify([
          { tld: 'com', currencyCode: 'NGN', years: [1], registrationPrice: 14999, renewalPrice: 14999, transferPrice: 14999 },
          { tld: 'com.ng', currencyCode: 'NGN', years: [1], registrationPrice: 3000, renewalPrice: 3000, transferPrice: 3000 },
        ]), { status: 200 });
      }
      throw new Error('Unexpected individual pricing endpoint: ' + url);
    }));

    const result = await getWhoGoHostTldPricingCatalogue({ offset: 0, limit: 100 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.rows).toHaveLength(2);
    expect(result.data.rows.find((row) => row.tld === '.com')?.prices.register).toBe(14999);
    expect(result.data.rows.find((row) => row.tld === '.com.ng')?.prices.register).toBe(3000);
    expect(result.data.complete).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls.some((url) => url.includes('/order/pricing/domains/'))).toBe(false);
  });
});

describe('WhoGoHost domain registration safety', () => {
  it('confirms a successful registration with the registrar sync endpoint before returning success', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/order/domains/register')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      if (url.endsWith('/domains/example.com/sync')) {
        return new Response(JSON.stringify({ active: true, expirydate: '2027-12-13' }), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    }));

    const result = await whogohostProvider.registerDomain(input);
    expect(result).toEqual({ ok: true, data: { externalId: 'example.com', expiresAt: '2027-12-13T00:00:00.000Z' } });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('/domains/example.com/sync');
  });

  it('rejects HTTP 200 registrar error payloads instead of marking the domain active', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ success: false, message: 'Insufficient reseller balance' }), { status: 200 }));
    vi.stubGlobal('fetch', fetcher);

    const result = await whogohostProvider.registerDomain(input);
    expect(result.ok).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not turn an ambiguous registration network failure into a retryable provider failure', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('connection reset'); }));

    await expect(whogohostProvider.registerDomain(input)).rejects.toThrow('connection reset');
  });

  it('requires a confirmed active domain after the registrar accepts the order', async () => {
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_API_BASE_URL', 'https://reseller.example.test/api');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/order/domains/register')) return new Response(JSON.stringify({ result: 'success' }), { status: 200 });
      return new Response(JSON.stringify({ active: false }), { status: 200 });
    }));

    await expect(whogohostProvider.registerDomain(input)).rejects.toThrow('has not confirmed the domain as active');
  });
});
