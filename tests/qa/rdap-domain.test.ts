import { describe, expect, it, vi } from 'vitest';
import { queryRdapDomain, resolveRdapBaseUrl } from '../../lib/domains/rdap';

describe('RDAP domain availability', () => {
  const bootstrap: import('../../lib/domains/rdap').Bootstrap = {
    services: [
      [['com'], ['https://rdap.verisign.com/com/v1/']],
      [['ng'], ['https://rdap.nic.net.ng/']],
      [['ke'], ['https://rdap.kenic.or.ke/']],
      [['ca'], ['https://rdap.ca.fury.ca/']],
    ],
  };

  it('resolves international and Nigerian registry endpoints from IANA bootstrap data', () => {
    expect(resolveRdapBaseUrl('example.com', bootstrap)).toBe('https://rdap.verisign.com/com/v1/');
    expect(resolveRdapBaseUrl('mybusiness.com.ng', bootstrap)).toBe('https://rdap.nic.net.ng/');
    expect(resolveRdapBaseUrl('example.ke', bootstrap)).toBe('https://rdap.kenic.or.ke/');
    expect(resolveRdapBaseUrl('example.ca', bootstrap)).toBe('https://rdap.ca.fury.ca/');
    expect(resolveRdapBaseUrl('example.unknown', bootstrap)).toBeNull();
  });

  it('allows an exact fully-qualified domain to be checked independently of the priced catalogue', async () => {
    const { domainCandidates } = await import('../../lib/domains/domain-candidates');
    expect(domainCandidates('example.xyz', ['.com', '.ng'])).toEqual(['example.xyz']);
    expect(domainCandidates('example.co.uk', ['.com', '.ng'])).toEqual(['example.co.uk']);
    expect(domainCandidates('example', ['.com', '.ng'])).toContain('example.com');
    expect(domainCandidates('bad..com', ['.com'])).toBeNull();
  });

  it('uses the longest matching suffix when bootstrap entries overlap', () => {
    const overlapping: import('../../lib/domains/rdap').Bootstrap = {
      services: [
        [['ng'], ['https://rdap.nic.net.ng/']],
        [['com.ng'], ['https://special.registry.test/rdap/']],
      ],
    };
    expect(resolveRdapBaseUrl('example.com.ng', overlapping)).toBe('https://special.registry.test/rdap/');
  });

  it('prefers HTTPS but supports a registry that publishes only HTTP', () => {
    const httpOnly = { services: [[['test'], ['http://rdap.registry.test/']]] } satisfies import('../../lib/domains/rdap').Bootstrap;
    expect(resolveRdapBaseUrl('example.test', httpOnly)).toBe('http://rdap.registry.test/');
    const both = { services: [[['test'], ['http://rdap.registry.test/', 'https://secure.registry.test/']]] } satisfies import('../../lib/domains/rdap').Bootstrap;
    expect(resolveRdapBaseUrl('example.test', both)).toBe('https://secure.registry.test/');
  });

  it('treats an authoritative 404 as available', async () => {
    const fetcher: typeof fetch = async (input) => {
      expect(String(input)).toBe('https://rdap.nic.net.ng/domain/example.com.ng');
      return new Response('', { status: 404 });
    };
    await expect(queryRdapDomain('example.com.ng', 'https://rdap.nic.net.ng/', fetcher))
      .resolves.toEqual({ status: 'available', source: 'rdap' });
  });

  it('retries a transient registry gateway failure without weakening availability checks', async () => {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls += 1;
      return calls === 1
        ? new Response('', { status: 502 })
        : new Response('', { status: 404 });
    };
    await expect(queryRdapDomain('example.com.ng', 'https://rdap.nic.net.ng/', fetcher))
      .resolves.toEqual({ status: 'available', source: 'rdap' });
    expect(calls).toBe(2);

    let failedCalls = 0;
    const stillUnavailable: typeof fetch = async () => {
      failedCalls += 1;
      return new Response('', { status: 502 });
    };
    expect((await queryRdapDomain('example.com.ng', 'https://rdap.nic.net.ng/', stillUnavailable)).status).toBe('indeterminate');
    expect(failedCalls).toBe(2);
  });

  it('treats a valid domain object as registered', async () => {
    const fetcher: typeof fetch = async () => new Response(JSON.stringify({
      objectClassName: 'domain',
      ldhName: 'EXAMPLE.COM',
    }), { status: 200, headers: { 'content-type': 'application/rdap+json' } });
    await expect(queryRdapDomain('example.com', 'https://rdap.verisign.com/com/v1/', fetcher))
      .resolves.toEqual({ status: 'registered', source: 'rdap' });
  });

  it('follows registry redirects and still fails closed on inconclusive responses', async () => {
    let redirectMode: RequestRedirect | undefined;
    const redirectedFetch: typeof fetch = async (_input, init) => {
      redirectMode = init?.redirect as RequestRedirect | undefined;
      return new Response('', { status: 404 });
    };
    await expect(queryRdapDomain('example.com', 'https://rdap.verisign.com/com/v1/', redirectedFetch))
      .resolves.toEqual({ status: 'available', source: 'rdap' });
    expect(redirectMode).toBe('follow');

    for (const status of [400, 429, 500, 503]) {
      const fetcher: typeof fetch = async () => new Response('', { status });
      const result = await queryRdapDomain('example.com', 'https://rdap.verisign.com/com/v1/', fetcher);
      expect(result.status).toBe('indeterminate');
    }
    const malformed: typeof fetch = async () => new Response(JSON.stringify({ errorCode: 404 }), { status: 200 });
    expect((await queryRdapDomain('example.com', 'https://rdap.verisign.com/com/v1/', malformed)).status).toBe('indeterminate');
  });

  it('rejects invalid domain input and unsupported endpoint protocols', async () => {
    const fetcher: typeof fetch = async () => { throw new Error('must not be called'); };
    expect((await queryRdapDomain('-bad.example', 'https://rdap.example/', fetcher)).status).toBe('indeterminate');
    expect((await queryRdapDomain('good.example', 'ftp://rdap.example/', fetcher)).status).toBe('indeterminate');
  });
});

