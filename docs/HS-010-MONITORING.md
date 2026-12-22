# HS-010 — Website monitoring

## Implemented in the integration branch

- Provider adapter for UptimeRobot API v3 with server-side credentials; customer-facing routes do not receive the provider API key.
- Paid individual monitoring service is provisioned only after verified payment. Subscription inclusion is checked separately from individual service instances.
- Customer and Vobels operations email contacts are assigned to each monitor. Customer email notifications can be switched off without removing the Vobels operations contact.
- HTTPS webhook integration is created or refreshed through the provider API. Down and recovery events are sent to the HostSuite webhook endpoint using a dedicated bearer secret.
- The webhook endpoint validates the bearer secret, maps the provider monitor ID to an active paid monitoring service, ignores unknown/expired monitors, and stores idempotent incident events.
- Durable incident history is returned only for the signed-in customer's own active monitoring service instances.
- Customer notification preferences control provider email alerts and in-dashboard status-change alerts.
- Public website URLs are validated server-side; localhost, private IPv4 ranges and credential-bearing URLs are rejected.
- Customer dashboard at `/portal/monitoring` shows current status, last-day uptime ratio, current-state duration, latest provider incident, stored incident history, notification preferences and service expiry.
- Self-service sale is disabled until the account API, verified Vobels operations email contact and secure webhook integration are confirmed.

## Required Cloudflare configuration

- `UPTIMEROBOT_API_KEY` — account API key with permission to create monitors, alert contacts and webhook integrations. Store as a Worker secret; never expose it to the browser.
- `UPTIMEROBOT_OPERATIONS_EMAIL` — Vobels operations mailbox that receives outage and recovery notifications. Configure as a Worker variable.
- `UPTIMEROBOT_WEBHOOK_SECRET` — randomly generated secret of at least 32 characters. Store as a Worker secret. Configure the same value as the Authorization bearer token on the UptimeRobot webhook integration.
- `UPTIMEROBOT_WEBHOOK_URL` — HTTPS URL for the production HostSuite endpoint, normally `https://hostsuite.vobels.com.ng/api/webhooks/uptimerobot`. Configure as a Worker variable.
- Ensure the operations mailbox can receive and complete the UptimeRobot email-contact verification.
- Confirm the UptimeRobot account has sufficient monitor capacity and a plan that supports API-managed Webhook integrations. UptimeRobot's current help documentation lists Webhook integrations for Team and Scale plans.

The individual monitoring product remains inactive until live account configuration and the real down/up test are complete. The API key, operations email, webhook secret and production webhook URL must all be configured before production purchases are enabled.

## Monitoring behaviour

- Checks are created as HTTP monitors with a five-minute interval.
- UptimeRobot sends email alerts directly to the assigned contacts. The customer must verify their alert-contact email before notifications can be delivered.
- Webhook events are authenticated, deduplicated by provider event identity and written to the monitoring incident history table.
- HostSuite stores the provider monitor ID on the paid service instance. Customer requests can retrieve only monitors and incident history attached to their own active service instances.
- Monitor inventory is cached briefly to reduce account API usage. The portal refreshes status approximately once per minute while visible.
- Disabling customer email alerts removes only the customer's email contact from that monitor; Vobels operations alerts remain assigned.
- Disabling dashboard alerts suppresses in-app status-change toasts. It does not stop incident history from being recorded.

## Remaining live validation gates

- Create and verify the Vobels-owned UptimeRobot account, API key, operations email contact and webhook integration.
- Run a real test-site down/up cycle and confirm both UptimeRobot email delivery and HostSuite incident-history persistence.
- Verify customer email preference changes against the live provider and test webhook replay/deduplication.
- Complete automated renewal, cancellation and monitor removal when a paid monitoring term expires or is cancelled.
- Confirm the actual UptimeRobot plan supports webhook integrations before enabling sales.

## Backup boundary

UptimeRobot is an uptime monitor, not a backup provider. Automated backups require a separate verified backup source and off-site destination. Do not advertise automated backup completion until the provider, storage, retention and restore process have been tested.
