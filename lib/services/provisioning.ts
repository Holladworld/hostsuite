import { createAdminSupabaseClient } from '@/lib/supabase-admin';
import { getProviderByName } from '@/lib/providers';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { DomainContact, ProviderResult } from '@/lib/providers/types';
import { createUptimeRobotMonitor, ensureUptimeRobotEmailAlertContact, getUptimeRobotConfig, validatePublicMonitorUrl } from '@/lib/providers/uptimerobot';

type ServiceInstance = {
  id: string;
  user_id: string;
  order_id: string;
  order_item_id: string;
  product_id: string | null;
  service_type: string;
  service_name: string;
  status: string;
  provider: string | null;
  configuration: Record<string, unknown> | null;
  provider_resource_id: string | null;
  paid_at: string | null;
};

type ProvisionOutcome =
  | { ok: true; status: 'active'; providerResourceId?: string; providerStatus?: string; controlPanelUrl?: string; webmailUrl?: string; expiresAt?: string; renewalDueAt?: string }
  | { ok: false; status: 'provisioning_failed'; code: string; message: string };

function addMonthsUtc(start: Date, months: number): Date {
  const result = new Date(start);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function failure(result: ProviderResult<unknown>): ProvisionOutcome {
  if (result.ok) throw new Error('Expected provider failure result.');
  return { ok: false, status: 'provisioning_failed', code: result.code, message: result.message };
}
function stringConfig(config: Record<string, unknown>, key: string): string | null {
  const value = config[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function productPlanRef(metadata: unknown, providerName: string): string | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const value = metadata as Record<string, unknown>;
  const providerPlans = value.providerPlans && typeof value.providerPlans === 'object'
    ? value.providerPlans as Record<string, unknown>
    : {};
  const providerSpecific = providerPlans[providerName]
    ?? value[`${providerName}PlanRef`]
    ?? value[`${providerName}_plan_ref`];
  if (typeof providerSpecific === 'string' && providerSpecific.trim()) return providerSpecific.trim();

  // Legacy generic plan references were configured for the original WhoGoHost
  // integration. Never reuse one for a different supplier's package namespace.
  if (providerName !== 'whogohost' && providerName !== 'mock') return null;
  const legacy = value.providerPlanRef ?? value.planRef ?? value.plan_id;
  return typeof legacy === 'string' && legacy.trim() ? legacy.trim() : null;
}

function runtimeEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    const runtime = getCloudflareContext().env as unknown as Record<string, string | undefined>;
    for (const [key, value] of Object.entries(runtime)) if (typeof value === 'string') env[key] = value;
  } catch { /* Local Node execution falls back to process.env. */ }
  return env;
}

