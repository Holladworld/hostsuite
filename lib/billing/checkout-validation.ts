import { z } from 'zod';
import { getProviderByName } from '../providers';
import { getProviderStatus } from '../providers/registry';
import type { ProviderCapability } from '../providers/types';
import { fetchTruehostPackageDetails, fetchTruehostPackages, getTruehostWhmConfig } from '../providers/truehost-whm';
import { lookupDomainAvailability } from '../domains/rdap';

const domainSchema = z.string().trim().toLowerCase().min(4).max(253).regex(
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
  'Enter a valid domain name.',
);

const contactSchema = z.object({
  firstname: z.string().trim().min(1).max(100),
  lastname: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  phonenumber: z.string().trim().min(7).max(32),
  address1: z.string().trim().min(3).max(200),
  address2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().min(1).max(100),
  zipcode: z.string().trim().min(1).max(24),
  country: z.string().trim().min(2).max(56),
  companyname: z.string().trim().max(150).optional(),
}).strict();

const configSchema = z.object({
  serviceType: z.enum(['domain', 'hosting', 'email', 'website', 'managed_service']).optional(),
  setupKind: z.enum(['email_setup', 'wordpress_install', 'wordpress_config']).optional(),
  helpRequested: z.boolean().optional(),
  managementMode: z.enum(['self', 'hostsuite', 'help']).optional(),
  mode: z.enum(['existing', 'new']).optional(),
  domain: domainSchema.optional(),
  websiteUrl: z.string().trim().url().max(500).optional(),
  businessName: z.string().trim().min(2).max(160).optional(),
  businessLocation: z.string().trim().min(2).max(200).optional(),
  domainSource: z.enum(['existing', 'new']).optional(),
  searchQuery: z.string().trim().max(253).optional(),
  requestedDomain: domainSchema.optional(),
  expectedDomainPrice: z.number().positive().max(100000000).optional(),
  domainContact: contactSchema.optional(),
  nameservers: z.array(z.string().trim().min(3).max(253).regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i)).min(2).max(5).optional(),
  emailAddresses: z.array(z.string().trim().email().max(254)).max(25).optional(),
}).strict();

const provisionableTypes = new Set(['domain', 'hosting', 'email', 'website', 'managed_service', 'individual_service']);

type CheckoutValidationDiagnostic = { rule: string; issueCodes?: string[]; issuePaths?: string[] };

function validationFailure(error: string, rule: string, issues?: Array<{ code: string; path: PropertyKey[] }>) {
  return {
    ok: false as const,
    error,
    diagnostic: {
      rule,
      ...(issues?.length ? {
        issueCodes: issues.map((issue) => issue.code),
        issuePaths: issues.map((issue) => issue.path.map(String).join('.')),
      } : {}),
    } satisfies CheckoutValidationDiagnostic,
  };
}

