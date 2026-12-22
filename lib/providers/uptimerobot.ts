import { getCloudflareContext } from '@opennextjs/cloudflare';

const API_BASE = 'https://api.uptimerobot.com/v3';

type JsonRecord = Record<string, unknown>;

export type UptimeRobotMonitor = {
  id: string;
  friendlyName: string;
  url: string;
  status: string;
  uptimeRatio?: number | null;
  responseTime?: number | null;
  currentStateDuration?: number | null;
  lastIncident?: { id: string; status: string; reason: string | null; startedAt: string | null; duration: number | null } | null;
};

function runtimeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    const runtime = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    for (const [key, value] of Object.entries(runtime)) if (typeof value === 'string') env[key] = value;
  } catch { /* Local Node execution falls back to process.env. */ }
  return env;
}

export function getUptimeRobotWebhookConfig(env: NodeJS.ProcessEnv = runtimeEnvironment()) {
  const secret = env.UPTIMEROBOT_WEBHOOK_SECRET?.trim();
  const url = env.UPTIMEROBOT_WEBHOOK_URL?.trim();
  if (!secret || secret.length < 32 || !url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return { secret, url: parsed.toString() };
  } catch {
    return null;
  }
}

export function getUptimeRobotWebhookSecret(): string | null {
  return getUptimeRobotWebhookConfig()?.secret ?? null;
}

export function getUptimeRobotConfig(env: NodeJS.ProcessEnv = runtimeEnvironment()) {
  const apiKey = env.UPTIMEROBOT_API_KEY?.trim();
  const operationsEmail = env.UPTIMEROBOT_OPERATIONS_EMAIL?.trim().toLowerCase();
  if (!apiKey || !operationsEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(operationsEmail)) return null;
  return { apiKey, operationsEmail };
}

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
}

function numericValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function normalizeMonitorStatus(value: unknown): string {
  if (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) {
    const code = Number(value);
    if (code === 0) return 'PAUSED';
    if (code === 1) return 'STARTED';
    if (code === 2) return 'UP';
    if (code === 8) return 'LOOKS_DOWN';
    if (code === 9) return 'DOWN';
  }
  return String(value ?? 'UNKNOWN').toUpperCase();
}

function responseData(value: unknown): unknown {
  const root = record(value);
  return root.data ?? root.result ?? value;
}

async function request<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const config = getUptimeRobotConfig();
  if (!config) throw new Error('UPTIMEROBOT_NOT_CONFIGURED');
  const response = await fetcher(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let payload: unknown = null;
  try { payload = text ? JSON.parse(text) : null; } catch { /* Preserve a safe status-only error below. */ }
  if (!response.ok) {
    const error = record(payload);
    const message = typeof error.message === 'string' ? error.message : `UptimeRobot returned HTTP ${response.status}.`;
    throw new Error(`UPTIMEROBOT_API_ERROR:${response.status}:${message.slice(0, 300)}`);
  }
  return responseData(payload) as T;
}

export function validatePublicMonitorUrl(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('INVALID_MONITOR_URL'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('INVALID_MONITOR_URL');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host.includes('.') && host !== 'localhost') throw new Error('INVALID_MONITOR_URL');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
    || host.endsWith('.internal') || host.endsWith('.test') || host.endsWith('.invalid')
    || host.endsWith('.example')) {
    throw new Error('PRIVATE_MONITOR_URL_NOT_ALLOWED');
  }
  if (host.includes(':')) throw new Error('PRIVATE_MONITOR_URL_NOT_ALLOWED');
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a,b,c,d] = ipv4.slice(1).map(Number);
    const invalidOctet = ipv4.slice(1).some((part) => Number(part) > 255);
    const nonPublicRange = a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && (c === 0 || c === 2))
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
      || (a === 203 && b === 0 && c === 113)
      || (a === 255 && b === 255 && c === 255 && d === 255);
    if (invalidOctet || nonPublicRange) throw new Error('PRIVATE_MONITOR_URL_NOT_ALLOWED');
  }
  url.hash = '';
  return url.toString();
}

