# HostSuite Provider Integration

## Goal
HostSuite is the customer-facing control layer. Supplier/provider implementations stay behind adapters so changing a registrar, hosting provider, email provider, or deployment target does not require rewriting customer flows.

## Current state
WhoGoHost/Go54 has **not** been hard-coded as a live provisioning integration because the reseller/API capabilities and credentials have not yet been verified. The Truehost WHM adapter now has a first, read-only connection check; hosting provisioning remains disabled until package mapping and lifecycle operations are verified.

## Provider layers
- `domain`: search, register, renew, transfer, DNS, nameservers, contacts, expiry
- `hosting`: provision, suspend, unsuspend, usage, control-panel access
- `email`: mailbox creation, password/reset, webmail, MX/SPF/DKIM/DMARC status
- `deployment`: deploy project, deployment status, custom domain mapping

Each provider should implement only the capabilities it actually supports. Unsupported operations return a typed `NOT_SUPPORTED` result rather than pretending the action succeeded.

## Security
Provider API credentials are server-only. Never put them in `NEXT_PUBLIC_*`, browser code, generated projects, or customer-visible responses. Store secrets in the deployment platform's encrypted secret store. HostSuite should persist provider account identifiers and non-secret metadata, not raw provider passwords/tokens.

The Truehost connection check is available only to an authenticated HostSuite administrator at `GET /api/admin/providers/truehost/connection`. It performs a read-only WHM `accountsummary` request over HTTPS on port 2087. TLS verification is not disabled, redirects are rejected, and the API token is sent only in the Authorization header.

## Truehost WHM configuration
Configure these values on the **HostSuite Worker** in Cloudflare:

| Name | Cloudflare setting | Value |
| --- | --- | --- |
| `TRUEHOST_WHM_API_TOKEN` | Secret | The WHM API token |
| `TRUEHOST_WHM_HOST` | Variable | Truehost's SSL-valid WHM server hostname only; no scheme, port or path |
| `TRUEHOST_WHM_USERNAME` | Variable | The reseller WHM username |

The WHM server hostname must match a valid TLS certificate for port 2087. Do not use the HTTP-only IP URL Truehost initially supplied, and do not bypass certificate validation. If Truehost has not provided the secure hostname, ask support for the exact hostname to use for WHM API access over HTTPS on port 2087.

## What the first check proves
A successful response proves that HostSuite can authenticate to WHM and retrieve the reseller account summary. It does not yet prove that HostSuite can create, suspend, unsuspend, or manage customer cPanel accounts. Those operations remain disabled until they are implemented and tested separately.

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
