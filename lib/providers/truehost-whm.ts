import { randomBytes } from 'node:crypto';
import { getCloudflareContext } from '@opennextjs/cloudflare';

export type TruehostWhmConfig = {
  host: string;
  username: string;
  token: string;
};

export type TruehostAccountSummary = {
  username: string;
  domain: string | null;
  owner: string | null;
  plan: string | null;
  ip: string | null;
  email: string | null;
  suspended: boolean;
  diskUsed: string | null;
  diskLimit: string | null;
  bandwidthLimit: string | null;
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function asText(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'yes';
}

function runtimeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    const runtime = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    for (const [key, value] of Object.entries(runtime)) if (typeof value === 'string') env[key] = value;
  } catch { /* Local Node execution falls back to process.env. */ }
  return env;
}

export function getTruehostWhmConfig(env: NodeJS.ProcessEnv = runtimeEnvironment()): TruehostWhmConfig | null {
  const host = env.TRUEHOST_WHM_HOST?.trim().toLowerCase();
  const username = env.TRUEHOST_WHM_USERNAME?.trim();
  const token = env.TRUEHOST_WHM_API_TOKEN?.trim();

  // Host must be a hostname or IPv4 address only. Never accept a caller-supplied
  // URL, port, path, or query string; TLS verification remains enabled.
  const validHost = Boolean(host)
    && host!.length <= 253
    && !host!.includes('://')
    && !/[\s/:?#@]/.test(host!)
    && /^[a-z0-9.-]+$/.test(host!)
    && !host!.startsWith('.')
    && !host!.endsWith('.');

  if (!validHost || !username || !token) return null;
  return { host: host!, username, token };
}

export function buildTruehostAccountSummaryUrl(host: string, username: string): string {
  const url = new URL(`https://${host}:2087/json-api/accountsummary`);
  url.searchParams.set('api.version', '1');
  url.searchParams.set('user', username);
  return url.toString();
}

export function parseTruehostAccountSummary(payload: unknown): TruehostAccountSummary {
  const root = asRecord(payload);
  const metadata = asRecord(root.metadata);
  if (Number(metadata.result) !== 1) {
    throw new Error('WHM did not confirm the account summary request.');
  }

  const data = asRecord(root.data);
  const accounts = Array.isArray(data.acct) ? data.acct : [];
  const account = asRecord(accounts[0]);
  const username = asText(account.user);
  if (!username) throw new Error('WHM returned an empty account summary.');

  return {
    username,
    domain: asText(account.domain),
    owner: asText(account.owner),
    plan: asText(account.plan),
    ip: asText(account.ip),
    email: asText(account.email),
    suspended: asBoolean(account.suspended),
    diskUsed: asText(account.diskused),
    diskLimit: asText(account.disklimit),
    bandwidthLimit: asText(account.maxbw),
  };
}

/** Read-only verification against WHM. Never disables TLS checks or follows redirects. */
export async function fetchTruehostAccountSummary(
  config: TruehostWhmConfig,
  fetcher: typeof fetch = fetch,
): Promise<TruehostAccountSummary> {
  const url = buildTruehostAccountSummaryUrl(config.host, config.username);
  const response = await fetcher(url, {
    method: 'GET',
    headers: {
      Authorization: `whm ${config.username}:${config.token}`,
      Accept: 'application/json',
    },
    // Cloudflare Workers supports manual redirects without requiring the
    // fetch_redirect_error compatibility flag. Never follow WHM redirects,
    // because that could send the Authorization header to another host.
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });

  if (response.status >= 300 && response.status < 400) {
    throw new Error('WHM redirected the API request. Check the configured WHM hostname and HTTPS certificate.');
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error('WHM rejected the API token or the token lacks the account-summary privilege.');
  }
  if (!response.ok) {
    throw new Error(`WHM returned HTTP ${response.status}.`);
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('WHM returned an invalid JSON response.');
  }
  return parseTruehostAccountSummary(payload);
}


type WhmPayload = JsonRecord & { data?: unknown; metadata?: unknown };

async function callWhmApi(
  config: TruehostWhmConfig,
  functionName: string,
  parameters: Record<string, string> = {},
  fetcher: typeof fetch = fetch,
): Promise<WhmPayload> {
  if (!/^[a-z][a-z0-9_]*$/i.test(functionName)) throw new Error('Invalid WHM API function.');
  const url = new URL(`https://${config.host}:2087/json-api/${functionName}`);
  url.searchParams.set('api.version', '1');
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, value);
  const response = await fetcher(url.toString(), {
    method: 'GET',
    headers: { Authorization: `whm ${config.username}:${config.token}`, Accept: 'application/json' },
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status >= 300 && response.status < 400) throw new Error('WHM redirected the API request. Check the configured WHM hostname and HTTPS certificate.');
  if (response.status === 401 || response.status === 403) throw new Error('WHM rejected the API token or the token lacks the required privilege.');
  if (!response.ok) throw new Error(`WHM returned HTTP ${response.status}.`);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('WHM returned invalid JSON.'); }
  const root = asRecord(payload);
  const metadata = asRecord(root.metadata);
  if (Number(metadata.result) !== 1) throw new Error(asText(metadata.reason) ?? 'WHM did not confirm the requested operation.');
  return root as WhmPayload;
}

function packageNames(payload: WhmPayload): string[] {
  const data = asRecord(payload.data);
  const raw = data.pkg ?? data.pkgs ?? data.packages;
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.flatMap((item) => {
      if (typeof item === 'string') return [item.trim()];
      const record = asRecord(item);
      const name = asText(record.name ?? record.pkg ?? record.package);
      return name ? [name] : [];
    }).filter(Boolean)));
  }
  return Object.keys(asRecord(raw)).filter(Boolean);
}

