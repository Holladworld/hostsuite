import { describe, expect, it } from 'vitest';
import { parseTruehostPackageDetails } from '../../lib/providers/truehost-whm';

describe('Truehost WHM package details', () => {
  it('parses package quotas and treats cPanel zero limits as unlimited', () => {
    const result = parseTruehostPackageDetails({
      metadata: { result: 1 },
      data: { pkg: {
        QUOTA: 1024,
        BWLIMIT: 10240,
        MAXFTP: 5,
        MAXPOP: 5,
        MAXSQL: 5,
        MAXSUB: 5,
        MAXADDON: 0,
        MAXPARK: 0,
        CPMOD: 'jupiter',
        FEATURELIST: 'default',
      } },
    }, 'Premium Webhosting');

    expect(result.diskQuotaMb).toBe(1024);
    expect(result.bandwidthLimitMb).toBe(10240);
    expect(result.ftpAccounts).toBe(5);
    expect(result.emailAccounts).toBe(5);
    expect(result.databases).toBe(5);
    expect(result.subdomains).toBe(5);
    expect(result.addonDomains).toBeNull();
    expect(result.parkedDomains).toBeNull();
    expect(result.theme).toBe('jupiter');
  });

  it('rejects missing package details instead of guessing limits', () => {
    expect(() => parseTruehostPackageDetails({ metadata: { result: 1 }, data: {} }, 'Missing')).toThrow();
  });
});