export function validateCheckoutItemConfiguration(
  productType: string,
  quantity: number,
  rawMetadata: unknown,
): { ok: true; quantity: number; metadata: Record<string, unknown> } | { ok: false; error: string; diagnostic: CheckoutValidationDiagnostic } {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    return validationFailure('Quantity must be a whole number between 1 and 100.', 'quantity.integer_range');
  }
  if (['domain', 'hosting', 'email', 'website', 'managed_service', 'individual_service'].includes(productType) && quantity !== 1) {
    return validationFailure('Services must be purchased one at a time.', 'quantity.single_unit_service');
  }

  if (!provisionableTypes.has(productType)) {
    if (rawMetadata && typeof rawMetadata === 'object' && Object.keys(rawMetadata).length > 0) {
      return validationFailure('This product does not accept customer-supplied fulfilment settings.', 'metadata.not_allowed_for_product');
    }
    return { ok: true, quantity, metadata: {} };
  }

  const parsed = configSchema.safeParse(rawMetadata ?? {});
  if (!parsed.success) return validationFailure('The service configuration contains unsupported or invalid fields.', 'configuration.schema', parsed.error.issues);
  const config = parsed.data;
  if (config.serviceType && config.serviceType !== productType) {
    return validationFailure('The selected service type does not match the product.', 'service_type.matches_product');
  }

  if (productType === 'individual_service') {
    return { ok: true, quantity, metadata: {
      ...(config.domain ? { domain: config.domain } : {}),
      ...(config.websiteUrl ? { websiteUrl: config.websiteUrl } : {}),
      ...(config.businessName ? { businessName: config.businessName } : {}),
      ...(config.businessLocation ? { businessLocation: config.businessLocation } : {}),
    } };
  }

  if (productType === 'managed_service') {
    if (!config.setupKind || !config.domain) return validationFailure('Choose a setup service and enter the domain it will use.', 'managed_service.setup_and_domain_required');
    const domain = config.domain;
    const addresses = Array.from(new Set((config.emailAddresses ?? []).map((address) => address.toLowerCase())));
    if (config.setupKind === 'email_setup' && (!addresses.length || addresses.some((address) => address.split('@')[1]?.toLowerCase() !== domain))) {
      return validationFailure('Enter at least one email address using the selected domain.', 'managed_service.email_addresses_match_domain');
    }
    return { ok: true, quantity, metadata: { domain, managementMode: config.helpRequested ? 'help' : 'self', ...(addresses.length ? { emailAddresses: addresses } : {}) } };
  }

  if (productType === 'domain') {
    const domain = config.domain ?? config.requestedDomain;
    if (!domain || !config.domainContact) {
      return validationFailure('Domain registration requires a valid domain and complete registrant details.', 'domain.domain_and_registrant_required');
    }
    return {
      ok: true,
      quantity,
      metadata: {
        serviceType: 'domain',
        managementMode: config.managementMode ?? 'self',
        mode: 'new',
        domain,
        domainSource: 'new',
        requestedDomain: domain,
        domainContact: config.domainContact,
        ...(config.nameservers ? { nameservers: config.nameservers } : {}),
      },
    };
  }

  if (productType === 'hosting') {
    if (!config.domain) return validationFailure('Hosting requires a valid domain name.', 'hosting.domain_required');
    return {
      ok: true,
      quantity,
      metadata: {
        serviceType: 'hosting',
        managementMode: config.managementMode ?? 'self',
        mode: config.mode ?? 'existing',
        domain: config.domain,
        domainSource: config.mode ?? 'existing',
      },
    };
  }

  if (productType === 'email') {
    if (config.mode === 'new') return validationFailure('Connect an existing domain before purchasing email. Domain registration must be completed separately.', 'email.new_domain_not_supported');
    if (!config.domain || !config.emailAddresses?.length) {
      return validationFailure('Email setup requires a valid domain and at least one email address.', 'email.domain_and_addresses_required');
    }
    const domainPart = config.domain;
    if (config.emailAddresses.some((address) => address.split('@')[1]?.toLowerCase() !== domainPart)) {
      return validationFailure('Every email address must use the selected domain.', 'email.addresses_match_domain');
    }
    return {
      ok: true,
      quantity,
      metadata: {
        serviceType: 'email',
        managementMode: config.managementMode ?? 'self',
        domain: config.domain,
        emailAddresses: Array.from(new Set(config.emailAddresses.map((address) => address.toLowerCase()))),
      },
    };
  }

  return {
    ok: true,
    quantity,
    metadata: {
      serviceType: 'website',
      managementMode: config.managementMode ?? 'self',
      ...(config.domain ? { domain: config.domain } : {}),
    },
  };
}

export function getCanonicalAppUrl(path: string): string {
  const configured = process.env.APP_BASE_URL;
  if (!configured) throw new Error('APP_BASE_URL_NOT_CONFIGURED');
  const base = new URL(configured);
  if (base.protocol !== 'https:' && process.env.NODE_ENV === 'production') {
    throw new Error('APP_BASE_URL_MUST_USE_HTTPS');
  }
  return new URL(path, base).toString();
}

/** Verify domain availability server-side before creating a payable order. */
export function getProductProviderName(productType: string, rawMetadata: unknown): string {
  const metadata = rawMetadata && typeof rawMetadata === 'object'
    ? rawMetadata as Record<string, unknown>
    : {};
  const key = productType === 'domain' ? 'domainProvider'
    : productType === 'hosting' ? 'hostingProvider'
    : productType === 'email' ? 'emailProvider'
    : null;
  const selected = key && typeof metadata[key] === 'string' ? (metadata[key] as string).trim().toLowerCase() : '';
  if (selected) {
    return ['whogohost', 'go54', 'truehost', 'mock', 'unconfigured'].includes(selected)
      ? selected
      : 'unconfigured';
  }
  return productType === 'domain' ? 'whogohost' : 'unconfigured';
}

/** Ensure the selected priced product matches the extension being registered. */
export function domainMatchesProductExtension(domain: string, rawMetadata: unknown): boolean {
  const metadata = rawMetadata && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
    ? rawMetadata as Record<string, unknown>
    : {};
  const tld = typeof metadata.tld === 'string' ? metadata.tld.trim().toLowerCase() : '';
  if (!tld) return false;
  const suffix = tld.startsWith('.') ? tld : `.${tld}`;
  return domain.trim().toLowerCase().endsWith(suffix)
    && domain.trim().toLowerCase().length > suffix.length;
}

