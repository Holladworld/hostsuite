import { createHmac } from 'node:crypto';
import type { DomainRegistrationInput, HostingProvider, ProviderCapability, ProviderResult } from './types';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { unsupported } from './types';

function runtimeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    const runtime = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    for (const [key, value] of Object.entries(runtime)) if (typeof value === 'string') env[key] = value;
  } catch { /* Local Node execution falls back to process.env. */ }
  return env;
}
const endpoint = (env: NodeJS.ProcessEnv = runtimeEnvironment()) => env.WHOGOHOST_API_BASE_URL || 'https://www.whogohost.com/host/modules/addons/DomainsReseller/api/index.php';
const username = (env: NodeJS.ProcessEnv = runtimeEnvironment()) => env.WHOGOHOST_API_EMAIL?.trim();
const apiKey = (env: NodeJS.ProcessEnv = runtimeEnvironment()) => env.WHOGOHOST_API_KEY?.trim();
function configured(env: NodeJS.ProcessEnv = runtimeEnvironment()): boolean { return Boolean(username(env) && apiKey(env)); }

function token(env: NodeJS.ProcessEnv = runtimeEnvironment()): string {
  const email = username(env);
  const key = apiKey(env);
  if (!email || !key) throw new Error('WhoGoHost reseller API credentials are missing.');
  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const hh = String(now.getUTCHours()).padStart(2, '0');
  const hour = `${yy}-${mm}-${dd} ${hh}`;
  return Buffer.from(createHmac('sha256', `${email}:${hour}`).update(key).digest('hex')).toString('base64');
}

function baseUrl(env: NodeJS.ProcessEnv = runtimeEnvironment()): string { return endpoint(env).replace(/\/$/, ''); }
function domainPath(domain: string, suffix: string): string { return `${baseUrl()}/domains/${encodeURIComponent(domain)}${suffix}`; }

async function request<T>(
  path: string,
  init: RequestInit = {},
  options: { mutation?: boolean } = {},
  env: NodeJS.ProcessEnv = runtimeEnvironment(),
): Promise<ProviderResult<T>> {
  if (!configured(env)) return { ok: false, code: 'NOT_CONFIGURED', message: 'WhoGoHost Domain Reseller API credentials are not configured.' };
  const mutation = options.mutation ?? ['POST', 'PUT', 'PATCH', 'DELETE'].includes((init.method ?? 'GET').toUpperCase());
  try {
    const headers = new Headers(init.headers);
    headers.set('username', username(env)!);
    headers.set('token', token(env));
    const response = await fetch(path, {
      ...init,
      headers,
      cache: 'no-store',
      redirect: 'manual',
      signal: init.signal ?? AbortSignal.timeout(15000),
    });
    const text = await response.text();
    let data: unknown = null;
    let validJson = false;
    try { data = text ? JSON.parse(text) : null; validJson = true; } catch { /* handled below */ }

    if (response.status >= 300 && response.status < 400) {
      return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost redirected the API request. The redirect was not followed.' };
    }
    if (!response.ok) {
      if (mutation && response.status >= 500) throw new Error(`WhoGoHost returned HTTP ${response.status} after a domain change request; the provider outcome is unknown and must be reconciled before retrying.`);
      return { ok: false, code: 'PROVIDER_ERROR', message: `WhoGoHost returned HTTP ${response.status}.` };
    }
    if (!validJson || data === null || data === undefined) {
      if (mutation) throw new Error('WhoGoHost returned an empty or invalid response after a domain change request; the outcome is unknown and must be reconciled before retrying.');
      return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost returned an empty or invalid JSON response.' };
    }

    const value = record(data);
    const providerError = typeof value.error === 'string' ? value.error.trim() : '';
    const result = typeof value.result === 'string' ? value.result.trim().toLowerCase() : '';
    if (providerError || result === 'error' || value.success === false) {
      return { ok: false, code: 'PROVIDER_ERROR', message: providerError || (typeof value.message === 'string' ? value.message : 'WhoGoHost reported that the request failed.') };
    }
    if (mutation && value.success !== true && result !== 'success') {
      throw new Error('WhoGoHost did not confirm the outcome of the requested change. Manual reconciliation is required before retrying.');
    }
    if (typeof data === 'string' && !data.trim()) {
      return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost returned an empty response.' };
    }
    return { ok: true, data: data as T };
  } catch (error) {
    if (mutation) throw error;
    return { ok: false, code: 'PROVIDER_ERROR', message: error instanceof Error ? error.message : 'WhoGoHost request failed.' };
  }
}
function record(data: unknown): Record<string, unknown> {
  return data && typeof data === 'object' ? data as Record<string, unknown> : {};
}
function nestedData(data: unknown): Record<string, unknown> {
  const value = record(data);
  return value.data && typeof value.data === 'object' ? value.data as Record<string, unknown> : value;
}
function resultExternalId(data: unknown, fallback: string): string {
  const value = record(data);
  for (const key of ['id', 'domainid', 'domainId', 'orderid', 'orderId', 'domain']) {
    if (typeof value[key] === 'string' || typeof value[key] === 'number') return String(value[key]);
  }
  if (value.data && typeof value.data === 'object') return resultExternalId(value.data, fallback);
  return fallback;
}
export function parseWhoGoHostExpiryDate(value: Record<string, unknown>): string | undefined {
  const candidates = [
    value.expirydate,value.expiry_date,value.expiryDate,value.expires_at,value.expiresAt,
    value.expiration_date,value.expirationDate,value.expiry_timestamp,value.expiryTimestamp,value.nextduedate,value.next_due_date,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' && typeof candidate !== 'number') continue;
    const parsed = typeof candidate === 'number' ? new Date(candidate < 1_000_000_000_000 ? candidate * 1000 : candidate) : new Date(candidate);
    if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
  }
  return undefined;
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'locked', 'active', 'enabled'].includes(normalized)) return true;
    if (['false', '0', 'unlocked', 'inactive', 'disabled'].includes(normalized)) return false;
  }
  return null;
}

