import { getTruehostWhmConfig, createTruehostHostingAccount, createTruehostCpanelSession, fetchTruehostAccountSummaryForUser } from './truehost-whm';
import type { HostingProvider, ProviderCapability, ProviderResult } from './types';

const notConfigured = <T>(operation: string): ProviderResult<T> => ({
  ok: false,
  code: 'NOT_CONFIGURED',
  message: `Truehost ${operation} is not configured. Verify the reseller WHM connection and package mapping before enabling this service.`,
});

function megabytes(value: string | null): number | undefined {
  if (!value) return undefined;
  const match = value.trim().match(/^([0-9]+(?:\.[0-9]+)?)\s*([BKMGTP])?$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = (match[2] ?? 'M').toUpperCase();
  const factors: Record<string, number> = { B: 1 / 1048576, K: 1 / 1024, M: 1, G: 1024, T: 1048576, P: 1073741824 };
  return Number.isFinite(amount) ? Math.round(amount * factors[unit]) : undefined;
}

const capabilities: ProviderCapability[] = ['hosting.provision', 'hosting.controlPanel', 'hosting.usage'];

export const truehostProvider: HostingProvider = {
  name: 'truehost',
  capabilities,
  async searchDomain() { return notConfigured('domain search'); },
  async registerDomain() { return notConfigured('domain registration'); },
  async renewDomain() { return notConfigured('domain renewal'); },
  async transferDomain() { return notConfigured('domain transfer'); },
  async getDomainNameservers() { return notConfigured('domain nameserver lookup'); },
  async updateDomainNameservers() { return notConfigured('domain nameserver updates'); },
  async getDomainEppCode() { return notConfigured('EPP retrieval'); },
  async getDomainLock() { return notConfigured('registrar lock lookup'); },
  async updateDomainLock() { return notConfigured('registrar lock updates'); },

  async provisionHosting(input) {
    const config = getTruehostWhmConfig();
    if (!config) return notConfigured('hosting provisioning');
    try {
      const account = await createTruehostHostingAccount(config, { domain: input.domain, planRef: input.planRef, email: input.email });
      return { ok: true, data: { externalId: account.username } };
    } catch (error) {
      return { ok: false, code: 'PROVIDER_ERROR', message: error instanceof Error ? error.message : 'Truehost account creation failed.' };
    }
  },

  async getHostingUsage(externalId) {
    const config = getTruehostWhmConfig();
    if (!config) return notConfigured('hosting usage');
    try {
      const account = await fetchTruehostAccountSummaryForUser(config, externalId);
      return { ok: true, data: { storageMb: megabytes(account.diskUsed) } };
    } catch (error) {
      return { ok: false, code: 'PROVIDER_ERROR', message: error instanceof Error ? error.message : 'Truehost account usage lookup failed.' };
    }
  },

  async getControlPanelUrl(externalId) {
    const config = getTruehostWhmConfig();
    if (!config) return notConfigured('cPanel single sign-on');
    try {
      const url = await createTruehostCpanelSession(config, externalId);
      return { ok: true, data: { url } };
    } catch (error) {
      return { ok: false, code: 'PROVIDER_ERROR', message: error instanceof Error ? error.message : 'Truehost cPanel sign-on could not be created.' };
    }
  },

  async createMailbox() { return { ok: false, code: 'NOT_SUPPORTED', message: 'Mailbox provisioning is not enabled by the Truehost WHM adapter yet.' }; },
  async getWebmailUrl() { return { ok: false, code: 'NOT_SUPPORTED', message: 'Webmail single sign-on is not enabled by the Truehost adapter yet.' }; },
};
