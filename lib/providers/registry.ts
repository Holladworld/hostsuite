import { getHostingProvider, getProviderByName } from './index';
import { getTruehostWhmConfig } from './truehost-whm';
import type { ProviderCapability } from './types';

export type ProviderMode = 'unconfigured' | 'mock' | 'live';

export type HostingProviderStatus = {
  provider: string;
  mode: ProviderMode;
  configured: boolean;
  supportedCapabilities: readonly ProviderCapability[];
  configurationSatisfiedCapabilities: readonly ProviderCapability[];
};

/**
 * Reports configuration readiness only. It does not claim the provider API is
 * reachable or healthy; live health checks belong in a separate bounded probe.
 */
export function getProviderStatus(providerName: string): HostingProviderStatus {
  const provider = getProviderByName(providerName);
  const selected = provider.name;

  if (selected === 'unconfigured' || provider.capabilities.length === 0) {
    return {
      provider: provider.name,
      mode: 'unconfigured',
      configured: false,
      supportedCapabilities: provider.capabilities,
      configurationSatisfiedCapabilities: [],
    };
  }

  if (selected === 'mock') {
    return {
      provider: provider.name,
      mode: 'mock',
      configured: true,
      supportedCapabilities: provider.capabilities,
      configurationSatisfiedCapabilities: provider.capabilities,
    };
  }

  if (selected === 'truehost') {
    const configured = Boolean(getTruehostWhmConfig());
    return {
      provider: provider.name,
      mode: configured ? 'live' : 'unconfigured',
      configured,
      supportedCapabilities: provider.capabilities,
      configurationSatisfiedCapabilities: configured ? provider.capabilities : [],
    };
  }

  if (selected === 'whogohost' || selected === 'go54') {
    const credentialsPresent = Boolean(
      process.env.WHOGOHOST_API_EMAIL?.trim() &&
      process.env.WHOGOHOST_API_KEY?.trim()
    );
    const availabilityRoutePresent = Boolean(process.env.WHOGOHOST_DOMAIN_AVAILABILITY_PATH?.trim());
    const configurationSatisfiedCapabilities = credentialsPresent
      ? provider.capabilities.filter((capability) =>
          capability !== 'domain.search' || availabilityRoutePresent
        )
      : [];

    return {
      provider: provider.name,
      mode: 'live',
      configured: credentialsPresent,
      supportedCapabilities: provider.capabilities,
      configurationSatisfiedCapabilities,
    };
  }

  // A provider adapter must explicitly report capabilities before it can be
  // treated as ready for checkout. Truehost stays unavailable until its API
  // operations and credentials are implemented and verified.
  return {
    provider: provider.name,
    mode: 'unconfigured',
    configured: false,
    supportedCapabilities: provider.capabilities,
    configurationSatisfiedCapabilities: [],
  };
}

/** Backward-compatible status for legacy callers using HOSTING_PROVIDER. */
export function getHostingProviderStatus(): HostingProviderStatus {
  const selected = process.env.HOSTING_PROVIDER?.trim() || 'unconfigured';
  return getProviderStatus(selected);
}

export function hasProviderCapability(capability: ProviderCapability, providerName?: string): boolean {
  const provider = providerName ? getProviderByName(providerName) : getHostingProvider();
  return provider.capabilities.includes(capability);
}

export function requireProviderCapability(capability: ProviderCapability, providerName?: string) {
  const provider = providerName ? getProviderByName(providerName) : getHostingProvider();
  if (!provider.capabilities.includes(capability)) {
    throw new Error(`Provider capability is unavailable: ${capability}`);
  }
  return provider;
}
