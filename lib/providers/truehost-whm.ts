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

export function getTruehostWhmConfig(env: NodeJS.ProcessEnv = process.env): TruehostWhmConfig | null {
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
