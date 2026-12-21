import { mockProvider } from './mock';
import { truehostProvider } from './truehost';
import { unconfiguredProvider } from './unconfigured';
import { whogohostProvider } from './whogohost';
import type { HostingProvider } from './types';

const providers: Record<string, HostingProvider> = {
  mock: mockProvider,
  truehost: truehostProvider,
  whogohost: whogohostProvider,
  go54: whogohostProvider,
  unconfigured: unconfiguredProvider,
  // Manually fulfilled hosting uses a saved cPanel URL; unsupported automated
  // operations safely resolve to the unconfigured adapter.
  manual: unconfiguredProvider,
};

/** Resolve the provider pinned to a service instance. */
export function getProviderByName(providerName: string | null | undefined): HostingProvider {
  const provider = providerName?.trim().toLowerCase();
  if (!provider) return unconfiguredProvider;
  const adapter = providers[provider];
  if (!adapter) throw new Error(`Unknown hosting provider: ${provider}`);
  return adapter;
}

/**
 * Legacy selector retained for older call sites. New service fulfilment should
 * resolve the provider pinned on the service instance with getProviderByName.
 */
export function getHostingProvider(): HostingProvider {
  const provider = (process.env.HOSTING_PROVIDER?.trim() || 'unconfigured').toLowerCase();
  return getProviderByName(provider);
}
