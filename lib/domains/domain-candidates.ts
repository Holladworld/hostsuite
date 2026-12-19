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