export async function ensureUptimeRobotWebhookIntegration(): Promise<boolean> {
  const webhook = getUptimeRobotWebhookConfig();
  if (!webhook) throw new Error('UPTIMEROBOT_WEBHOOK_NOT_CONFIGURED');

  const payload = await request<unknown>('/integrations?limit=100');
  const root = record(payload);
  const integrations = Array.isArray(payload) ? payload
    : Array.isArray(root.items) ? root.items
      : Array.isArray(root.integrations) ? root.integrations : [];
  const existing = integrations.map(record).find((item) => {
    const data = record(item.data);
    return String(item.type ?? '').toLowerCase() === 'webhook'
      && String(data.urlToNotify ?? item.urlToNotify ?? '') === webhook.url;
  });

  const data = {
    friendlyName: 'HostSuite monitoring events',
    urlToNotify: webhook.url,
    sendAsJSON: true,
    postValue: JSON.stringify({
      monitorID: '*monitorID*',
      monitorURL: '*monitorURL*',
      monitorFriendlyName: '*monitorFriendlyName*',
      alertType: '*alertType*',
      alertDetails: '*alertDetails*',
      alertDuration: '*alertDuration*',
      alertDateTime: '*alertDateTime*',
      dashboardUrl: '*dashboardUrl*',
      httpStatusCode: '*httpStatusCode*'
    }),
    sendAsQueryString: false,
    sendAsPostParameters: false,
    enableNotificationsFor: 'UpAndDown',
    customHeaders: { Authorization: `Bearer ${webhook.secret}` }
  };
  if (existing && (existing.id !== undefined || existing.id !== null)) {
    await request<unknown>(`/integrations/${String(existing.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ type: 'Webhook', data: { customHeaders: data.customHeaders, enableNotificationsFor: data.enableNotificationsFor } })
    });
  } else {
    await request<unknown>('/integrations', {
      method: 'POST',
      body: JSON.stringify({ type: 'Webhook', data })
    });
  }
  return true;
}

export async function verifyUptimeRobotConnection(): Promise<boolean> {
  const config = getUptimeRobotConfig();
  if (!config) return false;
  try {
    await request<unknown>('/monitors?limit=1');
    const operationsContact = await ensureUptimeRobotEmailAlertContact(config.operationsEmail);
    if (operationsContact.status !== 'active') return false;
    await ensureUptimeRobotWebhookIntegration();
    return true;
  } catch {
    return false;
  }
}

export type UptimeRobotAlertContact = {
  id: number;
  type: string;
  value: string | null;
  status: string;
};

function alertContactStatus(value: unknown): string {
  if (typeof value === 'number') return value === 2 ? 'active' : value === 1 ? 'paused' : value === 0 ? 'pending' : 'unknown';
  const normalized = String(value ?? '').toLowerCase();
  if (normalized.includes('active')) return 'active';
  if (normalized.includes('pause')) return 'paused';
  if (normalized.includes('pending') || normalized.includes('not_activated')) return 'pending';
  return 'unknown';
}

export async function ensureUptimeRobotEmailAlertContact(email: string): Promise<UptimeRobotAlertContact> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) throw new Error('INVALID_ALERT_EMAIL');
  const payload = await request<unknown>('/alert-contacts?limit=200');
  const root = record(payload);
  const contacts = Array.isArray(payload) ? payload : Array.isArray(root.data) ? root.data : [];
  const existing = contacts.map(record).find((contact) =>
    String(contact.type ?? '').toLowerCase() === 'email'
    && String(contact.value ?? '').trim().toLowerCase() === normalizedEmail
  );
  if (existing) {
    const id = Number(existing.id);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('UPTIMEROBOT_INVALID_ALERT_CONTACT');
    return {
      id,
      type: 'Email',
      value: normalizedEmail,
      status: alertContactStatus(existing.status),
    };
  }

  const created = await request<unknown>('/alert-contacts', {
    method: 'POST',
    headers: {
      'x-uptimerobot-client': 'HostSuite',
      'x-uptimerobot-command': 'createAlertContact',
    },
    body: JSON.stringify({
      type: 'Email',
      friendlyName: 'HostSuite website monitoring',
      enableNotificationsFor: 3,
      value: normalizedEmail,
    }),
  });
  const contact = record(created);
  const id = Number(contact.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('UPTIMEROBOT_INVALID_ALERT_CONTACT_RESPONSE');
  return {
    id,
    type: 'Email',
    value: normalizedEmail,
    status: alertContactStatus(contact.status),
  };
}

export async function updateUptimeRobotCustomerEmailAlerts(
  monitorId: string,
  customerEmail: string,
  enabled: boolean
): Promise<void> {
  if (!/^\\d+$/.test(monitorId)) throw new Error('INVALID_MONITOR_ID');
  const config = getUptimeRobotConfig();
  if (!config) throw new Error('UPTIMEROBOT_NOT_CONFIGURED');
  const operationsContact = await ensureUptimeRobotEmailAlertContact(config.operationsEmail);
  const contacts = enabled
    ? [operationsContact, await ensureUptimeRobotEmailAlertContact(customerEmail)]
    : [operationsContact];
  await request<unknown>(`/monitors/${monitorId}`, {
    method: 'PATCH',
    body: JSON.stringify({
      assignedAlertContacts: contacts.map((contact) => ({
        alertContactId: contact.id,
        threshold: 0,
        recurrence: 0,
      })),
    }),
  });
}

export async function createUptimeRobotMonitor(input: {
  websiteUrl: string;
  friendlyName: string;
  alertContactIds?: number[];
}): Promise<UptimeRobotMonitor> {
  const config = getUptimeRobotConfig();
  if (!config) throw new Error('UPTIMEROBOT_NOT_CONFIGURED');
  const url = validatePublicMonitorUrl(input.websiteUrl);
  const payload = await request<unknown>('/monitors', {
    method: 'POST',
    body: JSON.stringify({
      friendlyName: input.friendlyName.slice(0, 100),
      type: 'HTTP',
      url,
      interval: 300,
      timeout: 30,
      ...(input.alertContactIds?.length ? {
        assignedAlertContacts: Array.from(new Set(input.alertContactIds)).map((alertContactId) => ({
          alertContactId,
          threshold: 0,
          recurrence: 0,
        })),
      } : {}),
    }),
    headers: {
      'x-uptimerobot-client': 'HostSuite',
      'x-uptimerobot-command': 'createMonitor',
    },
  });
  const data = record(payload);
  const id = data.id ?? record(data.monitor).id;
  if (id === undefined || id === null) throw new Error('UPTIMEROBOT_INVALID_CREATE_RESPONSE');
  return {
    id: String(id),
    friendlyName: String(data.friendlyName ?? input.friendlyName),
    url: String(data.url ?? url),
    status: normalizeMonitorStatus(data.status),
    ...(numericValue(data.uptimeRatio) !== null ? { uptimeRatio: numericValue(data.uptimeRatio) } : {}),
    ...(numericValue(data.responseTime) !== null ? { responseTime: numericValue(data.responseTime) } : {}),
  };
}

let monitorInventoryCache: { expiresAt: number; monitors: UptimeRobotMonitor[] } | null = null;

export async function listUptimeRobotMonitors(): Promise<UptimeRobotMonitor[]> {
  // Validate current credentials before returning a cached account inventory.
  // A warm cache must never make a disconnected or misconfigured provider look available.
  if (!getUptimeRobotConfig()) throw new Error('UPTIMEROBOT_NOT_CONFIGURED');
  if (monitorInventoryCache && monitorInventoryCache.expiresAt > Date.now()) return monitorInventoryCache.monitors;
  const payload = await request<unknown>('/monitors?limit=100');
  const root = record(payload);
  const candidates = Array.isArray(payload) ? payload
    : Array.isArray(root.items) ? root.items
      : Array.isArray(root.monitors) ? root.monitors : [];
  const monitors = candidates.flatMap((value) => {
    const monitor = record(value);
    if (monitor.id === undefined || monitor.id === null) return [];
    const uptimeData = record(monitor.lastDayUptimes);
    const histogram = Array.isArray(uptimeData.histogram) ? uptimeData.histogram.map(record) : [];
    const uptimeValues = histogram.map((bucket) => numericValue(bucket.uptime)).filter((value): value is number => value !== null);
    const uptimeRatio = numericValue(monitor.uptimeRatio) ?? (uptimeValues.length
      ? uptimeValues.reduce((sum, value) => sum + value, 0) / uptimeValues.length
      : null);
    const incident = record(monitor.lastIncident);
    const hasIncident = incident.id !== undefined && incident.id !== null;
    return [{
      id: String(monitor.id),
      friendlyName: String(monitor.friendlyName ?? ''),
      url: String(monitor.url ?? ''),
      status: normalizeMonitorStatus(monitor.status),
      ...(uptimeRatio !== null ? { uptimeRatio } : {}),
      ...(numericValue(monitor.responseTime) !== null ? { responseTime: numericValue(monitor.responseTime) } : {}),
      ...(numericValue(monitor.currentStateDuration) !== null ? { currentStateDuration: numericValue(monitor.currentStateDuration) } : {}),
      ...(hasIncident ? { lastIncident: {
        id: String(incident.id),
        status: normalizeMonitorStatus(incident.status),
        reason: typeof incident.reason === 'string' ? incident.reason : null,
        startedAt: typeof incident.startedAt === 'string' ? incident.startedAt : null,
        duration: numericValue(incident.duration),
      } } : {}),
    }];
  });
  monitorInventoryCache = { expiresAt: Date.now() + 60_000, monitors };
  return monitors;
}

export async function deleteUptimeRobotMonitor(monitorId: string): Promise<void> {
  if (!/^\d+$/.test(monitorId)) throw new Error('INVALID_MONITOR_ID');
  await request<unknown>(`/monitors/${monitorId}`, { method: 'DELETE' });
}
