export type DomainAvailability =
  | { status: 'available'; source: 'rdap' }
  | { status: 'registered'; source: 'rdap' }
  | { status: 'indeterminate'; source: 'rdap'; message: string };

export type Bootstrap = {
  services?: Array<[string[], string[]]>;
};

const BOOTSTRAP_URL = 'https://data.iana.org/rdap/dns.json';
const NIGERIA_RDAP_BASE = 'https://rdap.nic.net.ng/';
const BOOTSTRAP_TTL_MS = 6 * 60 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 8_000;

let bootstrapCache: { expiresAt: number; value: Bootstrap } | null = null;
let bootstrapRequest: Promise<Bootstrap> | null = null;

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
      const response = await fetcher(BOOTSTRAP_URL, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`IANA RDAP bootstrap returned HTTP ${response.status}.`);
      const value = await response.json() as Bootstrap;
      if (!value || !Array.isArray(value.services)) throw new Error('IANA RDAP bootstrap response was invalid.');
      bootstrapCache = { expiresAt: Date.now() + BOOTSTRAP_TTL_MS, value };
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
    let response: Response | null = null;
    // Registry edges occasionally return transient gateway/rate-limit responses.
    // Retry once, but never reinterpret an inconclusive response as availability.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      response = await fetcher(endpoint.toString(), {
        headers: { Accept: 'application/rdap+json, application/json' },
        cache: 'no-store',
        redirect: 'follow',
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
      const retryable = [429, 500, 502, 503, 504].includes(response.status);
      if (!retryable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!response) throw new Error('The registry did not return a response.');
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
): Promise<DomainAvailability> {
  const normalized = normalizeDomain(domain);
  if (!normalized) return { status: 'indeterminate', source: 'rdap', message: 'Enter a valid domain name.' };
  try {
    const bootstrap = await getBootstrap(fetcher);
    const baseUrl = resolveRdapBaseUrl(normalized, bootstrap);
    if (!baseUrl) {
      return { status: 'indeterminate', source: 'rdap', message: 'This domain extension does not currently have a supported RDAP registry endpoint.' };
    }
    return queryRdapDomain(normalized, baseUrl, fetcher);
  } catch (error) {
    return {
      status: 'indeterminate',
      source: 'rdap',
      message: error instanceof Error ? error.message : 'The domain registry lookup could not be completed.',
    };
  }
}
