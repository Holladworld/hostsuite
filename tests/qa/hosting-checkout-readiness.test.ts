import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyHostingProductPlan } from '../../lib/billing/checkout-validation';

const previous = {
  host: process.env.TRUEHOST_WHM_HOST,
  username: process.env.TRUEHOST_WHM_USERNAME,
  token: process.env.TRUEHOST_WHM_API_TOKEN,
};

function whmResponse(data: unknown): Response {
  return new Response(JSON.stringify({ metadata: { result: 1 }, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const productMetadata = {
  providerPlans: { truehost: 'vozwomyd_Premium Webhosting' },
  resources: {
    diskGb: 1,
    bandwidthGb: 10,
    ftpAccounts: 5,
    emailAccounts: 5,
    databases: 5,
    subdomains: 5,
    addonDomains: 0,
  },
};

describe('self-service hosting checkout readiness', () => {
  afterEach(() => {
    if (previous.host === undefined) delete process.env.TRUEHOST_WHM_HOST;
    else process.env.TRUEHOST_WHM_HOST = previous.host;
    if (previous.username === undefined) delete process.env.TRUEHOST_WHM_USERNAME;
    else process.env.TRUEHOST_WHM_USERNAME = previous.username;
    if (previous.token === undefined) delete process.env.TRUEHOST_WHM_API_TOKEN;
    else process.env.TRUEHOST_WHM_API_TOKEN = previous.token;
    vi.unstubAllGlobals();
  });

  it('requires the mapped WHM package and all advertised resource limits to match', async () => {
    process.env.TRUEHOST_WHM_HOST = 'das128.truehost.cloud';
    process.env.TRUEHOST_WHM_USERNAME = 'reseller_user';
    process.env.TRUEHOST_WHM_API_TOKEN = 'test-token';

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/listpkgs')) {
        return whmResponse({ pkg: ['vozwomyd_Premium Webhosting'] });
      }
      if (url.pathname.endsWith('/getpkginfo')) {
        return whmResponse({ pkg: {
          QUOTA: 1024,
          BWLIMIT: 10240,
          MAXFTP: 5,
          MAXPOP: 5,
          MAXSQL: 5,
          MAXSUB: 5,
          MAXADDON: 0,
        } });
      }
      throw new Error(`Unexpected WHM endpoint: ${url.pathname}`);
    }));

    await expect(verifyHostingProductPlan('truehost', productMetadata)).resolves.toBe(true);
  });

  it('fails closed when the mapped package is absent from WHM', async () => {
    process.env.TRUEHOST_WHM_HOST = 'das128.truehost.cloud';
    process.env.TRUEHOST_WHM_USERNAME = 'reseller_user';
    process.env.TRUEHOST_WHM_API_TOKEN = 'test-token';

    vi.stubGlobal('fetch', vi.fn(async () => whmResponse({ pkg: ['another-package'] })));

    await expect(verifyHostingProductPlan('truehost', productMetadata)).resolves.toBe(false);
  });

  it('fails closed when the live package is below an advertised limit', async () => {
    process.env.TRUEHOST_WHM_HOST = 'das128.truehost.cloud';
    process.env.TRUEHOST_WHM_USERNAME = 'reseller_user';
    process.env.TRUEHOST_WHM_API_TOKEN = 'test-token';

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/listpkgs')) {
        return whmResponse({ pkg: ['vozwomyd_Premium Webhosting'] });
      }
      return whmResponse({ pkg: {
        QUOTA: 512,
        BWLIMIT: 10240,
        MAXFTP: 5,
        MAXPOP: 5,
        MAXSQL: 5,
        MAXSUB: 5,
        MAXADDON: 0,
      } });
    }));

    await expect(verifyHostingProductPlan('truehost', productMetadata)).resolves.toBe(false);
  });
});