const capabilities: ProviderCapability[] = ['domain.register', 'domain.renew', 'domain.transfer', 'domain.nameservers', 'domain.epp', 'domain.lock'];

export const whogohostProvider: HostingProvider = {
  name: 'whogohost',
  capabilities,

  async searchDomain(domain) {
    const template = runtimeEnvironment().WHOGOHOST_DOMAIN_AVAILABILITY_PATH?.trim();
    if (!template) return { ok: false, code: 'NOT_CONFIGURED', message: 'WhoGoHost availability route is not configured. Set WHOGOHOST_DOMAIN_AVAILABILITY_PATH from the reseller API documentation.' };
    const path = template.replace('{domain}', encodeURIComponent(domain));
    const result = await request<unknown>(`${baseUrl()}${path.startsWith('/') ? path : `/${path}`}`);
    if (!result.ok) return result;
    const value = nestedData(result.data);
    const candidate = value.available;
    if (typeof candidate !== 'boolean') return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost availability response did not contain a boolean availability result.' };
    return { ok: true, data: { available: candidate } };
  },

  async registerDomain(input: DomainRegistrationInput) {
    const params = new URLSearchParams();
    params.set('domain', input.domain);
    params.set('regperiod', String(input.regperiod));
    // The reseller API accepts nameserver fields when they are supplied.
    // Do not force global defaults into domain-only orders.
    if (input.nameservers.length > 0) {
      if (input.nameservers.length < 2 || input.nameservers.length > 5) {
        return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost accepts between two and five nameservers when custom nameservers are supplied.' };
      }
      input.nameservers.forEach((ns, index) => params.set(`nameservers[ns${index + 1}]`, ns));
    }
    for (const [role, contact] of Object.entries(input.contacts)) for (const [key, value] of Object.entries(contact)) params.set(`contacts[${role}][${key}]`, value);
    const result = await request<unknown>(`${baseUrl()}/order/domains/register`, { method: 'POST', body: params.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { mutation: true });
    if (!result.ok) return result;

    // The registrar may accept an order before the domain is visible in the reseller account.
    // Never mark it active until the provider's domain-sync endpoint confirms ownership.
    const syncParams = new URLSearchParams({ domain: input.domain });
    const sync = await request<unknown>(domainPath(input.domain, '/sync'), {
      method: 'POST',
      body: syncParams.toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    }, { mutation: false });
    if (!sync.ok) throw new Error(`WhoGoHost accepted the registration request but domain sync could not confirm it: ${sync.message}`);
    const syncState = nestedData(sync.data);
    const active = booleanValue(syncState.active ?? syncState.status);
    if (active !== true) throw new Error('WhoGoHost accepted the registration request but has not confirmed the domain as active. Manual reconciliation is required before retrying.');
    const expiresAt = parseWhoGoHostExpiryDate(syncState);
    return { ok: true, data: { externalId: resultExternalId(result.data, input.domain), ...(expiresAt ? { expiresAt } : {}) } };
  },

  async renewDomain(domain, regperiod) {
    const params = new URLSearchParams({ domain, regperiod: String(regperiod) });
    const result = await request<unknown>(`${baseUrl()}/order/domains/renew`, { method: 'POST', body: params.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { mutation: true });
    if (!result.ok) return result;
    return { ok: true, data: { externalId: resultExternalId(result.data, domain) } };
  },

  async transferDomain(input) {
    const params = new URLSearchParams({ domain: input.domain, eppcode: input.eppcode, regperiod: String(input.regperiod) });
    input.nameservers.forEach((ns, index) => params.set(`nameservers[${index}]`, ns));
    const result = await request<unknown>(`${baseUrl()}/order/domains/transfer`, { method: 'POST', body: params.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { mutation: true });
    if (!result.ok) return result;
    return { ok: true, data: { externalId: resultExternalId(result.data, input.domain) } };
  },

  async getDomainNameservers(domain) {
    const result = await request<unknown>(domainPath(domain, '/nameservers'));
    if (!result.ok) return result;
    const value = nestedData(result.data);
    const raw = value.nameservers;
    const nameservers = Array.isArray(raw) ? raw.flatMap((item) => {
      if (typeof item === 'string') return [item];
      if (item && typeof item === 'object') {
        const candidate = (item as Record<string, unknown>).nameserver ?? (item as Record<string, unknown>).value;
        return typeof candidate === 'string' ? [candidate] : [];
      }
      return [];
    }) : [];
    return { ok: true, data: { nameservers } };
  },

  async updateDomainNameservers(domain, nameservers) {
    if (nameservers.length < 2 || nameservers.length > 5) return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost requires at least two nameservers and supports up to five.' };
    const params = new URLSearchParams({ domain });
    nameservers.forEach((ns, index) => params.set(`nameservers[${index}]`, ns));
    const result = await request<unknown>(domainPath(domain, '/nameservers'), { method: 'POST', body: params.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { mutation: true });
    if (!result.ok) return result;
    return { ok: true, data: { nameservers } };
  },

  async getDomainEppCode(domain) {
    const result = await request<unknown>(domainPath(domain, '/eppcode'));
    if (!result.ok) return result;
    const value = nestedData(result.data);
    const eppcode = value.eppcode ?? value.eppCode ?? value.code;
    if (typeof eppcode !== 'string' || !eppcode.trim()) return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost did not return an EPP code.' };
    return { ok: true, data: { eppcode } };
  },

  async getDomainLock(domain) {
    const result = await request<unknown>(domainPath(domain, '/lock'));
    if (!result.ok) return result;
    const value = nestedData(result.data);
    const candidate = booleanValue(typeof result.data === 'string' ? result.data : value.locked ?? value.lockstatus ?? value.lockStatus ?? value.status);
    if (candidate === null) return { ok: false, code: 'PROVIDER_ERROR', message: 'WhoGoHost registrar-lock response could not be interpreted.' };
    return { ok: true, data: { locked: candidate } };
  },

  async updateDomainLock(domain, locked) {
    const params = new URLSearchParams({ domain, lockstatus: String(locked) });
    const result = await request<unknown>(domainPath(domain, '/lock'), { method: 'POST', body: params.toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' } }, { mutation: true });
    if (!result.ok) return result;
    return { ok: true, data: { locked } };
  },

  async provisionHosting() { return unsupported('WhoGoHost hosting automation is not enabled by this domain reseller adapter.'); },
  async getHostingUsage() { return unsupported('WhoGoHost hosting usage is not exposed by the verified domain reseller API.'); },
  async getControlPanelUrl() { return unsupported('WhoGoHost hosting control-panel automation is not enabled by this adapter.'); },
  async createMailbox() { return unsupported('WhoGoHost mailbox automation is not enabled by this adapter.'); },
  async getWebmailUrl() { return unsupported('WhoGoHost webmail automation is not enabled by this adapter.'); },
};


/**
 * Read-only diagnostic for the reseller's documented/third-party-referenced
 * availability lookup route. It deliberately does not alter the normal search
 * adapter until the provider's response contract has been verified.
 */
export async function probeWhoGoHostAvailabilityLookup(
  domain: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{
  httpStatus: number;
  redirected: boolean;
  json: boolean;
  responseKeys: string[];
  availabilityValue: boolean | string | number | null;
  successValue: boolean | string | number | null;
  resultValue: string | null;
  errorMessage: string | null;
}> {
  const email = env.WHOGOHOST_API_EMAIL?.trim();
  const key = env.WHOGOHOST_API_KEY?.trim();
  if (!email || !key) throw new Error('WhoGoHost API credentials are missing in the Worker runtime.');
  const base = (env.WHOGOHOST_API_BASE_URL || 'https://www.whogohost.com/host/modules/addons/DomainsReseller/api/index.php').replace(/\/$/, '');
  const now = new Date();
  const hour = `${String(now.getUTCFullYear()).slice(-2)}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')} ${String(now.getUTCHours()).padStart(2, '0')}`;
  const token = Buffer.from(createHmac('sha256', `${email}:${hour}`).update(key).digest('hex')).toString('base64');
  const [searchTerm, ...tldParts] = domain.split('.');
  const params = new URLSearchParams();
  params.set('searchTerm', searchTerm);
  params.set('tldsToInclude[]', tldParts.join('.'));
  const response = await fetch(`${base}/domains/lookup`, {
    method: 'POST',
    headers: {
      username: email,
      token,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: params.toString(),
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  const body = await response.text();
  let parsed: unknown = null;
  let json = false;
  try { parsed = body ? JSON.parse(body) : null; json = parsed !== null; } catch { /* diagnostic reports only response type */ }
  const value = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  const data = value.data && typeof value.data === 'object' ? value.data as Record<string, unknown> : value;
  const safeScalar = (candidate: unknown): boolean | string | number | null =>
    typeof candidate === 'boolean' || typeof candidate === 'number' || typeof candidate === 'string'
      ? candidate
      : null;
  const rawError = typeof value.error === 'string'
    ? value.error
    : typeof value.message === 'string' && (value.success === false || String(value.result).toLowerCase() === 'error')
      ? value.message
      : null;
  return {
    httpStatus: response.status,
    redirected: response.status >= 300 && response.status < 400,
    json,
    responseKeys: Object.keys(value).slice(0, 30),
    availabilityValue: safeScalar(data.available ?? data.isAvailable ?? data.availability),
    successValue: safeScalar(value.success),
    resultValue: typeof value.result === 'string' ? value.result.slice(0, 80) : null,
    errorMessage: rawError ? rawError.slice(0, 240) : null,
  };
}


export type WhoGoHostDomainPriceType = 'register' | 'renew' | 'transfer';
export type WhoGoHostDomainPrice = { amount: number; currency: string; priceType: WhoGoHostDomainPriceType };

/**
 * Fetches a live reseller price from the Domains Reseller pricing API.
 * The response is parsed conservatively: only explicit monetary fields are
 * accepted, so IDs, periods, and unrelated numeric metadata cannot become prices.
 */
export async function getWhoGoHostDomainPricing(
  domain: string,
  priceType: WhoGoHostDomainPriceType = 'register',
): Promise<ProviderResult<WhoGoHostDomainPrice>> {
  const params = new URLSearchParams({ domain });
  const result = await request<unknown>(
    `${baseUrl()}/order/pricing/domains/${priceType}?${params.toString()}`,
    { method: 'GET', headers: { accept: 'application/json' } },
  );
  if (!result.ok) return result;

  const normalized = (key: string) => key.toLowerCase().replace(/[^a-z]/g, '');
  const commonPriceKeys = new Set([
    'price', 'amount', 'cost', 'total', 'subtotal', 'fee', 'charge',
    'registerprice', 'registrationprice', 'renewprice', 'renewalprice', 'transferprice',
    'registeramount', 'registrationamount', 'registrationfee', 'renewamount', 'renewalamount', 'renewalfee', 'transferamount', 'transferfee',
  ]);
  const operationKeys: Record<WhoGoHostDomainPriceType, Set<string>> = {
    register: new Set(['register', 'registration', 'registerprice', 'registrationprice', 'registeramount', 'registrationamount', 'registrationfee']),
    renew: new Set(['renew', 'renewal', 'renewprice', 'renewalprice', 'renewamount', 'renewalamount', 'renewalfee']),
    transfer: new Set(['transfer', 'transferprice', 'transferamount', 'transferfee']),
  };
  const candidates: Array<{ amount: number; specific: boolean }> = [];
  const parseAmount = (value: unknown): number | null => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const cleaned = typeof value === 'string' ? value.replace(/^NGN/i, '').replace(/[,₦\s]/g, '') : value;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  const visit = (value: unknown, path: string[] = [], depth = 0) => {
    if (depth > 8 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item, path, depth + 1));
      return;
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const keyName = normalized(key);
      const amount = parseAmount(child);
      if (amount !== null && commonPriceKeys.has(keyName)) {
        const pathText = [...path, keyName].join('.');
        const specific = operationKeys[priceType].has(keyName)
          || pathText.split('.').some((part) => operationKeys[priceType].has(part));
        candidates.push({ amount, specific });
      } else if (child && typeof child === 'object') {
        visit(child, [...path, keyName], depth + 1);
      }
    }
  };
  visit(result.data);
  const operationSpecific = Array.from(new Set(candidates.filter((item) => item.specific).map((item) => item.amount)));
  const generic = Array.from(new Set(candidates.map((item) => item.amount)));
  const selected = operationSpecific.length ? operationSpecific : generic;
  if (selected.length !== 1) {
    const keys = Object.keys(record(result.data)).slice(0, 20);
    return {
      ok: false,
      code: 'PROVIDER_ERROR',
      message: selected.length > 1
        ? `WhoGoHost returned multiple possible ${priceType} prices; live pricing was not applied. Top-level response fields: ${keys.join(', ') || 'none'}.`
        : `WhoGoHost pricing response did not contain a recognised ${priceType} monetary field. Top-level response fields: ${keys.join(', ') || 'none'}.`,
    };
  }
  return { ok: true, data: { amount: selected[0], currency: 'NGN', priceType } };
}


export type WhoGoHostAvailableTlds = { tlds: string[]; rawCount: number };

/**
 * Reads the reseller's documented GET /tlds inventory endpoint.
 * The endpoint's response model is not shown in the supplied documentation,
 * so only explicit TLD-shaped strings/fields are accepted.
 */
export async function getWhoGoHostAvailableTlds(): Promise<ProviderResult<WhoGoHostAvailableTlds>> {
  const result = await request<unknown>(`${baseUrl()}/tlds`, { method: 'GET', headers: { accept: 'application/json' } });
  if (!result.ok) return result;

  const found = new Set<string>();
  const valid = /^(?:[a-z0-9-]+\.)*[a-z]{2,63}$/i;
  const add = (candidate: unknown) => {
    if (typeof candidate !== 'string') return;
    const normalized = candidate.trim().toLowerCase().replace(/^\.+/, '');
    if (valid.test(normalized)) found.add(`.${normalized}`);
  };
  const visit = (value: unknown, depth = 0) => {
    if (depth > 8 || value === null || value === undefined) return;
    if (typeof value === 'string') { add(value); return; }
    if (Array.isArray(value)) { value.forEach((item) => visit(item, depth + 1)); return; }
    if (typeof value !== 'object') return;
    const object = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(object)) {
      const normalizedKey = key.trim().toLowerCase().replace(/^\.+/, '');
      if (/^(?:[a-z0-9-]+\.)*[a-z]{2,63}$/.test(normalizedKey) && (typeof child === 'boolean' || typeof child === 'number')) add(normalizedKey);
    }
    for (const key of ['tld', 'extension', 'suffix', 'domain_extension']) add(object[key]);
    for (const key of ['tlds', 'extensions', 'available_tlds', 'availableTlds', 'data', 'result']) {
      if (object[key] !== undefined) visit(object[key], depth + 1);
    }
  };
  visit(result.data);
  const tlds = Array.from(found).sort((a, b) => a.localeCompare(b));
  if (!tlds.length) return {
    ok: false,
    code: 'PROVIDER_ERROR',
    message: 'WhoGoHost /tlds returned a response, but no recognised TLD list could be read. The response was not used to update catalogue coverage.',
  };
  return { ok: true, data: { tlds, rawCount: tlds.length } };
}


export type WhoGoHostTldPriceRow = {
  tld: string;
  years: number[];
  currency: string;
  prices: Record<WhoGoHostDomainPriceType, number | null>;
  errors: Partial<Record<WhoGoHostDomainPriceType, string>>;
};

/**
 * Fetch the supplier's complete reseller price list in one request.
 * The Domains Reseller price-list endpoint returns one row per TLD/currency,
 * including operation prices and supported registration periods.
 */
export async function getWhoGoHostTldPricingCatalogue(options: { offset?: number; limit?: number } = {}): Promise<ProviderResult<{ rows: WhoGoHostTldPriceRow[]; rawCount: number; nextOffset: number; complete: boolean }>> {
  // The reseller returns the full catalogue as an array from /tlds/pricing.
  // Do not fan out into per-domain pricing requests: those return HTTP 400
  // for this account and are unnecessary when the bulk catalogue is available.
  const [inventory, catalogue] = await Promise.all([
    getWhoGoHostAvailableTlds(),
    request<unknown>(`${baseUrl()}/tlds/pricing`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    }),
  ]);
  if (!inventory.ok) return inventory;
  if (!catalogue.ok) return catalogue;

  const parseAmount = (value: unknown): number | null => {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    const parsed = Number(typeof value === 'string' ? value.replace(/[,\s₦]/g, '') : value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  const normalizeTld = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const normalized = value.trim().toLowerCase().replace(/^\.+/, '');
    return /^(?:[a-z0-9-]+\.)*[a-z]{2,63}$/.test(normalized) ? `.${normalized}` : null;
  };
  const root = catalogue.data;
  const rowsValue = Array.isArray(root)
    ? root
    : record(root).data ?? record(root).tlds ?? record(root).pricing ?? record(root).result;
  if (!Array.isArray(rowsValue)) {
    return {
      ok: false,
      code: 'PROVIDER_ERROR',
      message: 'WhoGoHost /tlds/pricing did not return the expected pricing list. No catalogue prices were changed.',
    };
  }

  const ngnPrices = new Map<string, {
    years: number[];
    register: number | null;
    renew: number | null;
    transfer: number | null;
  }>();
  for (const item of rowsValue) {
    const value = record(item);
    const tld = normalizeTld(value.tld ?? value.extension);
    const currency = typeof value.currencyCode === 'string' ? value.currencyCode.trim().toUpperCase()
      : typeof value.currency === 'string' ? value.currency.trim().toUpperCase() : '';
    if (!tld || currency !== 'NGN') continue;
    const years = Array.isArray(value.years)
      ? Array.from(new Set(value.years.map(Number).filter((year) => Number.isInteger(year) && year >= 1 && year <= 10)))
      : [];
    ngnPrices.set(tld, {
      // The catalogue exposes one operation price per currency, not a
      // separate amount per term. Only the one-year price is safe to apply.
      years: years.includes(1) ? [1] : [],
      register: parseAmount(value.registrationPrice ?? value.registerPrice),
      renew: parseAmount(value.renewalPrice ?? value.renewPrice),
      transfer: parseAmount(value.transferPrice),
    });
  }

  const rows: WhoGoHostTldPriceRow[] = inventory.data.tlds.map((tld) => {
    const price = ngnPrices.get(tld);
    const errors: Partial<Record<WhoGoHostDomainPriceType, string>> = {};
    const prices = {
      register: price?.years.includes(1) ? price.register : null,
      renew: price?.years.includes(1) ? price.renew : null,
      transfer: price?.years.includes(1) ? price.transfer : null,
    };
    if (!price || !price.years.includes(1)) {
      for (const operation of ['register', 'renew', 'transfer'] as WhoGoHostDomainPriceType[]) {
        errors[operation] = 'WhoGoHost did not provide a verified NGN one-year price for this extension.';
      }
    } else {
      if (prices.register === null) errors.register = 'WhoGoHost registration price is missing or invalid.';
      if (prices.renew === null) errors.renew = 'WhoGoHost renewal price is missing or invalid.';
      if (prices.transfer === null) errors.transfer = 'WhoGoHost transfer price is missing or invalid.';
    }
    return { tld, years: [1], currency: 'NGN', prices, errors };
  });

  // Process the catalogue in bounded batches. The caller runs this inside a
  // Cloudflare Worker, where each Supabase operation consumes a subrequest.
  // Four TLDs per invocation keeps the three operation-price writes per TLD
  // comfortably below the Worker subrequest ceiling.
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 4)));
  const batch = rows.slice(offset, offset + limit);
  const nextOffset = offset + batch.length;

  return {
    ok: true,
    data: {
      rows: batch,
      rawCount: inventory.data.rawCount,
      nextOffset,
      complete: nextOffset >= rows.length,
    },
  };
}

/**
 * Find one extension in the complete supplier inventory. Checkout must not
 * assume a TLD appears in the first 100 rows; continue through every bounded
 * page until the extension is found or the inventory is exhausted.
 */
export async function getWhoGoHostTldPricingForExtension(tld: string): Promise<ProviderResult<WhoGoHostTldPriceRow>> {
  const normalized = tld.trim().toLowerCase().replace(/^\\.+/, '');
  if (!/^(?:[a-z0-9-]+\\.)*[a-z]{2,63}$/.test(normalized)) {
    return { ok: false, code: 'INVALID_INPUT', message: 'A valid domain extension is required.' };
  }
  let offset = 0;
  while (true) {
    const page = await getWhoGoHostTldPricingCatalogue({ offset, limit: 100 });
    if (!page.ok) return page;
    const match = page.data.rows.find((row) => row.tld === `.${normalized}`);
    if (match) return { ok: true, data: match };
    if (page.data.complete || page.data.nextOffset <= offset) break;
    offset = page.data.nextOffset;
  }
  return {
    ok: false,
    code: 'PROVIDER_ERROR',
    message: `WhoGoHost did not return a one-year pricing row for .${normalized}.`,
  };
}

/**
 * Read-only probe for the reseller's bulk TLD pricing endpoint.
 * Returns a bounded, credential-free shape sample for an authenticated admin
 * so the actual account response can be mapped before any prices are persisted.
 */
export async function probeWhoGoHostBulkPricing(): Promise<ProviderResult<{
  topLevelKeys: string[];
  nestedDataKeys: string[];
  sample: unknown;
}>> {
  const result = await request<unknown>(`${baseUrl()}/tlds/pricing`, {
    method: 'GET',
    headers: { accept: 'application/json' },
  });
  if (!result.ok) return result;
  const root = record(result.data);
  const nested = record(root.data);
  const candidate = root.data ?? root.result ?? result.data;
  const redact = (value: unknown, depth = 0): unknown => {
    if (depth > 4) return '[nested]';
    if (Array.isArray(value)) return value.slice(0, 2).map((item) => redact(item, depth + 1));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !/(token|secret|password|email|username|auth|contact)/i.test(key))
        .slice(0, 40)
        .map(([key, child]) => [key, redact(child, depth + 1)]));
    }
    return typeof value === 'string' ? value.slice(0, 120) : value;
  };
  return {
    ok: true,
    data: {
      topLevelKeys: Object.keys(root).slice(0, 40),
      nestedDataKeys: Object.keys(nested).slice(0, 40),
      sample: redact(candidate),
    },
  };
}
