const COMMON_RDAP_TLDS = [
  '.com', '.net', '.org', '.biz', '.info', '.co', '.io', '.ai', '.app', '.dev',
  '.me', '.tv', '.xyz', '.online', '.site', '.store', '.tech', '.africa',
  '.uk', '.co.uk', '.org.uk', '.ca', '.us', '.de', '.fr', '.in',
  '.com.au', '.co.za', '.org.ng', '.name.ng', '.edu.ng', '.gov.ng',
  '.net.ng', '.sch.ng', '.mobi.ng', '.com.ng', '.ng',
];

function validLabel(value: string): boolean {
  return value.length >= 1 && value.length <= 63
    && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value);
}

/** Exact domains are checked through RDAP independently of catalogue pricing. */
export function domainCandidates(query: string, supportedTlds: string[]): string[] | null {
  if (query.length > 253 || !query) return null;

  if (query.includes('.')) {
    const parts = query.split('.');
    if (parts.length < 2 || parts.some((part) => !validLabel(part))) return null;
    return [query];
  }

  if (!validLabel(query)) return null;
  const tlds = Array.from(new Set([...supportedTlds, ...COMMON_RDAP_TLDS]))
    .sort((a, b) => b.length - a.length);
  return tlds.map((tld) => query + tld);
}
