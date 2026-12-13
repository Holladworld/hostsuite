import { describe, expect, it } from 'vitest';
import {
  buildTruehostAccountSummaryUrl,
  getTruehostWhmConfig,
  parseTruehostAccountSummary,
  fetchTruehostAccountSummary,
  fetchTruehostPackages,
  createTruehostHostingAccount,
  createTruehostCpanelSession,
} from '../../lib/providers/truehost-whm';

describe('Truehost WHM read-only connection helpers', () => {
  it('requires a hostname, reseller username and token', () => {
    expect(getTruehostWhmConfig({
      TRUEHOST_WHM_HOST: 'server.example.test',
      TRUEHOST_WHM_USERNAME: 'reseller',
      TRUEHOST_WHM_API_TOKEN: 'token',
    } as unknown as NodeJS.ProcessEnv)).toEqual({
      host: 'server.example.test',
      username: 'reseller',
      token: 'token',
    });

    expect(getTruehostWhmConfig({
      TRUEHOST_WHM_HOST: 'server.example.test',
      TRUEHOST_WHM_USERNAME: 'reseller',
    } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it('rejects URL paths, ports and schemes in the configured hostname', () => {
    for (const host of [
      'https://server.example.test',
      'server.example.test:2087',
      'server.example.test/whm',
      'server.example.test?x=1',
    ]) {
      expect(getTruehostWhmConfig({
        TRUEHOST_WHM_HOST: host,
        TRUEHOST_WHM_USERNAME: 'reseller',
        TRUEHOST_WHM_API_TOKEN: 'token',
      } as unknown as NodeJS.ProcessEnv)).toBeNull();
    }
  });

  it('builds the secure WHM API endpoint with encoded query values', () => {
    const url = new URL(buildTruehostAccountSummaryUrl('server.example.test', 'reseller user'));
    expect(url.protocol).toBe('https:');
    expect(url.port).toBe('2087');
    expect(url.pathname).toBe('/json-api/accountsummary');
    expect(url.searchParams.get('api.version')).toBe('1');
    expect(url.searchParams.get('user')).toBe('reseller user');
  });

  it('parses a successful account summary without exposing raw provider payloads', () => {
    expect(parseTruehostAccountSummary({
      metadata: { result: 1, reason: 'OK' },
      data: {
        acct: [{
          user: 'reseller',
          domain: 'vobels.com.ng',
          owner: 'root',
          plan: 'Bronze Reseller',
          ip: '192.0.2.10',
          email: 'admin@example.test',
          suspended: 0,
          diskused: '2G',
          disklimit: '30G',
          maxbw: 'unlimited',
        }],
      },
    })).toEqual({
      username: 'reseller',
      domain: 'vobels.com.ng',
      owner: 'root',
      plan: 'Bronze Reseller',
      ip: '192.0.2.10',
      email: 'admin@example.test',
      suspended: false,
      diskUsed: '2G',
      diskLimit: '30G',
      bandwidthLimit: 'unlimited',
    });
  });

  it('rejects WHM error responses and empty account summaries', () => {
    expect(() => parseTruehostAccountSummary({
      metadata: { result: 0, reason: 'Permission denied' },
      data: { acct: [] },
    })).toThrow('WHM did not confirm');
    expect(() => parseTruehostAccountSummary({
      metadata: { result: 1 },
      data: { acct: [] },
    })).toThrow('empty account summary');
  });

  it('uses manual redirects and refuses WHM redirects without following them', async () => {
    let requestRedirect: RequestRedirect | undefined;
    const fetcher: typeof fetch = async (_input, init) => {
      requestRedirect = init?.redirect;
      return new Response('Moved', { status: 302, headers: { Location: 'https://other.example.test/' } });
    };

    await expect(fetchTruehostAccountSummary({
      host: 'server.example.test',
      username: 'reseller',
      token: 'token',
    }, fetcher)).rejects.toThrow('WHM redirected the API request');
    expect(requestRedirect).toBe('manual');
  });
  it('lists only package names returned by the connected reseller WHM account', async () => {
    const fetcher: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/json-api/listpkgs');
      expect(url.searchParams.get('api.version')).toBe('1');
      expect(new Headers(init?.headers).get('Authorization')).toBe('whm reseller:token');
      expect(init?.redirect).toBe('manual');
      return new Response(JSON.stringify({
        metadata: { result: 1, reason: 'OK' },
        data: { pkg: ['Starter_5GB', 'Business_10GB'] },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    await expect(fetchTruehostPackages({ host: 'server.example.test', username: 'reseller', token: 'token' }, fetcher))
      .resolves.toEqual(['Starter_5GB', 'Business_10GB']);
  });

  it('validates the selected WHM package before creating a cPanel account', async () => {
    const calls: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname.endsWith('/listpkgs')) {
        return new Response(JSON.stringify({ metadata: { result: 1 }, data: { pkg: ['Starter_5GB'] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ metadata: { result: 1, reason: 'Account Creation Ok' }, data: { user: 'hsclient1234' } }), { status: 200 });
    };
    const result = await createTruehostHostingAccount(
      { host: 'server.example.test', username: 'reseller', token: 'token' },
      { domain: 'client.example', planRef: 'Starter_5GB', email: 'owner@example.test' },
      fetcher,
    );
    expect(calls).toEqual(['/json-api/listpkgs', '/json-api/createacct']);
    expect(result.username).toBe('hsclient1234');
  });

  it('refuses to create accounts against packages not present in WHM', async () => {
    const fetcher: typeof fetch = async () => new Response(JSON.stringify({
      metadata: { result: 1 }, data: { pkg: ['Starter_5GB'] },
    }), { status: 200 });
    await expect(createTruehostHostingAccount(
      { host: 'server.example.test', username: 'reseller', token: 'token' },
      { domain: 'client.example', planRef: 'Not_A_Real_Package' },
      fetcher,
    )).rejects.toThrow('not present in the connected Truehost WHM account');
  });

  it('returns only a validated HTTPS cPanel SSO destination on the WHM host', async () => {
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/json-api/create_user_session');
      expect(url.searchParams.get('service')).toBe('cpaneld');
      expect(url.searchParams.get('user')).toBe('clientuser');
      return new Response(JSON.stringify({
        metadata: { result: 1 },
        data: { url: 'https://server.example.test:2083/cpsess123/login/?session=clientuser:session' },
      }), { status: 200 });
    };
    await expect(createTruehostCpanelSession(
      { host: 'server.example.test', username: 'reseller', token: 'token' },
      'clientuser',
      fetcher,
    )).resolves.toContain('https://server.example.test:2083/');
  });


});