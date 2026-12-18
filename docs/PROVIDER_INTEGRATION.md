# HostSuite Provider Integration

## Goal
HostSuite is the customer-facing control layer. Supplier/provider implementations stay behind adapters so changing a registrar, hosting provider, email provider, or deployment target does not require rewriting customer flows.

## Current state
WhoGoHost remains the domain registrar adapter; its external availability-check endpoint is not required. Domain availability is checked independently through registry RDAP. The Truehost WHM adapter supports package discovery, cPanel account creation, account summaries, and short-lived cPanel SSO. A HostSuite hosting product is eligible for checkout only after it is explicitly mapped to a package returned by the connected WHM account.

## Provider layers
- `domain`: search, register, renew, transfer, DNS, nameservers, contacts, expiry
- `hosting`: provision, suspend, unsuspend, usage, control-panel access
- `email`: mailbox creation, password/reset, webmail, MX/SPF/DKIM/DMARC status
- `deployment`: deploy project, deployment status, custom domain mapping

Each provider should implement only the capabilities it actually supports. Unsupported operations return a typed `NOT_SUPPORTED` result rather than pretending the action succeeded.

## Security
Provider API credentials are server-only. Never put them in `NEXT_PUBLIC_*`, browser code, generated projects, or customer-visible responses. Store secrets in the deployment platform's encrypted secret store. HostSuite should persist provider account identifiers and non-secret metadata, not raw provider passwords/tokens.

The Truehost connection check is available only to an authenticated HostSuite administrator at `GET /api/admin/providers/truehost/connection`. It reads the reseller's configured WHM package list over HTTPS on port 2087. The package mapping workspace is available under Admin → Operations Center → Hosting setup. It reads the actual WHM package names and saves the selected name to the hosting product's `metadata.providerPlans.truehost` field while setting `metadata.hostingProvider` to `truehost`. The API token is sent only in the Authorization header; TLS verification is not disabled and redirects are rejected.

## Truehost WHM configuration
Configure these values on the **HostSuite Worker** in Cloudflare:

| Name | Cloudflare setting | Value |
| --- | --- | --- |
| `TRUEHOST_WHM_API_TOKEN` | Secret | The WHM API token |
| `TRUEHOST_WHM_HOST` | Variable | Truehost's SSL-valid WHM server hostname only; no scheme, port or path |
| `TRUEHOST_WHM_USERNAME` | Variable | The reseller WHM username |

The WHM server hostname must match a valid TLS certificate for port 2087. Do not use the HTTP-only IP URL Truehost initially supplied, and do not bypass certificate validation. If Truehost has not provided the secure hostname, ask support for the exact hostname to use for WHM API access over HTTPS on port 2087.

## What the first check proves
A successful response proves that HostSuite can authenticate to WHM and retrieve the reseller's configured package list. It does not prove that customer account creation, suspension, unsuspension, or ongoing account management will succeed against the live provider. Those operations must be verified separately; automated tests use mocked WHM responses and never create a live account.

## Deployment verification
After a change is pushed to `main`, verify that Cloudflare records a new **Production** deployment for the matching commit and that the deployment completes successfully. A successful GitHub build alone does not confirm that the Cloudflare Worker was deployed.

## WhoGoHost / Go54 setup later
Verify from official documentation/account support:
1. reseller API availability and authentication method
2. domain registration/renewal/transfer endpoints
3. DNS management capabilities
4. hosting provisioning/control-panel endpoints
5. email/mailbox provisioning API, if available
6. suspension/unsuspension and renewal hooks
7. usage/quota information
8. webhook/event support
9. API rate limits
10. reseller terms and permitted automation

Only after verification should a live provider adapter be enabled.


## Domain availability lookup

The public domain search and domain checkout use RDAP rather than WhoGoHost's unsupported reseller availability endpoint. HostSuite reads the IANA RDAP DNS bootstrap registry (`https://data.iana.org/rdap/dns.json`) and selects the authoritative registry endpoint by longest matching suffix. The `.ng` registry endpoint (`https://rdap.nic.net.ng/`) is used for Nigerian domains, including `.com.ng`, `.org.ng`, and `.net.ng`, when required.

Only an authoritative RDAP `404` is interpreted as available and a valid domain object response (`200`) as registered. Rate limits, redirects, malformed responses, unsupported extensions, and registry/network errors are inconclusive and must never be shown as available. RDAP is checked during public search and again during checkout before payment is initialized. It is deliberately not repeated after payment: the registrar's registration endpoint is the final authority during fulfilment and may reject a domain if its status changes between checkout and registration.

RDAP bootstrap data is cached in the Worker isolate for six hours. The current implementation does not use DNS as a registration-status authority and does not depend on a WHOIS TCP lookup.
