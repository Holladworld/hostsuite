import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUptimeRobotMonitor,
  ensureUptimeRobotEmailAlertContact,
  ensureUptimeRobotWebhookIntegration,
  getUptimeRobotConfig,
  getUptimeRobotWebhookConfig,
  listUptimeRobotMonitors,
  validatePublicMonitorUrl,
  verifyUptimeRobotConnection,
} from '../../lib/providers/uptimerobot';

const originalKey = process.env.UPTIMEROBOT_API_KEY;
const originalOperationsEmail = process.env.UPTIMEROBOT_OPERATIONS_EMAIL;
const originalWebhookSecret = process.env.UPTIMEROBOT_WEBHOOK_SECRET;
const originalWebhookUrl = process.env.UPTIMEROBOT_WEBHOOK_URL;

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  if (originalKey === undefined) delete process.env.UPTIMEROBOT_API_KEY;
  else process.env.UPTIMEROBOT_API_KEY = originalKey;
  if (originalOperationsEmail === undefined) delete process.env.UPTIMEROBOT_OPERATIONS_EMAIL;
  else process.env.UPTIMEROBOT_OPERATIONS_EMAIL = originalOperationsEmail;
  if (originalWebhookSecret === undefined) delete process.env.UPTIMEROBOT_WEBHOOK_SECRET;
  else process.env.UPTIMEROBOT_WEBHOOK_SECRET = originalWebhookSecret;
  if (originalWebhookUrl === undefined) delete process.env.UPTIMEROBOT_WEBHOOK_URL;
  else process.env.UPTIMEROBOT_WEBHOOK_URL = originalWebhookUrl;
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

  it('requires a strong webhook secret and an HTTPS webhook URL', () => {
    process.env.UPTIMEROBOT_WEBHOOK_SECRET = 'short';
    process.env.UPTIMEROBOT_WEBHOOK_URL = 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot';
    expect(getUptimeRobotWebhookConfig()).toBeNull();
    process.env.UPTIMEROBOT_WEBHOOK_SECRET = 's'.repeat(40);
    expect(getUptimeRobotWebhookConfig()).toEqual({
      secret: 's'.repeat(40),
      url: 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot',
    });
    process.env.UPTIMEROBOT_WEBHOOK_URL = 'http://hostsuite.vobels.com.ng/api/webhooks/uptimerobot';
    expect(getUptimeRobotWebhookConfig()).toBeNull();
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
    'http://100.64.0.1',
    'http://198.18.0.1',
    'http://203.0.113.10',
    'http://[::1]',
    'https://user:pass@example.com',
  ])('rejects unsafe monitoring URL %s', (url) => {
    expect(() => validatePublicMonitorUrl(url)).toThrow();
  });
});

