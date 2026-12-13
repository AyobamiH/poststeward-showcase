# Cloudflare deployment contract

## Production target

The normal production target is the Cloudflare Worker `poststeward-showcase` serving Static Assets on two Custom Domains:

- `poststeward.com`
- `www.poststeward.com`

`wrangler.domain.jsonc` is the production configuration. It disables `workers.dev` and preview URLs and attaches both hostnames as Custom Domains.

`wrangler.jsonc` exists only as a manually selected diagnostic/recovery target on the account's `workers.dev` subdomain.

## Authentication

The Cloudflare account ID is a non-secret identifier pinned in the deployment workflow. Authentication uses one protected GitHub environment secret:

`CLOUDFLARE_API_TOKEN`

Use a dedicated, least-privilege token for this launch Worker. Do not reuse unrelated product credentials and do not commit the token.

## CI behaviour

Only the first run by the original owner on main may deploy. A site push may preserve the current distribution when both domains already serve the exact reviewed bytes. The protected workflow is the sole deployment entrypoint.

1. The isolated runner checks out the expected commit with persisted credentials off.
2. Node 24 checks the site, scripts and distribution contract.
3. Preparation reads both application releases and the installer pinned to the production commit.
4. Admission compares the prepared hashes with both live origins again. Any drift stops publication.
5. Only the Wrangler 4.130.0 step receives the Cloudflare deployment token.
6. Confirmation rechecks origin health and compares published bytes. Smoke checks run against both public hosts.

Hosted acceptance requires:

- HTTPS success;
- the current continuous-GTM product markers;
- canonical metadata pointing at the apex;
- `product.json` with CLI, HTTP and WebMCP interfaces;
- HSTS, CSP, X-Content-Type-Options, Referrer-Policy, X-Frame-Options, COOP, CORP and Permissions-Policy;
- no private implementation-repository identifier in the rendered page.

## Failure policy

A missing dedicated token fails the job before deployment; a skipped deployment is not accepted as a successful release. A configured token that cannot deploy is a real failure and should be diagnosed at the failing Cloudflare layer.

Workers.dev can be selected manually only for diagnostic isolation. It is not the Product Hunt origin.

## Self-hosted execution

The workflow keeps the existing GitHub Actions checks and the dedicated `showcase`
environment secret. Each job receives a fresh repository-scoped JIT runner in an
ephemeral container. The runner has no host mount, Docker socket, SSH agent or
user credential store. A separate network namespace rejects private and metadata
address ranges. The registration credential is piped into the container and is
not persisted to a file.

Trusted main jobs and owner-authored pull requests from this repository use the
`poststeward-showcase` label. Fork pull requests and other actors retain the hosted
runner path. They never enter the owner machine. The container is discarded after
each job, including between verification and environment-secret deployment.

The listener implementation is in `ops/actions-runner/`. It reuses the already
verified PostSteward Node 24 runner and egress images, pinned to their installed
image IDs. Its service, network, containers and repository registration are
separate from the product release and monitoring runners.

For a reviewed release, dispatch Deploy showcase once from main. Select the custom-domain target. Supply the approved Showcase SHA, production and beta revisions and their respective runtime tree SHA-256 values. Recheck approval before any new dispatch after a failure.

## Scheduled reconciliation

The three-hourly reconciliation workflow checks distribution drift. It cannot dispatch a release. On a mismatch, investigate the persistent distribution issue, recover the affected origin and obtain review for a new release. Preserve mode refuses changed or expired assets. Confirm both domains and a clean isolated installation after promotion.

Check the actual run history separately for missing slots. A scheduled workflow cannot report its own absence. Keep the existing isolated runner and the independent host watch. Do not infer scheduler health from matching manifests.

## Automatic release metadata maintenance

The application checks each environment on its existing hourly clock. Seven days before expiry it can refresh the two dates of the approved channel for a further 30 days. A customer request never renews anything. The protected Showcase snapshot fixes all non-date fields, including the archive, installer release, runtime digest and Git tree. Both public domains read the same application record. A different revision stays outside distribution until reviewed. An expired response, invalid date, redirect or inconsistent identity fails closed.

The existing scheduled confirmation and independent host clock fail if either channel reaches five days remaining. Keep the host copy of the reconciliation script in sync at rollout. Inspect the persistent incident and the source Worker alert if this happens. Resolve drift at its source. Do not edit expiry dates, repoint the channel or dispatch a deployment from a scheduled check.

Deploy this reader under the existing protected site workflow. The source Workers must have the freshness migration and code, with fresh channel builds admitted through the existing release process. Verify the first real scheduled renewal, exact public equality and clean installs. Legacy deployments cannot renew themselves. If a channel already expired, recover through a newly reviewed release.
