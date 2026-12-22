import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUptimeRobotMonitor,
  getUptimeRobotMonitor,
  getUptimeRobotConfig,
  listUptimeRobotIncidents,
  listUptimeRobotMonitors,
  validatePublicMonitorUrl,
  verifyUptimeRobotConnection,
} from '../../lib/providers/uptimerobot';

const originalKey = process.env.UPTIMEROBOT_API_KEY;
const originalOperationsEmail = process.env.UPTIMEROBOT_OPERATIONS_EMAIL;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  if (originalKey === undefined) delete process.env.UPTIMEROBOT_API_KEY;
  else process.env.UPTIMEROBOT_API_KEY = originalKey;
  if (originalOperationsEmail === undefined) delete process.env.UPTIMEROBOT_OPERATIONS_EMAIL;
  else process.env.UPTIMEROBOT_OPERATIONS_EMAIL = originalOperationsEmail;
  vi.unstubAllGlobals();
});

describe('UptimeRobot configuration and URL safety', () => {
  it('requires a server-side API key', () => {
    delete process.env.UPTIMEROBOT_API_KEY;
    expect(getUptimeRobotConfig()).toBeNull();
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    expect(getUptimeRobotConfig()).toEqual({ apiKey: 'server-only-key', operationsEmail: 'alerts@vobels.com.ng' });
  });

  it('accepts public HTTP and HTTPS websites', () => {
    expect(validatePublicMonitorUrl('https://example.com/health#status')).toBe('https://example.com/health');
    expect(validatePublicMonitorUrl('http://www.example.com')).toBe('http://www.example.com/');
  });

  it.each([
    'file:///etc/passwd',
    'https://localhost',
    'https://service.local',
    'http://127.0.0.1',
    'http://10.0.0.5',
    'http://192.168.1.2',
    'http://172.16.0.1',
    'http://169.254.10.2',
    'https://user:pass@example.com',
  ])('rejects unsafe monitoring URL %s', (url) => {
    expect(() => validatePublicMonitorUrl(url)).toThrow();
  });
});

describe('UptimeRobot API client', () => {
  it('creates an HTTP monitor using a server-side bearer token and account default alert contact', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer server-only-key');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        type: 'HTTP',
        url: 'https://example.com/',
        interval: 300,
        timeout: 30,
      });
      return jsonResponse({ data: { id: 987, friendlyName: 'HostSuite · example.com', url: 'https://example.com/', status: 'STARTED' } }, 201);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(createUptimeRobotMonitor({ websiteUrl: 'https://example.com', friendlyName: 'HostSuite · example.com' }))
      .resolves.toMatchObject({ id: '987', status: 'STARTED', url: 'https://example.com/' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('verifies the account connection before allowing monitoring checkout', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(new URL(String(input)).pathname).toBe('/monitors');
      return jsonResponse({ data: { id: 123 } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(verifyUptimeRobotConnection()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('lists monitors in one bounded account request', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/monitors');
      expect(url.searchParams.get('limit')).toBe('100');
      return jsonResponse({ data: { items: [{ id: 987, friendlyName: 'HostSuite · example.com', url: 'https://example.com/', status: 'UP' }] } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(listUptimeRobotMonitors()).resolves.toMatchObject([{ id: '987', status: 'UP' }]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('reads monitor status and incident history by monitor ID', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/monitors/987')) {
        return jsonResponse({ data: { id: 987, friendlyName: 'HostSuite · example.com', url: 'https://example.com/', status: 'UP', uptimeRatio: 99.9 } });
      }
      if (url.pathname.endsWith('/incidents')) {
        expect(url.searchParams.get('monitor_id')).toBe('987');
        return jsonResponse({ data: { items: [{ id: 1, status: 'RESOLVED' }] } });
      }
      return jsonResponse({ message: 'not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(getUptimeRobotMonitor('987')).resolves.toMatchObject({ id: '987', status: 'UP', uptimeRatio: 99.9 });
    await expect(listUptimeRobotIncidents('987')).resolves.toEqual([{ id: 1, status: 'RESOLVED' }]);
  });

  it('fails closed when no API key is configured', async () => {
    delete process.env.UPTIMEROBOT_API_KEY;
    await expect(getUptimeRobotMonitor('987')).rejects.toThrow('UPTIMEROBOT_NOT_CONFIGURED');
  });
});
