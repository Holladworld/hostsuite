const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
const RDAP_SUPPORTED_TLDS = new Set([
  'com', 'net', 'org', 'info', 'biz', 'co', 'io', 'xyz', 'online', 'site', 'store',
]);

export type DomainAvailabilityResult =
  | { status: 'available'; available: true; source: 'rdap'; message: string }
  | { status: 'taken'; available: false; source: 'rdap'; message: string }
  | { status: 'inconclusive'; available: null; source: 'rdap'; message: string };

/**
 * Read-only registry lookup. NiRA publishes RDAP for .ng, which also covers
 * second-level names such as .com.ng. The RDAP.org bootstrap service routes
 * the supported generic TLDs below to their registry RDAP service.
 *
 * A 404 means no RDAP domain object was found; it is not a guarantee that the
 * registrar will accept registration (reserved, premium, and policy-restricted
 * names may still be rejected).
 */
export async function checkDomainAvailability(
  input: string,
  fetcher: typeof fetch = fetch,
): Promise<DomainAvailabilityResult> {
  const domain = input.trim().toLowerCase().replace(/\.$/, '');
  if (!DOMAIN_PATTERN.test(domain)) {
    return { status: 'inconclusive', available: null, source: 'rdap', message: 'Enter a valid domain name.' };
  }

  const labels = domain.split('.');
  const tld = labels[labels.length - 1] ?? '';
  const isNgDomain = tld === 'ng';
  if (!isNgDomain && !RDAP_SUPPORTED_TLDS.has(tld)) {
    return {
      status: 'inconclusive',
      available: null,
      source: 'rdap',
      message: 'Availability lookup is not yet supported for this domain extension.',
    };
  }

  const base = isNgDomain
    ? 'https://rdap.nic.net.ng/domain/'
    : 'https://rdap.org/domain/';

  try {
    const response = await fetcher(`${base}${encodeURIComponent(domain)}`, {
      method: 'GET',
      headers: { accept: 'application/rdap+json, application/json' },
      cache: 'no-store',
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
    });

    if (response.status === 404) {
      return {
        status: 'available',
        available: true,
        source: 'rdap',
        message: 'No registration record was found. The registrar will make the final availability decision.',
      };
    }
    if (response.ok) {
      return {
        status: 'taken',
        available: false,
        source: 'rdap',
        message: 'This domain has a registration record.',
      };
    }
    return {
      status: 'inconclusive',
      available: null,
      source: 'rdap',
      message: response.status === 429
        ? 'The registry lookup is temporarily rate-limited. Please try again shortly.'
        : 'The registry could not confirm this domain right now. Please try again shortly.',
    };
  } catch (error) {
    console.error('RDAP domain lookup failed:', error);
    return {
      status: 'inconclusive',
      available: null,
      source: 'rdap',
      message: 'The registry lookup could not be reached. Please try again shortly.',
    };
  }
}
