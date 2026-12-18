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

let bootstrapCache: { expiresAt: number; value: Bootstrap } | null = null;
let bootstrapRequest: Promise<Bootstrap> | null = null;

function normalizeDomain(domain: string): string | null {
  const value = domain.trim().toLowerCase().replace(/\.$/, '');
  if (value.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(value)) return null;
  return value;
}

/** Resolve the authoritative RDAP base URL using IANA's RFC 9224 bootstrap data. */
export function resolveRdapBaseUrl(domain: string, bootstrap: Bootstrap): string | null {
  const normalized = normalizeDomain(domain);
  if (!normalized) return null;
  const labels = normalized.split('.');
  const services = Array.isArray(bootstrap.services) ? bootstrap.services : [];
  let match: { labelCount: number; baseUrl: string } | null = null;

  for (const service of services) {
    if (!Array.isArray(service) || !Array.isArray(service[0]) || !Array.isArray(service[1])) continue;
    const suffixes = service[0];
    const baseUrl = service[1].find((candidate): candidate is string => typeof candidate === 'string' && candidate.startsWith('https://'));
    if (!baseUrl) continue;
    for (const suffix of suffixes) {
      if (typeof suffix !== 'string') continue;
      const suffixLabels = suffix.toLowerCase().split('.');
      if (suffixLabels.length > labels.length) continue;
      if (labels.slice(-suffixLabels.length).join('.') !== suffixLabels.join('.')) continue;
      if (!match || suffixLabels.length > match.labelCount) match = { labelCount: suffixLabels.length, baseUrl };
    }
  }

  // IANA's Root Zone Database publishes this authoritative .ng RDAP base URL.
  // Keep it as a narrow fallback in case its bootstrap JSON publication lags.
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
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`IANA RDAP bootstrap returned HTTP ${response.status}.`);
      const value = await response.json() as Bootstrap;
      if (!value || !Array.isArray(value.services)) throw new Error('IANA RDAP bootstrap response was invalid.');
      bootstrapCache = { expiresAt: Date.now() + BOOTSTRAP_TTL_MS, value };
      return value;
    })().finally(() => { bootstrapRequest = null; });
  }
  return bootstrapRequest;
}

/** Query an authoritative RDAP endpoint. Only a 404 is treated as available. */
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
    if (endpoint.protocol !== 'https:') throw new Error('RDAP endpoint must use HTTPS.');
  } catch {
    return { status: 'indeterminate', source: 'rdap', message: 'The registry RDAP endpoint is invalid.' };
  }

  try {
    const response = await fetcher(endpoint.toString(), {
      headers: { Accept: 'application/rdap+json, application/json' },
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 404) return { status: 'available', source: 'rdap' };
    if (response.status !== 200) {
      return { status: 'indeterminate', source: 'rdap', message: `The registry lookup was inconclusive (HTTP ${response.status}).` };
    }
    const payload = await response.json() as Record<string, unknown>;
    if (payload?.objectClassName === 'domain' || typeof payload?.ldhName === 'string' || typeof payload?.unicodeName === 'string') {
      return { status: 'registered', source: 'rdap' };
    }
    return { status: 'indeterminate', source: 'rdap', message: 'The registry returned an unrecognized RDAP response.' };
  } catch {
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
