import { describe, expect, it, vi } from 'vitest';
import { checkDomainAvailability } from '../../lib/domains/rdap';

describe('independent RDAP domain availability', () => {
  it('rejects malformed names without making a registry request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const result = await checkDomainAvailability('-invalid-.com', fetcher);
    expect(result.status).toBe('inconclusive');
    expect(result.available).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('uses NiRA RDAP for .ng names and treats a registry 404 as an available signal', async () => {
    const fetcher: typeof fetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://rdap.nic.net.ng/domain/example.ng');
      return new Response('Not found', { status: 404 });
    });
    await expect(checkDomainAvailability('Example.NG', fetcher)).resolves.toMatchObject({
      status: 'available',
      available: true,
      source: 'rdap',
    });
  });

  it('uses NiRA RDAP for .com.ng names and identifies registered domains', async () => {
    const fetcher: typeof fetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://rdap.nic.net.ng/domain/example.com.ng');
      return new Response(JSON.stringify({ objectClassName: 'domain', ldhName: 'EXAMPLE.COM.NG' }), { status: 200 });
    });
    await expect(checkDomainAvailability('example.com.ng', fetcher)).resolves.toMatchObject({
      status: 'taken',
      available: false,
      source: 'rdap',
    });
  });

  it('uses the RDAP bootstrap service for supported generic TLDs', async () => {
    const fetcher: typeof fetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://rdap.org/domain/example.com');
      return new Response('Not found', { status: 404 });
    });
    await expect(checkDomainAvailability('example.com', fetcher)).resolves.toMatchObject({
      status: 'available',
      available: true,
    });
  });

  it('fails closed for unsupported TLDs and registry errors', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(checkDomainAvailability('example.edu', fetcher)).resolves.toMatchObject({
      status: 'inconclusive',
      available: null,
    });
    expect(fetcher).not.toHaveBeenCalled();

    const failingFetcher: typeof fetch = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    await expect(checkDomainAvailability('example.com', failingFetcher)).resolves.toMatchObject({
      status: 'inconclusive',
      available: null,
    });
  });
});
