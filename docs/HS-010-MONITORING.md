# HS-010 — Website monitoring

## Implemented in the integration branch

- UptimeRobot API v3 client for HTTP monitors, account verification and email alert contacts.
- Paid individual monitoring service is provisioned only after payment confirmation.
- Customer email and Vobels operations email are assigned as alert contacts; UptimeRobot sends verification, outage and recovery emails.
- Public website URLs are validated server-side; localhost, private IPv4 ranges and credential-bearing URLs are rejected.
- Customer dashboard at `/portal/monitoring` shows current status, last-day uptime ratio, current-state duration, latest incident and service expiry.
- Dashboard data is scoped to the signed-in customer and active monitoring service instances.
- The dashboard refreshes while open and displays an in-app alert when a monitor changes between online and down.
- Self-service sale is disabled until the UptimeRobot API connection is verified.

## Required Cloudflare configuration

- `UPTIMEROBOT_API_KEY` — account API key with permission to create monitors and email alert contacts. Store as a Worker secret; never expose it to the browser.
- `UPTIMEROBOT_OPERATIONS_EMAIL` — Vobels operations mailbox that should receive the same outage and recovery notifications as the customer. Configure as a Worker variable.
- Ensure the operations mailbox can receive and complete the UptimeRobot email-contact verification.
- Confirm the UptimeRobot account has sufficient monitor capacity for active customer services.

The individual monitoring product remains inactive until its monthly customer price is approved. After approval, it can be enabled for customers only when both configuration values exist and the account API check succeeds at checkout. The API key and operations email must be configured before enabling production purchases.

## Monitoring behaviour

- Checks are created as HTTP monitors with a five-minute interval.
- The customer email contact and operations email contact are both assigned to each monitor.
- UptimeRobot sends email alerts directly to the assigned contacts. The customer must verify the alert contact email before notifications can be delivered.
- HostSuite stores the UptimeRobot monitor ID on the paid service instance. Customer requests can only retrieve monitors attached to their own active service instances.
- Monitor inventory is cached briefly to reduce account API usage. The portal refreshes status approximately once per minute while visible.

## Still outstanding

- Live API verification using the production UptimeRobot account and a real customer email.
- End-to-end paid purchase, monitor creation, contact verification, outage and recovery alert testing.
- Automated renewal and monitor removal when a paid monitoring term expires or is cancelled.
- A background incident sync for notifications when the customer portal is closed. Direct UptimeRobot email alerts are enabled, but in-dashboard toast alerts only appear while the portal is open.

## Backup boundary

UptimeRobot is an uptime monitor, not a backup provider. Automated backups require a separate verified backup source and off-site destination. Do not advertise automated backup completion until the provider, storage, retention and restore process have been tested.
