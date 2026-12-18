import { afterEach, describe, expect, it, vi } from 'vitest';
import { getHostingProviderStatus } from '../../lib/providers/registry';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('hosting provider registry', () => {
  it('fails closed when no hosting provider is selected', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'unconfigured');

    const status = getHostingProviderStatus();

    expect(status.mode).toBe('unconfigured');
    expect(status.configured).toBe(false);
    expect(status.configurationSatisfiedCapabilities).toEqual([]);
  });

  it('treats an empty provider setting as unconfigured', () => {
    vi.stubEnv('HOSTING_PROVIDER', '');

    const status = getHostingProviderStatus();

    expect(status.mode).toBe('unconfigured');
    expect(status.configured).toBe(false);
    expect(status.configurationSatisfiedCapabilities).toEqual([]);
  });

  it('identifies mock mode explicitly rather than presenting it as a live provider', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'mock');

    const status = getHostingProviderStatus();

    expect(status.mode).toBe('mock');
    expect(status.configured).toBe(true);
    expect(status.configurationSatisfiedCapabilities).toEqual(status.supportedCapabilities);
  });

  it('keeps registrar registration ready without the unsupported WhoGoHost availability route', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'whogohost');
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_DOMAIN_AVAILABILITY_PATH', '');

    const status = getHostingProviderStatus();

    expect(status.mode).toBe('live');
    expect(status.configured).toBe(true);
    expect(status.supportedCapabilities).toContain('domain.register');
    expect(status.configurationSatisfiedCapabilities).toContain('domain.register');
    expect(status.supportedCapabilities).not.toContain('domain.search');
    expect(status.configurationSatisfiedCapabilities).not.toContain('domain.search');
  });

  it('reports every supported registrar capability ready when credentials exist', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'whogohost');
    vi.stubEnv('WHOGOHOST_API_EMAIL', 'reseller@example.test');
    vi.stubEnv('WHOGOHOST_API_KEY', 'test-key');
    vi.stubEnv('WHOGOHOST_DOMAIN_AVAILABILITY_PATH', '');

    const status = getHostingProviderStatus();

    expect(status.mode).toBe('live');
    expect(status.configured).toBe(true);
    expect(status.configurationSatisfiedCapabilities).toEqual(status.supportedCapabilities);
  });

  it('does not report a live provider configured when credentials are missing', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'whogohost');
    vi.stubEnv('WHOGOHOST_API_EMAIL', '');
    vi.stubEnv('WHOGOHOST_API_KEY', '');
    vi.stubEnv('WHOGOHOST_DOMAIN_AVAILABILITY_PATH', '/domains/{domain}/availability');

    const status = getHostingProviderStatus();

    expect(status.configured).toBe(false);
    expect(status.configurationSatisfiedCapabilities).toEqual([]);
  });

  it('rejects unknown provider names instead of silently treating them as unconfigured', () => {
    vi.stubEnv('HOSTING_PROVIDER', 'unknown-provider');

    expect(() => getHostingProviderStatus()).toThrow('Unknown hosting provider');
  });
});