export type TruehostPackageDetails = {
  name: string;
  diskQuotaMb: number | null | undefined;
  bandwidthLimitMb: number | null | undefined;
  ftpAccounts: number | null | undefined;
  emailAccounts: number | null | undefined;
  databases: number | null | undefined;
  subdomains: number | null | undefined;
  addonDomains: number | null | undefined;
  parkedDomains: number | null | undefined;
  emailQuotaMb: number | null | undefined;
  theme: string | null;
  featureList: string | null;
};

function packageLimit(pkg: JsonRecord, ...keys: string[]): number | null | undefined {
  const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(pkg, candidate));
  if (!key) return undefined;
  const value = pkg[key];
  if (value === null || value === '' || String(value).toLowerCase() === 'unlimited') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  // cPanel treats zero as unlimited for these package quotas/counts.
  return parsed === 0 ? null : parsed;
}

/** Read the real resource limits configured on a named WHM package. */
export function parseTruehostPackageDetails(payload: unknown, name: string): TruehostPackageDetails {
  const root = asRecord(payload);
  const data = asRecord(root.data);
  const pkg = asRecord(data.pkg);
  if (Object.keys(pkg).length === 0) throw new Error(`WHM did not return package details for ${name}.`);
  return {
    name,
    diskQuotaMb: packageLimit(pkg, 'QUOTA', 'quota'),
    bandwidthLimitMb: packageLimit(pkg, 'BWLIMIT', 'bwlimit'),
    ftpAccounts: packageLimit(pkg, 'MAXFTP', 'maxftp'),
    emailAccounts: packageLimit(pkg, 'MAXPOP', 'maxpop'),
    databases: packageLimit(pkg, 'MAXSQL', 'maxsql'),
    subdomains: packageLimit(pkg, 'MAXSUB', 'maxsub'),
    addonDomains: packageLimit(pkg, 'MAXADDON', 'maxaddon'),
    parkedDomains: packageLimit(pkg, 'MAXPARK', 'maxpark'),
    emailQuotaMb: packageLimit(pkg, 'MAXEMAILACCTQUOTA', 'max_emailacct_quota'),
    theme: asText(pkg.CPMOD ?? pkg.cpmod),
    featureList: asText(pkg.FEATURELIST ?? pkg.featurelist),
  };
}

export async function fetchTruehostPackageDetails(
  config: TruehostWhmConfig,
  packageName: string,
  fetcher: typeof fetch = fetch,
): Promise<TruehostPackageDetails> {
  if (!packageName.trim()) throw new Error('A WHM package name is required.');
  const payload = await callWhmApi(config, 'getpkginfo', { pkg: packageName }, fetcher);
  return parseTruehostPackageDetails(payload, packageName);
}

/** Read package names configured in this reseller's WHM account. */
export async function fetchTruehostPackages(config: TruehostWhmConfig, fetcher: typeof fetch = fetch): Promise<string[]> {
  return packageNames(await callWhmApi(config, 'listpkgs', {}, fetcher));
}

/** Create a cPanel account using an existing WHM package. */
export async function createTruehostHostingAccount(
  config: TruehostWhmConfig,
  input: { domain: string; planRef: string; email?: string },
  fetcher: typeof fetch = fetch,
): Promise<{ username: string }> {
  const domainStem = input.domain.split('.')[0].toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'client';
  const packages = await fetchTruehostPackages(config, fetcher);
  if (!packages.includes(input.planRef)) throw new Error('The selected hosting package is not present in the connected Truehost WHM account.');
  const username = `hs${domainStem}${randomBytes(2).toString('hex')}`.slice(0, 16);
  // WHM generates a secure account password when createacct is not given one.
  // Do not put a generated password in query parameters (URLs may be logged).
  const params: Record<string, string> = { username, domain: input.domain, plan: input.planRef };
  if (input.email) params.contactemail = input.email;
  const payload = await callWhmApi(config, 'createacct', params, fetcher);
  const data = asRecord(payload.data);
  return { username: asText(data.user ?? data.username) ?? username };
}

/** Generate a short-lived cPanel SSO URL; no customer password is stored in HostSuite. */
export async function createTruehostCpanelSession(
  config: TruehostWhmConfig,
  username: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const payload = await callWhmApi(config, 'create_user_session', { user: username, service: 'cpaneld', preferred_domain: config.host }, fetcher);
  const data = asRecord(payload.data);
  const rawUrl = asText(data.url);
  if (!rawUrl) throw new Error('WHM did not return a cPanel single-sign-on URL.');
  const sessionUrl = new URL(rawUrl);
  if (sessionUrl.protocol !== 'https:' || sessionUrl.hostname !== config.host || sessionUrl.port !== '2083') {
    throw new Error('WHM returned an unexpected cPanel login destination.');
  }
  return sessionUrl.toString();
}

/** Read a customer account through the reseller's WHM account-summary privilege. */
export async function fetchTruehostAccountSummaryForUser(
  config: TruehostWhmConfig,
  username: string,
  fetcher: typeof fetch = fetch,
): Promise<TruehostAccountSummary> {
  const url = new URL(`https://${config.host}:2087/json-api/accountsummary`);
  url.searchParams.set('api.version', '1');
  url.searchParams.set('user', username);
  const response = await fetcher(url.toString(), {
    method: 'GET',
    headers: { Authorization: `whm ${config.username}:${config.token}`, Accept: 'application/json' },
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status >= 300 && response.status < 400) throw new Error('WHM redirected the account-summary request.');
  if (response.status === 401 || response.status === 403) throw new Error('WHM rejected the API token or account-summary privilege.');
  if (!response.ok) throw new Error(`WHM returned HTTP ${response.status}.`);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('WHM returned invalid account-summary JSON.'); }
  return parseTruehostAccountSummary(payload);
}
