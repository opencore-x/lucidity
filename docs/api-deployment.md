# API deployment

The API runs on the shared DigitalOcean Droplet; its PostgreSQL database remains on Neon. [Deploy API](../.github/workflows/api-deploy.yml) replaces Render's former deployment and pre-deploy migration hooks.

## Triggers and checks

Follow the [development workflow](development-workflow.md): feature PRs target
`dev` and do not package or deploy the API. Relevant ready promotion/hotfix PRs to
`main` run API tests and package the Linux archive within `Prerelease`, without
production credentials. Relevant `main` pushes deploy only when a passing receipt
matches that exact source tree. Deployment reuses the candidate archive, retaining
its original `SOURCE_REVISION`, rather than repeating its build and tests.
Documentation-only and mobile-only changes skip deployment. API packages,
database migrations, shared dependencies, infrastructure and root build inputs
remain in its path filter.

Each build uses Linux amd64, Node 24, the repository's pinned pnpm version and a disposable PostgreSQL 17 service. The release archive contains the checked revision, compiled packages, Linux dependencies and checksums. The migration runner must also load from the packaged dependency tree. API integration tests cannot silently skip for lack of a test database.

Production runs are serialized with `cancel-in-progress: false` so a newer push
does not interrupt a migration. The deploy job only runs for `main` in
`opencore-x/lucidity`. Diagnostic packaging on other branches uses `api-package.yml`;
it cannot authorize deployment. Missing approval or expired artifacts fail closed.

## GitHub configuration

Set these in the repository or the `production-api` environment:

| Kind | Name | Value or purpose |
| --- | --- | --- |
| Variable | `API_DEPLOY_HOST` | `68.183.179.14` |
| Variable | `API_DEPLOY_USER` | Optional; defaults to `deploy` |
| Variable | `API_FIREWALL_ID` | `0e8202e0-dc37-4383-a362-b3a6e64ac82a` |
| Secret | `API_SSH_PRIVATE_KEY` | SSH key already authorized for the Droplet's deploy account |
| Secret | `API_SSH_KNOWN_HOSTS` | Independently verified host-key entry for `API_DEPLOY_HOST` |
| Secret | `DIGITALOCEAN_API_TOKEN` | Token allowed to read the existing firewall and add/remove its rules |

The deployment account needs write access to `/opt/apps/lucidity-api` and the existing non-interactive `sudo docker compose` access. The server already holds production configuration in its protected `api.env`. **Do not copy the Neon password or `DATABASE_URL` into GitHub:** migrations run on the Droplet and reuse that file. No new database or database credentials are required.

To enable Cloudflare Web Analytics on the public Lucidity product page, put the `lucidity.build` site's public beacon token in `CLOUDFLARE_WEB_ANALYTICS_TOKEN` in `api.env` before deploying. Obtain it from [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/get-started/) under Manage site. Use the value shown in the browser snippet, never an API credential. Verify the beacon runs at `https://lucidity.build/` and that the setup page does not load it.

For homepage traffic, open the `lucidity.build` site in Web Analytics and report
page views with Host `lucidity.build`, Path `/`, and Exclude Bots set to Yes.
Compare complete UTC days using the same filters before and after a rollout.
Use Referer for external sources when the browser provides one.
[Web Analytics dimensions](https://developers.cloudflare.com/web-analytics/data-metrics/dimensions/)

Use the `lucidity.my` zone's HTTP requests for `/` on `lucidity.my` and
`www.lucidity.my` to check that the legacy addresses are still receiving
traffic and returning redirects. Those edge counts include automated requests.
The DNS-only `lucidity.build` homepage reports through the browser beacon.
[Cloudflare zone analytics](https://developers.cloudflare.com/analytics/faq/about-analytics/)

The action records the runner's public IPv4 address, temporarily adds only that `/32` to inbound SSH port 22, and removes it in an `always()` cleanup step with retries. Pre-existing entries are preserved. It never opens SSH to all addresses, and it verifies the saved host key rather than trusting an in-job key scan. If a runner disappears before cleanup can execute, remove the temporary `/32` printed by the firewall step using the [DigitalOcean remove-rules command](https://docs.digitalocean.com/reference/doctl/reference/compute/firewall/remove-rules/).

On 25 October 2026, all three secrets and three variables above were configured and verified in the `production-api` environment, with deployments restricted to the `main` branch. The workflow becomes available for automatic production deployment after it reaches `main`. The previously reported hosted-runner billing block remains external to the workflow; build/deploy failures are not ignored. The separate Mac mini runner project is not a dependency of this workflow.

## Release sequence

1. Build and test, including real migration repeatability/rollback and simulated deployment failures.
2. Transfer the archive over verified SSH and validate its checksum, source revision and file checksums.
3. Run the release's migration script in a separate container on the Droplet using `api.env`. A migration failure leaves the serving API unchanged.
4. Start the release with its matching Compose configuration and wait for container health. Failed startup restores the previous release and Compose configuration.
5. Check the public HTTPS health endpoint and remove temporary SSH access.

The host deploy lock and database migration lock prevent concurrent work. The migration runner verifies applied journal hashes, rejects older releases whose schema is behind the database, and uses Neon's direct connection for session locks/timeouts. Older historical ledger entries are retained. See the [host runbook](../infra/api/README.md) for details.

Rollback restores API code/configuration; it does not undo committed database migrations. Schema changes must remain compatible with the previous release. A public health-check failure fails the workflow for investigation; only the container health check triggers automatic rollback. Authentication, sync and real phone/computer conversations need their own release verification.

## Manual runs

```sh
# Deploy the approved archive for current main.
gh workflow run api-deploy.yml --ref main -f deploy=true

# Check that current main has valid approval without deploying.
gh workflow run api-deploy.yml --ref main -f deploy=false

# Full verification and fresh artifacts for a release retry.
gh workflow run prerelease.yml --ref main

# Diagnostic packaging only, not release approval.
gh workflow run api-package.yml --ref dev
```

The release verifier requires current `main`, not an outdated queued commit. Start
a new manual run for current main after the approval workflow finishes. Receipts
last 30 days and API archives 7 days; reverify when either expires. A verified host
release directory is retained for retries and rollback; repeated uploads do not
replace an existing release directory.

## Previous Render setup

Render service `srv-d5tgaep4tr6s73b6jdag` previously deployed API changes from `main` and ran `pnpm --filter @lucidity/db db:migrate` before starting the app. Its historical filters remain in [infra/render-api-build-filter.json](../infra/render-api-build-filter.json). That service was suspended after the DigitalOcean move. Editing those filters does not configure DigitalOcean or GitHub Actions.