export async function verifyDomainAvailability(domain: string, _providerName?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await lookupDomainAvailability(domain, fetch, { cache: false });
  if (result.status === 'indeterminate') return { ok: false, error: result.message };
  if (result.status === 'registered') return { ok: false, error: 'This domain is no longer available. Search for another domain before continuing.' };
  return { ok: true };
}

/** Confirm that a hosting product points to a package that exists on its live provider. */
export async function verifyHostingProductPlan(providerName: string, rawMetadata: unknown): Promise<boolean> {
  const metadata = rawMetadata && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
    ? rawMetadata as Record<string, unknown>
    : {};
  const providerPlans = metadata.providerPlans && typeof metadata.providerPlans === 'object' && !Array.isArray(metadata.providerPlans)
    ? metadata.providerPlans as Record<string, unknown>
    : {};
  const specific = providerPlans[providerName] ?? metadata[`${providerName}PlanRef`] ?? metadata[`${providerName}_plan_ref`];
  let planRef = typeof specific === 'string' ? specific.trim() : '';
  if (!planRef && (providerName === 'mock' || providerName === 'whogohost' || providerName === 'go54')) {
    const legacy = metadata.providerPlanRef ?? metadata.planRef ?? metadata.plan_id;
    planRef = typeof legacy === 'string' ? legacy.trim() : '';
  }
  if (!planRef) return false;

  const status = getProviderStatus(providerName);
  if (!status.supportedCapabilities.includes('hosting.provision')
    || !status.configurationSatisfiedCapabilities.includes('hosting.provision')) return false;
  if (providerName === 'truehost') {
    const config = getTruehostWhmConfig();
    if (!config) return false;
    try {
      const packages = await fetchTruehostPackages(config);
      if (!packages.includes(planRef)) return false;
      const actual = await fetchTruehostPackageDetails(config, planRef);
      const resources = metadata.resources && typeof metadata.resources === 'object' && !Array.isArray(metadata.resources)
        ? metadata.resources as Record<string, unknown>
        : {};
      const expected = {
        diskQuotaMb: Number(resources.diskGb) * 1024,
        bandwidthLimitMb: Number(resources.bandwidthGb) * 1024,
        ftpAccounts: Number(resources.ftpAccounts),
        emailAccounts: Number(resources.emailAccounts),
        databases: Number(resources.databases),
        subdomains: Number(resources.subdomains),
        addonDomains: Number(resources.addonDomains),
      };
      const satisfies = (limit: number | null | undefined, required: number) =>
        Number.isFinite(required) && required >= 0 && limit !== undefined && (limit === null || limit >= required);
      return Object.entries(expected).every(([key, required]) =>
        satisfies(actual[key as keyof typeof actual] as number | null | undefined, required));
    } catch (error) {
      console.error('Truehost package verification failed:', error instanceof Error ? error.message : error);
      return false;
    }
  }
  return status.mode === 'mock' || status.mode === 'live';
}

/** Return a customer-safe reason when the configured supplier cannot fulfil this product. */
export function getCheckoutProviderBlock(productType: string, providerName = getProductProviderName(productType, null)): string | null {
  // GO54 is a candidate supplier, not a verified HostSuite integration yet.
  // Do not expose domain products as purchasable merely because WhoGoHost
  // credentials happen to be present in the Worker environment.
  if (productType === 'domain' && providerName === 'go54') {
    return 'Domain registration is temporarily unavailable while this supplier connection is being verified.';
  }

  const requirements: Record<string, ProviderCapability[]> = {
    domain: ['domain.register'],
    hosting: ['hosting.provision'],
    email: ['email.mailbox'],
  };
  if (productType === 'website') return 'Website deployment is not yet available for automated checkout.';
  const required = requirements[productType];
  if (!required) return 'This product does not yet have a verified online fulfilment workflow. Please contact HostSuite for assistance.';

  const status = getProviderStatus(providerName);
  if (status.mode === 'unconfigured') return 'This service is not available for online purchase yet. Please contact HostSuite for assistance.';
  if (status.mode === 'mock' && process.env.NODE_ENV === 'production') return 'This service is not available for online purchase yet.';
  if (required.some((capability) => !status.supportedCapabilities.includes(capability)
    || !status.configurationSatisfiedCapabilities.includes(capability))) {
    return 'The configured supplier cannot currently fulfil this service online. Please contact HostSuite for assistance.';
  }
  return null;
}
