export type DomainAvailability =
  | { status: 'available'; source: 'rdap' }
  | { status: 'registered'; source: 'rdap' }
  | { status: 'indeterminate'; source: 'rdap'; message: string };

export type Bootstrap = {
  services?: Array<[string[], string[]]>;
};

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const NIGERIA_RDAP_BASE = 'https://rdap.nic.net.ng/';
const BOOTSTRAP_TTL_MS = 24 * 60 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 4_000;
const AVAILABLE_CACHE_TTL_MS = 20_000;
const REGISTERED_CACHE_TTL_MS = 5 * 60 * 1000;
const INDETERMINATE_CACHE_TTL_MS = 5_000;

let bootstrapCache: { expiresAt: number; value: Bootstrap } | null = null;
let bootstrapRequest: Promise<Bootstrap> | null = null;
const availabilityCache = new Map<string, { expiresAt: number; value: DomainAvailability }>();
const availabilityRequests = new Map<string, Promise<DomainAvailability>>();

type CloudflareCacheRuntime = { default?: Cache };
function getEdgeCache(): Cache | null {
  const runtime = globalThis as typeof globalThis & { caches?: CloudflareCacheRuntime };
  return runtime.caches?.default ?? null;
}
function sharedCacheRequest(key: string): Request {
  return new Request(`https://hostsuite-cache.internal/${key}`);
}
async function readSharedCache<T>(key: string): Promise<T | null> {
  try {
    const response = await getEdgeCache()?.match(sharedCacheRequest(key));
    if (!response) return null;
    const entry = await response.json() as { expiresAt?: number; value?: T };
    return typeof entry.expiresAt === 'number' && entry.expiresAt > Date.now() ? entry.value ?? null : null;
  } catch {
    return null;
  }
}
async function writeSharedCache<T>(key: string, value: T, ttlMs: number): Promise<void> {
  try {
    const cache = getEdgeCache();
    if (!cache) return;
    const response = new Response(JSON.stringify({ expiresAt: Date.now() + ttlMs, value }), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=0, s-maxage=${Math.max(1, Math.floor(ttlMs / 1000))}` },
    });
    await cache.put(sharedCacheRequest(key), response);
  } catch {
    // The in-isolate cache remains available when the platform cache is not.
  }
}

function normalizeDomain(domain: string): string | null {
  const value = domain.trim().toLowerCase().replace(/\.$/, '');
  if (value.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  return value;
}

function validRdapBaseUrl(candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false;
  try {
    const url = new URL(candidate);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}

/** Resolve an IANA RFC 9224 RDAP endpoint, preferring HTTPS when a registry publishes both. */
export function resolveRdapBaseUrl(domain: string, bootstrap: Bootstrap): string | null {
  const normalized = normalizeDomain(domain);
  if (!normalized) return null;
  const labels = normalized.split('.');
  const services = Array.isArray(bootstrap.services) ? bootstrap.services : [];
  let match: { labelCount: number; baseUrl: string } | null = null;

  for (const service of services) {
    if (!Array.isArray(service) || !Array.isArray(service[0]) || !Array.isArray(service[1])) continue;
    const suffixes = service[0];
    const urls = service[1].filter(validRdapBaseUrl);
    const baseUrl = urls.find((candidate) => new URL(candidate).protocol === 'https:')
      ?? urls[0];
    if (!baseUrl) continue;

    for (const suffix of suffixes) {
      if (typeof suffix !== 'string') continue;
      const suffixLabels = suffix.toLowerCase().split('.');
      if (suffixLabels.length > labels.length) continue;
      if (labels.slice(-suffixLabels.length).join('.') !== suffixLabels.join('.')) continue;
      if (!match || suffixLabels.length > match.labelCount) match = { labelCount: suffixLabels.length, baseUrl };
    }
  }

  // Narrow fallback for .ng if IANA bootstrap temporarily omits the registry entry.
  if (!match && labels[labels.length - 1] === 'ng') return NIGERIA_RDAP_BASE;
  return match?.baseUrl ?? null;
}

async function getBootstrap(fetcher: typeof fetch): Promise<Bootstrap> {
  if (bootstrapCache && bootstrapCache.expiresAt > Date.now()) return bootstrapCache.value;
  if (!bootstrapRequest) {
    bootstrapRequest = (async () => {
      const shared = await readSharedCache<Bootstrap>('rdap/iana-bootstrap-v1');
      if (shared && Array.isArray(shared.services)) {
        bootstrapCache = { expiresAt: Date.now() + BOOTSTRAP_TTL_MS, value: shared };
        return shared;
      }
      const response = await fetcher(BOOTSTRAP_URL, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`IANA RDAP bootstrap returned HTTP ${response.status}.`);
      const value = await response.json() as Bootstrap;
      if (!value || !Array.isArray(value.services)) throw new Error('IANA RDAP bootstrap response was invalid.');
      bootstrapCache = { expiresAt: Date.now() + BOOTSTRAP_TTL_MS, value };
      await writeSharedCache('rdap/iana-bootstrap-v1', value, BOOTSTRAP_TTL_MS);
      return value;
    })().catch((error) => {
      console.error('[RDAP] IANA bootstrap request failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }).finally(() => { bootstrapRequest = null; });
  }
  return bootstrapRequest;
}

/** Query an authoritative RDAP endpoint. Only a registry 404 is interpreted as available. */
export async function queryRdapDomain(
  domain: string,
  baseUrl: string,
  fetcher: typeof fetch = fetch,
): Promise<DomainAvailability> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return { status: 'indeterminate', source: 'rdap', message: 'Enter a valid domain name.' };

  let endpoint: URL;
  try {
    endpoint = new URL(`domain/${encodeURIComponent(normalized)}`, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`);
    if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') throw new Error('Unsupported RDAP protocol.');
  } catch {
    return { status: 'indeterminate', source: 'rdap', message: 'The registry RDAP endpoint is invalid.' };
  }

  try {
    const response = await fetcher(endpoint.toString(), {
      headers: { Accept: 'application/rdap+json, application/json' },
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (response.status === 404) return { status: 'available', source: 'rdap' };
    if (response.status !== 200) {
      console.error('[RDAP] Registry returned an inconclusive HTTP response', {
        domain: normalized,
        endpoint: endpoint.origin,
        status: response.status,
      });
      return { status: 'indeterminate', source: 'rdap', message: `The registry lookup was inconclusive (HTTP ${response.status}).` };
    }
    const payload = await response.json() as Record<string, unknown>;
    if (payload?.objectClassName === 'domain' || typeof payload?.ldhName === 'string' || typeof payload?.unicodeName === 'string') {
      return { status: 'registered', source: 'rdap' };
    }
    console.error('[RDAP] Registry returned an unrecognized response', {
      domain: normalized,
      endpoint: endpoint.origin,
    });
    return { status: 'indeterminate', source: 'rdap', message: 'The registry returned an unrecognized RDAP response.' };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('[RDAP] Registry request failed', {
      domain: normalized,
      endpoint: endpoint.origin,
      error: detail,
      timedOut: /timeout|abort/i.test(detail),
    });
    return { status: 'indeterminate', source: 'rdap', message: 'The registry could not be reached. Please try again.' };
  }
}

export async function lookupDomainAvailability(
  domain: string,
  fetcher: typeof fetch = fetch,
  options: { cache?: boolean } = {},
): Promise<DomainAvailability> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return { status: 'indeterminate', source: 'rdap', message: 'Enter a valid domain name.' };

  const useCache = options.cache !== false;
  const cacheKey = `rdap/availability-v1/${normalized}`;
  if (useCache) {
    const local = availabilityCache.get(normalized);
    if (local && local.expiresAt > Date.now()) return local.value;
    if (local) availabilityCache.delete(normalized);
    const shared = await readSharedCache<DomainAvailability>(cacheKey);
    if (shared && ['available', 'registered', 'indeterminate'].includes(shared.status)) {
      const ttl = shared.status === 'available' ? AVAILABLE_CACHE_TTL_MS
        : shared.status === 'registered' ? REGISTERED_CACHE_TTL_MS : INDETERMINATE_CACHE_TTL_MS;
      availabilityCache.set(normalized, { expiresAt: Date.now() + ttl, value: shared });
      return shared;
    }
    const pending = availabilityRequests.get(normalized);
    if (pending) return pending;
  }

  const lookup = (async (): Promise<DomainAvailability> => {
    let result: DomainAvailability;
    try {
      const bootstrap = await getBootstrap(fetcher);
      const baseUrl = resolveRdapBaseUrl(normalized, bootstrap);
      result = baseUrl
        ? await queryRdapDomain(normalized, baseUrl, fetcher)
        : { status: 'indeterminate', source: 'rdap', message: 'This domain extension does not currently have a supported RDAP registry endpoint.' };
    } catch (error) {
      result = {
        status: 'indeterminate',
        source: 'rdap',
        message: error instanceof Error ? error.message : 'The domain registry lookup could not be completed.',
      };
    }

    if (useCache) {
      const ttl = result.status === 'available' ? AVAILABLE_CACHE_TTL_MS
        : result.status === 'registered' ? REGISTERED_CACHE_TTL_MS : INDETERMINATE_CACHE_TTL_MS;
      availabilityCache.set(normalized, { expiresAt: Date.now() + ttl, value: result });
      if (availabilityCache.size > 2_000) {
        availabilityCache.forEach((entry, key) => {
          if (entry.expiresAt <= Date.now()) availabilityCache.delete(key);
        });
      }
      await writeSharedCache(cacheKey, result, ttl);
    }
    return result;
  })();

  if (useCache) {
    availabilityRequests.set(normalized, lookup);
    try { return await lookup; }
    finally { availabilityRequests.delete(normalized); }
  }
  return lookup;
}
