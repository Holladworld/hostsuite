import { describe, expect, it } from 'vitest';
import {
  createTruehostCpanelSession,
  createTruehostHostingAccount,
  fetchTruehostPackages,
  type TruehostWhmConfig,
} from '../../lib/providers/truehost-whm';

const config: TruehostWhmConfig = {
  host: 'das128.truehost.cloud',
  username: 'reseller_user',
  token: 'test-token',
};

function whmResponse(data: unknown): Response {
  return new Response(JSON.stringify({ metadata: { result: 1 }, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Truehost WHM adapter', () => {
  it('parses package names and package objects from listpkgs', async () => {
    const fetcher: typeof fetch = async () => whmResponse({ pkg: ['premium', 'pro', 'premium'] });
    await expect(fetchTruehostPackages(config, fetcher)).resolves.toEqual(['premium', 'pro']);

    const objects: typeof fetch = async () => whmResponse({ pkg: [{ name: 'premium' }, { package: 'deluxe' }] });
    await expect(fetchTruehostPackages(config, objects)).resolves.toEqual(['premium', 'deluxe']);
  });

  it('creates accounts only for a mapped package and never sends a password in the URL', async () => {
    const urls: URL[] = [];
    const fetcher: typeof fetch = async (input) => {
      const url = new URL(String(input));
      urls.push(url);
      if (url.pathname.endsWith('/listpkgs')) return whmResponse({ pkg: ['premium'] });
      if (url.pathname.endsWith('/createacct')) return whmResponse({ user: 'hsclient1234' });
      throw new Error('Unexpected WHM endpoint');
    };

    const result = await createTruehostHostingAccount(config, {
      domain: 'client-example.com',
      planRef: 'premium',
      email: 'owner@example.com',
    }, fetcher);

    expect(result.username).toBe('hsclient1234');
    expect(urls).toHaveLength(2);
    expect(urls[1].searchParams.get('plan')).toBe('premium');
    expect(urls[1].searchParams.get('domain')).toBe('client-example.com');
    expect(urls[1].searchParams.get('contactemail')).toBe('owner@example.com');
    expect(urls[1].searchParams.has('password')).toBe(false);
  });

  it('does not call createacct if the selected package is missing', async () => {
    const paths: string[] = [];
    const fetcher: typeof fetch = async (input) => {
      paths.push(new URL(String(input)).pathname);
      return whmResponse({ pkg: ['premium'] });
    };
    await expect(createTruehostHostingAccount(config, {
      domain: 'client-example.com',
      planRef: 'missing',
    }, fetcher)).rejects.toThrow('selected hosting package is not present');
    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain('/listpkgs');
  });

  it('rejects WHM permission errors, redirects, unsuccessful payloads, and malformed JSON', async () => {
    for (const status of [401, 403]) {
      const denied: typeof fetch = async () => new Response('', { status });
      await expect(fetchTruehostPackages(config, denied)).rejects.toThrow('rejected the API token');
    }
    const redirect: typeof fetch = async () => new Response('', { status: 302, headers: { location: 'https://elsewhere.test/' } });
    await expect(fetchTruehostPackages(config, redirect)).rejects.toThrow('redirected');

    const rejected: typeof fetch = async () => new Response(JSON.stringify({
      metadata: { result: 0, reason: 'Permission denied' },
      data: {},
    }), { status: 200 });
    await expect(fetchTruehostPackages(config, rejected)).rejects.toThrow('Permission denied');

    const malformed: typeof fetch = async () => new Response('not-json', { status: 200 });
    await expect(fetchTruehostPackages(config, malformed)).rejects.toThrow('invalid JSON');
  });

  it('accepts only a cPanel SSO URL on the configured HTTPS host and port', async () => {
    const good: typeof fetch = async () => whmResponse({
      url: 'https://das128.truehost.cloud:2083/login/?session=short-lived',
    });
    await expect(createTruehostCpanelSession(config, 'hsclient', good))
      .resolves.toBe('https://das128.truehost.cloud:2083/login/?session=short-lived');

    const bad: typeof fetch = async () => whmResponse({
      url: 'https://attacker.example:2083/login/?session=bad',
    });
    await expect(createTruehostCpanelSession(config, 'hsclient', bad))
      .rejects.toThrow('unexpected cPanel login destination');
  });
});