describe('RDAP lookup integration', () => {
  it('loads IANA bootstrap data and then queries the selected registry', async () => {
    vi.resetModules();
    const { lookupDomainAvailability } = await import('../../lib/domains/rdap');
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://data.iana.org/rdap/dns.json') {
        return new Response(JSON.stringify({
          services: [[['com'], ['https://rdap.verisign.com/com/v1/']]],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      expect(url).toBe('https://rdap.verisign.com/com/v1/domain/example.com');
      return new Response('', { status: 404 });
    };
    await expect(lookupDomainAvailability('example.com', fetcher))
      .resolves.toEqual({ status: 'available', source: 'rdap' });
  });

  it('uses the Nigerian registry fallback when a successful bootstrap omits .ng', async () => {
    vi.resetModules();
    const { lookupDomainAvailability } = await import('../../lib/domains/rdap');
    const fetcher: typeof fetch = async (input) => {
      const url = String(input);
      if (url === 'https://data.iana.org/rdap/dns.json') {
        return new Response(JSON.stringify({ services: [] }), { status: 200 });
      }
      expect(url).toBe('https://rdap.nic.net.ng/domain/example.com.ng');
      return new Response(JSON.stringify({ objectClassName: 'domain', ldhName: 'EXAMPLE.COM.NG' }), { status: 200 });
    };
    await expect(lookupDomainAvailability('example.com.ng', fetcher))
      .resolves.toEqual({ status: 'registered', source: 'rdap' });
  });

  it('fails closed when IANA bootstrap retrieval fails', async () => {
    vi.resetModules();
    const { lookupDomainAvailability } = await import('../../lib/domains/rdap');
    const fetcher: typeof fetch = async () => new Response('', { status: 503 });
    const result = await lookupDomainAvailability('example.com', fetcher);
    expect(result.status).toBe('indeterminate');
  });
});
