import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getHostingProvider } from '@/lib/providers';
import type { DomainContact, ProviderResult } from '@/lib/providers/types';

type ServiceInstance = {
  id: string;
  user_id: string;
  order_item_id: string;
  product_id: string | null;
  service_type: string;
  service_name: string;
  status: string;
  provider: string | null;
  configuration: Record<string, unknown> | null;
  provider_resource_id: string | null;
};

type ProvisionOutcome =
  | { ok: true; status: 'active'; providerResourceId?: string; controlPanelUrl?: string; webmailUrl?: string }
  | { ok: false; status: 'provisioning_failed'; code: string; message: string };

function failure(result: ProviderResult<unknown>): ProvisionOutcome {
  if (result.ok) throw new Error('Expected provider failure result.');
  return { ok: false, status: 'provisioning_failed', code: result.code, message: result.message };
}
function stringConfig(config: Record<string, unknown>, key: string): string | null {
  const value = config[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function productPlanRef(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const value = (metadata as Record<string, unknown>).providerPlanRef ?? (metadata as Record<string, unknown>).planRef ?? (metadata as Record<string, unknown>).plan_id;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function contactConfig(config: Record<string, unknown>): DomainContact | null {
  const raw = config.domainContact;
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const required = ['firstname', 'lastname', 'email', 'address1', 'city', 'state', 'zipcode', 'country', 'phonenumber'];
  if (!required.every((key) => typeof value[key] === 'string' && (value[key] as string).trim())) return null;
  return {
    firstname: value.firstname as string,
    lastname: value.lastname as string,
    fullname: `${value.firstname} ${value.lastname}`,
    companyname: typeof value.companyname === 'string' ? value.companyname : undefined,
    email: value.email as string,
    address1: value.address1 as string,
    address2: typeof value.address2 === 'string' ? value.address2 : undefined,
    city: value.city as string,
    state: value.state as string,
    zipcode: value.zipcode as string,
    country: value.country as string,
    phonenumber: value.phonenumber as string,
  };
}

async function provisionOne(instance: ServiceInstance): Promise<ProvisionOutcome> {
  const provider = getHostingProvider();
  const config = instance.configuration ?? {};
  const admin = createAdminSupabaseClient();
  const { data: product, error: productError } = instance.product_id
    ? await admin.from('billing_products').select('id,metadata').eq('id', instance.product_id).maybeSingle()
    : { data: null, error: null };
  if (productError) throw productError;

  if (instance.service_type === 'domain') {
    const domain = stringConfig(config, 'domain') || stringConfig(config, 'requestedDomain');
    const contact = contactConfig(config);
    const ns1 = process.env.WHOGOHOST_DEFAULT_NS1?.trim();
    const ns2 = process.env.WHOGOHOST_DEFAULT_NS2?.trim();
    if (!domain || !contact || !ns1 || !ns2) {
      return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Domain registration requires the requested domain, complete registrant details, and two configured provider nameservers.' };
    }
    // Recheck at fulfilment: a domain can become unavailable after checkout.
    const availability = await provider.searchDomain(domain);
    if (!availability.ok) return failure(availability);
    if (!availability.data.available) {
      return { ok: false, status: 'provisioning_failed', code: 'DOMAIN_NO_LONGER_AVAILABLE', message: 'The domain is no longer available. HostSuite must contact the customer about alternatives or a refund.' };
    }
    const result = await provider.registerDomain({ domain, regperiod: 1, nameservers: [ns1, ns2], contacts: { registrant: contact, admin: contact, tech: contact, billing: contact } });
    if (!result.ok) return failure(result);
    return { ok: true, status: 'active', providerResourceId: result.data.externalId };
  }

  if (instance.service_type === 'hosting') {
    const domain = stringConfig(config, 'domain');
    const planRef = productPlanRef(product?.metadata);
    if (!domain || !planRef) return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Hosting requires a domain and a provider plan configured in the HostSuite product catalog.' };

    const result = await provider.provisionHosting({ customerId: instance.user_id, domain, planRef });
    if (!result.ok) return failure(result);
    const panel = await provider.getControlPanelUrl(result.data.externalId);
    return { ok: true, status: 'active', providerResourceId: result.data.externalId, ...(panel.ok ? { controlPanelUrl: panel.data.url } : {}) };
  }

  if (instance.service_type === 'email') {
    const domain = stringConfig(config, 'domain');
    const addresses = Array.isArray(config.emailAddresses)
      ? config.emailAddresses.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      : [];
    if (!domain || addresses.length === 0) return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Email requires a domain and at least one email address.' };

    const resources: string[] = [];
    for (const mailbox of addresses) {
      const localPart = mailbox.includes('@') ? mailbox.slice(0, mailbox.indexOf('@')) : mailbox;
      const result = await provider.createMailbox({ customerId: instance.user_id, domain, mailbox: localPart });
      if (!result.ok) return failure(result);
      resources.push(result.data.externalId);
    }
    const webmail = resources[0] ? await provider.getWebmailUrl(resources[0]) : null;
    return { ok: true, status: 'active', providerResourceId: JSON.stringify(resources), ...(webmail?.ok ? { webmailUrl: webmail.data.url } : {}) };
  }

  return { ok: false, status: 'provisioning_failed', code: 'NOT_SUPPORTED', message: `Provisioning for ${instance.service_type} is not implemented by the current provider adapter.` };
}

export async function provisionServiceInstance(serviceInstanceId: string): Promise<ProvisionOutcome> {
  const admin = createAdminSupabaseClient();
  const { data: instance, error: fetchError } = await admin
    .from('service_instances')
    .select('id,user_id,order_item_id,product_id,service_type,service_name,status,provider,configuration,provider_resource_id')
    .eq('id', serviceInstanceId)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!instance) return { ok: false, status: 'provisioning_failed', code: 'NOT_FOUND', message: 'Service instance not found.' };
  if (instance.status === 'active') return { ok: true, status: 'active', providerResourceId: instance.provider_resource_id ?? undefined };
  if (instance.status !== 'paid' && instance.status !== 'provisioning_failed') return { ok: false, status: 'provisioning_failed', code: 'INVALID_STATE', message: `Service is ${instance.status} and cannot be provisioned.` };

  const { data: attemptNo, error: beginError } = await admin.rpc('begin_service_provisioning', { p_service_instance_id: serviceInstanceId });
  if (beginError) throw beginError;
  if (attemptNo === null) return { ok: false, status: 'provisioning_failed', code: 'BUSY', message: 'Provisioning is already in progress or the service is not ready.' };

  let providerCompleted = false;
  try {
    const outcome = await provisionOne(instance as ServiceInstance);
    const now = new Date().toISOString();
    if (!outcome.ok) {
      const { error: instanceUpdateError } = await admin.from('service_instances')
        .update({ status: 'provisioning_failed', last_error: `${outcome.code}: ${outcome.message}` })
        .eq('id', serviceInstanceId);
      if (instanceUpdateError) throw instanceUpdateError;
      const { error: attemptUpdateError } = await admin.from('provisioning_attempts')
        .update({ status: 'failed', error_code: outcome.code, error_message: outcome.message, finished_at: now })
        .eq('service_instance_id', serviceInstanceId).eq('attempt_no', attemptNo);
      if (attemptUpdateError) throw attemptUpdateError;
      return outcome;
    }

    providerCompleted = true;
    const { error: instanceUpdateError } = await admin.from('service_instances')
      .update({
        status: 'active',
        provider_resource_id: outcome.providerResourceId ?? null,
        control_panel_url: outcome.controlPanelUrl ?? null,
        provider_status: 'active',
        last_error: null,
        provisioned_at: now,
      })
      .eq('id', serviceInstanceId);
    if (instanceUpdateError) {
      console.error('Provider completed but HostSuite could not persist the service resource', instanceUpdateError);
      return { ok: false, status: 'provisioning_failed', code: 'RECONCILIATION_REQUIRED', message: 'The provider may have completed this service, but HostSuite could not save its resource details. Manual reconciliation is required before retrying.' };
    }

    const { error: attemptUpdateError } = await admin.from('provisioning_attempts')
      .update({ status: 'succeeded', finished_at: now })
      .eq('service_instance_id', serviceInstanceId).eq('attempt_no', attemptNo);
    if (attemptUpdateError) {
      console.error('Service is active but its provisioning attempt record could not be completed', attemptUpdateError);
      return { ok: false, status: 'provisioning_failed', code: 'RECONCILIATION_REQUIRED', message: 'The provider service is active, but its attempt record needs reconciliation.' };
    }
    return outcome;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected provisioning error.';
    if (providerCompleted) {
      console.error('Provider succeeded but local fulfilment persistence needs reconciliation', error);
      return { ok: false, status: 'provisioning_failed', code: 'RECONCILIATION_REQUIRED', message: 'The provider may have completed this service. HostSuite has paused automatic retries to prevent duplicate provisioning; manual reconciliation is required.' };
    }

    // A thrown network/provider error has an unknown external outcome. Keep the
    // instance in "provisioning" so a retry cannot accidentally buy/register it twice.
    const { error: stateError } = await admin.from('service_instances')
      .update({ status: 'provisioning', last_error: `PROVIDER_OUTCOME_UNKNOWN: ${message}` })
      .eq('id', serviceInstanceId);
    if (stateError) console.error('Unable to record unknown provider outcome', stateError);
    const { error: attemptError } = await admin.from('provisioning_attempts')
      .update({ error_code: 'PROVIDER_OUTCOME_UNKNOWN', error_message: message, finished_at: null })
      .eq('service_instance_id', serviceInstanceId).eq('attempt_no', attemptNo);
    if (attemptError) console.error('Unable to record unknown provisioning attempt', attemptError);
    return { ok: false, status: 'provisioning_failed', code: 'PROVIDER_OUTCOME_UNKNOWN', message: 'The provider response was inconclusive. Automatic retries are paused to prevent duplicate provisioning; manual reconciliation is required.' };
  }
}
