import type { HostingProvider, ProviderCapability, ProviderResult } from './types';

/**
 * Truehost is the selected hosting supplier, but live WHM/cPanel credentials,
 * package identifiers and API behavior have not yet been verified in an active
 * reseller account. Keep this adapter deliberately fail-closed until that work
 * is completed; never simulate successful provisioning.
 */
const notConfigured = <T>(operation: string): ProviderResult<T> => ({
  ok: false,
  code: 'NOT_CONFIGURED',
  message: `Truehost ${operation} is not configured. Verify reseller API access and package mapping before enabling live provisioning.`,
});

export const truehostProvider: HostingProvider = {
  name: 'truehost',
  capabilities: [] as ProviderCapability[],
  async searchDomain() { return notConfigured('domain registration'); },
  async registerDomain() { return notConfigured('domain registration'); },
  async renewDomain() { return notConfigured('domain renewal'); },
  async transferDomain() { return notConfigured('domain transfer'); },
  async getDomainNameservers() { return notConfigured('domain nameserver lookup'); },
  async updateDomainNameservers() { return notConfigured('domain nameserver updates'); },
  async getDomainEppCode() { return notConfigured('EPP retrieval'); },
  async getDomainLock() { return notConfigured('registrar lock lookup'); },
  async updateDomainLock() { return notConfigured('registrar lock updates'); },
  async provisionHosting() { return notConfigured('hosting provisioning'); },
  async getHostingUsage() { return notConfigured('hosting usage'); },
  async getControlPanelUrl() { return notConfigured('control-panel access'); },
  async createMailbox() { return notConfigured('mailbox provisioning'); },
  async getWebmailUrl() { return notConfigured('webmail access'); },
};