describe('UptimeRobot API client', () => {
  it('creates an HTTP monitor with customer and operations alert contacts', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer server-only-key');
      expect((init?.headers as Record<string, string>)['x-uptimerobot-client']).toBe('HostSuite');
      expect((init?.headers as Record<string, string>)['x-uptimerobot-command']).toBe('createMonitor');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        type: 'HTTP',
        url: 'https://example.com/',
        interval: 300,
        timeout: 30,
        assignedAlertContacts: [
          { alertContactId: 123, threshold: 0, recurrence: 0 },
          { alertContactId: 456, threshold: 0, recurrence: 0 },
        ],
      });
      return jsonResponse({ data: { id: 987, friendlyName: 'HostSuite · example.com', url: 'https://example.com/', status: 'STARTED' } }, 201);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(createUptimeRobotMonitor({ websiteUrl: 'https://example.com', friendlyName: 'HostSuite · example.com', alertContactIds: [123, 456] }))
      .resolves.toMatchObject({ id: '987', status: 'STARTED', url: 'https://example.com/' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('verifies the account connection before allowing monitoring checkout', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    process.env.UPTIMEROBOT_WEBHOOK_SECRET = 's'.repeat(40);
    process.env.UPTIMEROBOT_WEBHOOK_URL = 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/monitors')) return jsonResponse({ data: { id: 123 } });
      if (url.pathname.endsWith('/alert-contacts')) return jsonResponse({ data: [{ id: 123, type: 'Email', value: 'alerts@vobels.com.ng', status: 2 }] });
      if (url.pathname.endsWith('/integrations') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({
          type: 'Webhook',
          data: {
            urlToNotify: 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot',
            sendAsJSON: true,
            enableNotificationsFor: 'UpAndDown',
          },
        });
        expect(body.data.customHeaders.Authorization).toBe('Bearer ' + 's'.repeat(40));
        return jsonResponse({ data: { id: 555 } }, 201);
      }
      if (url.pathname.endsWith('/integrations')) return jsonResponse({ data: { items: [] } });
      return jsonResponse({ message: 'not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(verifyUptimeRobotConnection()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('repairs the complete payload on an existing webhook integration', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    process.env.UPTIMEROBOT_WEBHOOK_SECRET = 's'.repeat(40);
    process.env.UPTIMEROBOT_WEBHOOK_URL = 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/integrations') && !init?.method) {
        return jsonResponse({ data: { items: [{ id: 555, type: 'Webhook', data: { urlToNotify: 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot' } }] } });
      }
      if (url.pathname.endsWith('/integrations/555') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        expect(body.data).toMatchObject({
          friendlyName: 'HostSuite monitoring events',
          urlToNotify: 'https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot',
          sendAsJSON: true,
          sendAsQueryString: false,
          sendAsPostParameters: false,
          enableNotificationsFor: 'UpAndDown',
        });
        expect(body.data.postValue).toContain('*monitorID*');
        expect(body.data.customHeaders.Authorization).toBe('Bearer ' + 's'.repeat(40));
        return jsonResponse({ data: { id: 555 } });
      }
      return jsonResponse({ message: 'not found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(ensureUptimeRobotWebhookIntegration()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('lists monitors in one bounded account request', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      expect(url.pathname).toMatch(/\/v3\/monitors$/);
      expect(url.searchParams.get('limit')).toBe('100');
      return jsonResponse({ data: { items: [{
        id: 987,
        friendlyName: 'HostSuite · example.com',
        url: 'https://example.com/',
        status: 2,
        currentStateDuration: 3600,
        lastDayUptimes: { histogram: [{ uptime: 100 }, { uptime: 99.5 }] },
        lastIncident: { id: 'inc-1', status: 'RESOLVED', reason: 'Connection timeout', startedAt: '2026-12-22T08:00:00Z', duration: 120 },
      }] } });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(listUptimeRobotMonitors()).resolves.toMatchObject([{
      id: '987',
      status: 'UP',
      currentStateDuration: 3600,
      uptimeRatio: 99.75,
      lastIncident: { id: 'inc-1', status: 'RESOLVED', reason: 'Connection timeout' },
    }]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('creates a verified-email alert contact when the customer has none', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/alert-contacts') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({ type: 'Email', enableNotificationsFor: 3, value: 'client@example.com' });
        return jsonResponse({ data: { id: 222, type: 'Email', value: 'client@example.com', status: 0 } }, 201);
      }
      return jsonResponse({ data: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(ensureUptimeRobotEmailAlertContact('Client@example.com')).resolves.toMatchObject({
      id: 222,
      type: 'Email',
      value: 'client@example.com',
      status: 'pending',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reuses an existing active email alert contact', async () => {
    process.env.UPTIMEROBOT_API_KEY = 'server-only-key';
    process.env.UPTIMEROBOT_OPERATIONS_EMAIL = 'alerts@vobels.com.ng';
    const fetchMock = vi.fn(async () => jsonResponse({ data: [{ id: 333, type: 'Email', value: 'client@example.com', status: 2 }] }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(ensureUptimeRobotEmailAlertContact('client@example.com')).resolves.toMatchObject({ id: 333, status: 'active' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });


  it('fails closed when no API key is configured', async () => {
    delete process.env.UPTIMEROBOT_API_KEY;
    await expect(listUptimeRobotMonitors()).rejects.toThrow('UPTIMEROBOT_NOT_CONFIGURED');
  });
});