function providerSetting(providerName: string, suffix: string): string | null {
  const env = runtimeEnvironment();
  const key = `${providerName.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_${suffix}`;
  const value = env[key]?.trim();
  if (value) return value;
  // Keep the existing WhoGoHost nameserver variables working for legacy domain products.
  if (providerName === 'whogohost' || providerName === 'go54') {
    const legacy = env[`WHOGOHOST_${suffix}`]?.trim();
    if (legacy) return legacy;
  }
  return null;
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

async function pointRegisteredDomainToTruehost(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  userId: string,
  domain: string,
): Promise<void> {
  try {
    const ns1 = providerSetting('truehost', 'DEFAULT_NS1');
    const ns2 = providerSetting('truehost', 'DEFAULT_NS2');
    const ns3 = providerSetting('truehost', 'DEFAULT_NS3');
    if (!ns1 || !ns2) {
      console.info('Truehost hosting is active; automatic DNS update skipped because TRUEHOST_DEFAULT_NS1/2 are not configured.');
      return;
    }

    const { data: domainServices, error } = await admin.from('service_instances')
      .select('provider,configuration')
      .eq('user_id', userId)
      .eq('service_type', 'domain')
      .eq('status', 'active');
    if (error) throw error;
    const matchingDomain = (domainServices ?? []).find((service) => {
      const config = service.configuration && typeof service.configuration === 'object'
        ? service.configuration as Record<string, unknown>
        : {};
      return stringConfig(config, 'domain')?.toLowerCase() === domain.toLowerCase()
        || stringConfig(config, 'requestedDomain')?.toLowerCase() === domain.toLowerCase();
    });
    if (!matchingDomain?.provider) return; // External domains are configured by their current registrar/customer.

    const registrar = getProviderByName(matchingDomain.provider);
    if (!registrar.capabilities.includes('domain.nameservers')) return;
    const nameservers = [ns1, ns2, ...(ns3 ? [ns3] : [])];
    const updated = await registrar.updateDomainNameservers(domain, nameservers);
    if (!updated.ok) {
      console.error('Truehost hosting is active but registrar nameserver update failed:', updated.message);
    }
  } catch (error) {
    // DNS pointing is a follow-up task after hosting has been created. It must
    // never make HostSuite retry the paid hosting purchase and create a duplicate.
    console.error('Truehost hosting is active but automatic registrar DNS update needs attention:', error);
  }
}

async function provisionOne(instance: ServiceInstance): Promise<ProvisionOutcome> {
  const config = instance.configuration ?? {};
  const admin = createAdminSupabaseClient();
  const { data: product, error: productError } = instance.product_id
    ? await admin.from('billing_products').select('id,metadata').eq('id', instance.product_id).maybeSingle()
    : { data: null, error: null };
  if (productError) throw productError;
  const productMetadata = product?.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata)
    ? product.metadata as Record<string, unknown> : {};

  if (instance.service_type === 'other' && productMetadata.service_kind === 'availability_monitoring') {
    const websiteUrl = stringConfig(config, 'websiteUrl');
    if (!websiteUrl) {
      return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Website availability monitoring requires a valid website URL.' };
    }
    let monitor;
    let notificationStatus = 'active';
    try {
      const publicUrl = validatePublicMonitorUrl(websiteUrl);
      const hostname = new URL(publicUrl).hostname;
      const uptimeConfig = getUptimeRobotConfig();
      if (!uptimeConfig) throw new Error('UPTIMEROBOT_NOT_CONFIGURED');
      const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(instance.user_id);
      if (authUserError) throw authUserError;
      const customerEmail = authUser.user?.email;
      if (!customerEmail) throw new Error('CUSTOMER_EMAIL_UNAVAILABLE');
      const [customerContact, operationsContact] = await Promise.all([
        ensureUptimeRobotEmailAlertContact(customerEmail),
        ensureUptimeRobotEmailAlertContact(uptimeConfig.operationsEmail),
      ]);
      const contacts = [customerContact, operationsContact];
      if (contacts.some((contact) => contact.status !== 'active')) notificationStatus = 'alert_contact_pending';
      monitor = await createUptimeRobotMonitor({
        websiteUrl: publicUrl,
        friendlyName: `HostSuite · ${hostname}`,
        alertContactIds: contacts.map((contact) => contact.id),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'UptimeRobot monitor setup failed.';
      const code = detail === 'UPTIMEROBOT_NOT_CONFIGURED' ? 'NOT_CONFIGURED'
        : detail === 'INVALID_MONITOR_URL' || detail === 'PRIVATE_MONITOR_URL_NOT_ALLOWED' ? 'INVALID_CONFIGURATION'
          : 'PROVIDER_ERROR';
      return { ok: false, status: 'provisioning_failed', code, message: code === 'NOT_CONFIGURED'
        ? 'UptimeRobot is not connected. Monitoring setup is paused until the provider API key is configured.'
        : code === 'INVALID_CONFIGURATION'
          ? 'Enter a public website URL using HTTP or HTTPS.'
          : 'UptimeRobot could not create the website monitor. The service is paused for safe retry.' };
    }
    const termMonths = Number(productMetadata.term_months ?? 1);
    const paidAt = instance.paid_at ? new Date(instance.paid_at) : new Date();
    const expiresAt = Number.isInteger(termMonths) && termMonths > 0 && termMonths <= 120
      ? addMonthsUtc(paidAt, termMonths).toISOString()
      : undefined;
    return {
      ok: true,
      status: 'active',
      providerResourceId: monitor.id,
      providerStatus: notificationStatus,
      ...(expiresAt ? { expiresAt, renewalDueAt: expiresAt } : {}),
    };
  }

  const provider = getProviderByName(instance.provider);

  if (instance.service_type === 'domain') {
    const domain = stringConfig(config, 'domain') || stringConfig(config, 'requestedDomain');
    const contact = contactConfig(config);
    const suppliedNameservers = Array.isArray(config.nameservers)
      ? config.nameservers.filter((value): value is string => typeof value === 'string' && value.trim().length > 0).map((value) => value.trim())
      : [];
    const ns1 = providerSetting(provider.name, 'DEFAULT_NS1');
    const ns2 = providerSetting(provider.name, 'DEFAULT_NS2');
    // Nameservers are optional at the HostSuite order layer. Use an explicitly
    // selected customer/hosting configuration when present; otherwise let the
    // registrar apply its account defaults if its registration API supports that.
    const nameservers = suppliedNameservers.length >= 2
      ? suppliedNameservers
      : ns1 && ns2 ? [ns1, ns2] : [];
    if (!domain || !contact) {
      return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Domain registration requires the requested domain and complete registrant details.' };
    }
    // RDAP availability is checked before payment. The registrar's registration
    // endpoint is the final authority during fulfilment because availability can
    // change between checkout and registration.
    const result = await provider.registerDomain({ domain, regperiod: 1, nameservers, contacts: { registrant: contact, admin: contact, tech: contact, billing: contact } });
    if (!result.ok) return failure(result);
    return { ok: true, status: 'active', providerResourceId: result.data.externalId, ...(result.data.expiresAt ? { expiresAt: result.data.expiresAt, renewalDueAt: result.data.expiresAt } : {}) };
  }

  if (instance.service_type === 'hosting') {
    const domain = stringConfig(config, 'domain');
    const productMetadata = product?.metadata && typeof product.metadata === 'object' && !Array.isArray(product.metadata) ? product.metadata as Record<string, unknown> : {};
    const planRef = productPlanRef(productMetadata, provider.name);
    if (!domain || !planRef) return { ok: false, status: 'provisioning_failed', code: 'INVALID_CONFIGURATION', message: 'Hosting requires a domain and a provider plan configured in the HostSuite product catalog.' };

    const { data: authUser, error: authUserError } = await admin.auth.admin.getUserById(instance.user_id);
    if (authUserError) throw authUserError;
    const result = await provider.provisionHosting({ customerId: instance.user_id, domain, planRef, email: authUser.user?.email ?? undefined });
    if (!result.ok) return failure(result);
    // When the customer purchases Vobels/Truehost hosting for a domain already
    // registered through HostSuite, point that registrar record at Truehost.
    // Domain-only orders are never forced onto these nameservers.
    if (provider.name === 'truehost') {
      await pointRegisteredDomainToTruehost(admin, instance.user_id, domain);
    }
    // Control-panel sessions are short-lived. Generate them on demand from the authenticated portal, never persist them in service records.
    const termMonths = Number(productMetadata.term_months ?? 0);
    const paidAt = instance.paid_at ? new Date(instance.paid_at) : new Date();
    const expiresAt = Number.isInteger(termMonths) && termMonths > 0 && termMonths <= 120
      ? addMonthsUtc(paidAt, termMonths).toISOString()
      : undefined;
    return {
      ok: true,
      status: 'active',
      providerResourceId: result.data.externalId,
      ...(expiresAt ? { expiresAt, renewalDueAt: expiresAt } : {}),
    };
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
      if (!result.ok) {
        if (resources.length > 0) {
          // Some mailboxes already exist. Preserve their provider IDs and pause
          // automatic retries so a partial order cannot create duplicates.
          const { error: progressError } = await admin.from('service_instances')
            .update({
              provider_resource_id: JSON.stringify(resources),
              provider_status: 'partial_email_provisioning',
            })
            .eq('id', instance.id);
          if (progressError) throw progressError;
          throw new Error(`PARTIAL_EMAIL_PROVISIONING_REQUIRES_RECONCILIATION:${resources.length}`);
        }
        return failure(result);
      }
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
    .select('id,user_id,order_id,order_item_id,product_id,service_type,service_name,status,provider,configuration,provider_resource_id,paid_at')
    .eq('id', serviceInstanceId)
    .maybeSingle();
  if (fetchError) throw fetchError;
  if (!instance) return { ok: false, status: 'provisioning_failed', code: 'NOT_FOUND', message: 'Service instance not found.' };

  // Revalidate the immutable paid-order snapshot before contacting the registrar
  // or hosting provider. The atomic begin_service_provisioning RPC below still
  // owns the concurrency claim and attempt counter.
  const { data: order, error: orderError } = await admin.from('billing_orders')
    .select('id,user_id,status,subtotal,total,discount_total,credit_total,tax_total,payment_fee_total')
    .eq('id', instance.order_id).maybeSingle();
  if (orderError) throw orderError;
  if (!order || order.status !== 'paid' || order.user_id !== instance.user_id) {
    return { ok: false, status: 'provisioning_failed', code: 'UNPAID_OR_MISMATCHED_ORDER', message: 'The service is not linked to a verified paid order.' };
  }

  const { data: orderItem, error: itemError } = await admin.from('billing_order_items')
    .select('id,order_id,product_id,quantity,unit_price,total')
    .eq('id', instance.order_item_id).maybeSingle();
  if (itemError) throw itemError;
  if (!orderItem || orderItem.order_id !== order.id || orderItem.product_id !== instance.product_id
    || Number(orderItem.quantity) <= 0
    || Math.round(Number(orderItem.total) * 100) !== Math.round(Number(orderItem.unit_price) * Number(orderItem.quantity) * 100)) {
    return { ok: false, status: 'provisioning_failed', code: 'ORDER_ITEM_MISMATCH', message: 'The service does not match a valid order-item snapshot.' };
  }

  const { data: orderItems, error: orderItemsError } = await admin.from('billing_order_items')
    .select('total').eq('order_id', order.id);
  if (orderItemsError) throw orderItemsError;
  const itemSubtotal = (orderItems ?? []).reduce((sum, item) => sum + Number(item.total), 0);
  if (Math.round(itemSubtotal * 100) !== Math.round(Number(order.subtotal) * 100)) {
    return { ok: false, status: 'provisioning_failed', code: 'ORDER_SUBTOTAL_MISMATCH', message: 'The paid order subtotal does not match its immutable item snapshots.' };
  }

  const expectedTotal = Number(order.subtotal) - Number(order.discount_total ?? 0)
    - Number(order.credit_total ?? 0) + Number(order.tax_total ?? 0) + Number(order.payment_fee_total ?? 0);
  if (Math.round(expectedTotal * 100) !== Math.round(Number(order.total) * 100)) {
    return { ok: false, status: 'provisioning_failed', code: 'ORDER_TOTAL_MISMATCH', message: 'The paid order total does not match its recorded adjustments.' };
  }

  const { data: product, error: productError } = await admin.from('billing_products')
    .select('id,product_type').eq('id', instance.product_id).maybeSingle();
  if (productError) throw productError;
  if (!product || product.product_type !== instance.service_type) {
    return { ok: false, status: 'provisioning_failed', code: 'PRODUCT_TYPE_MISMATCH', message: 'The service type does not match its catalogue product.' };
  }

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
        provider_status: outcome.providerStatus ?? 'active',
        last_error: null,
        provisioned_at: now,
        expires_at: outcome.expiresAt ?? null,
        renewal_due_at: outcome.renewalDueAt ?? outcome.expiresAt ?? null,
        auto_renew: false,
        renewal_status: (outcome.renewalDueAt ?? outcome.expiresAt) ? 'scheduled' : 'not_scheduled',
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
