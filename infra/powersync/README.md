# Lucidity task replication

PowerSync 1.27.0 distributes the task domain from PostgreSQL to an account's SQLite database. Writes still go through Lucidity's authenticated API and its operation receipts. Notes and Card Studio keep their existing storage paths. The implementation and production API migrations are merged; iOS 0.8.0 is in TestFlight with task sync disabled. Production PowerSync is live on DigitalOcean; beta mobile activation follows under M13. Hosting is tracked in #491, under #471. See the [current rollout checkpoint](../../docs/mobile-sync-design.md).

The source is the existing Neon database. PowerSync stores its buckets in a separate PostgreSQL database on the sync host. `compose.yaml` exposes the service only on `127.0.0.1:8080`; the host's HTTPS reverse proxy forwards the chosen sync hostname there, including streaming responses without buffering or a short request timeout. PostgreSQL storage has no published port. DigitalOcean account preferences remain in the shared hosting record and task #471.

`Dockerfile` installs the exact npm service version with the checked-in lockfile. The Docker Hub service image did not yet offer a 1.27.0 tag when checked, so this builds the tested package instead of silently using an older `latest` image. Node 24 and PostgreSQL 16.15 base images are pinned by digest. The CI workflow builds this image and runs real application replication acceptance against it; the same commands can run on a disposable remote builder. Local development uses the same published Node service without building Docker images. The fresh remote build from main `43fbef7f` passes all 14 assertion groups and supersedes the older GitHub container artifact that predates the JSON-null correction. The image embeds the exact tested Sync Rules and service configuration.

## Current deployment, 6 October

Production sync runs at `https://sync.lucidity.my` on the approved DigitalOcean
host. The production API stays on Render at `https://api.lucidity.my`; only
`POWERSYNC_URL` and its dedicated signing key were added to that existing service.
Render deployment `dep-db2imtd9fdbs739ia4cg` is live. Production Neon project
`super-heart-71162262` now has logical replication enabled. Role `lucidity_sync`
has SELECT on the five projection tables, no administrator membership or elevated
attributes except REPLICATION. Slot `powersync_1_fe8c` is active. Its credential
is trusted infrastructure because WAL access is broader than table grants.

Production Compose is under `/opt/apps/lucidity-sync`, with owner-only
`compose.production.env`. `Caddyfile.production` is installed; public readiness
returns 200. The initial snapshot includes 774 tasks, 39 projects, 36 milestones,
182 occurrences and 42 access rows. After staging shutdown the host has 1,352 MiB
available RAM, zero swap use, and approximately 107 / 52 MiB used by PowerSync /
storage. This is an initial observation, not a sustained capacity promise.

All staging containers are stopped. Its private storage backup is
`/opt/apps/backups/staging-sync-storage-20261006.sql.gz`; its volume, protected
configuration and Neon source data remain. Only the confirmed inactive staging
slot `powersync_1_2d8e` was dropped. Neon physical slots are unchanged. Both
staging HTTPS hostnames return 503. A future rehearsal needs fresh sync storage
and a fresh source snapshot; the retained old volume no longer has its source
slot and must not be restarted blindly. Staging can now suspend; the active
production subscriber keeps production compute awake.

The bootstrap/staging observations below record the earlier rehearsal. Current
mobile release state is in the linked rollout checkpoint.

The [production receipt](test/results/production-2026-10-06.json) verifies exact
authorized projections for two real accounts, zero SDK errors and no pending
uploads. One uses an existing Clerk session and the real API credential endpoint;
the other uses a short-lived infrastructure-signed token, explicitly recorded.
The check performs no task/project mutations. Native writes were verified against
isolated staging before activation.

## Host bootstrap and staging rehearsal

`cloud-init.yaml` provisions Ubuntu 24.04 with Docker, Compose, Caddy, a key-only
`deploy` login, bounded container/system logs and 2 GiB of swap. Supply the
operator's SSH public key through the Droplet creation API; no credentials belong
in user-data. Attach a cloud firewall before creation: SSH only from the
operator's current IP, public TCP 80/443, and outbound access for package pulls,
Neon and certificate issuance. Enable DigitalOcean monitoring separately.

The approved Singapore 1 vCPU / 2 GiB host is `opencore-apps-sgp1`
(`68.183.179.14`, Droplet `606642548`). On 6 October, cloud-init completed,
schema and shell validation passed, and a separate `deploy` SSH session verified
password authentication disabled, Docker/Compose/Caddy running, swap active and
no public database listener. The idle host had 1,581 MiB available memory and
44 GiB free disk. These are bootstrap measurements, not service capacity tests.
The initial Caddy configuration deliberately returns HTTP 503 until DNS and
service configuration are ready. Keep the production sync build flag disabled.

Check `sudo cloud-init status --long` before deploying. Ubuntu's SSH socket
activation may not create `/run/sshd` before bootstrap validates the config;
the script creates it explicitly. Keep the private SSH key and environment files
outside Git. If the operator's public IP changes, update the narrow firewall
rule through DigitalOcean before reconnecting.

For staging, use Compose project `lucidity-sync-staging`,
`POWERSYNC_BIND_PORT=8081`, a separate protected environment file, and
`PS_JWKS_URL=https://api-sync-staging.lucidity.my/api/sync/keys`. The explicit
project name isolates its storage volume and network from production. The
staging API must use its separate Neon project and listen only on loopback port
3002 (or publish its container port only there).

`compose.staging.yaml` adds that API using the verified image's Node runtime and
the checksum-verified API archive. Set `STAGING_API_ROOT` to its extracted root;
create `infra/powersync/staging-api.mjs` as an empty mount target inside that root.
Copy the two Compose files and `staging-api.mjs` to the deployment directory.
Keep `api.staging.env` owner-only there, containing only `NODE_ENV=production`,
the staging owner `DATABASE_URL`, approved Clerk publishable/secret keys,
`POWERSYNC_URL=https://sync-staging.lucidity.my`, and a dedicated
`POWERSYNC_PRIVATE_KEY` (PEM newlines may be literal `\n`). Do not copy a production
environment file. The separate Compose environment contains the replication URL,
storage password, image, bind port, API archive path and JWKS URL.

Run both files with the explicit staging project:

```sh
sudo docker compose --env-file compose.staging.env -p lucidity-sync-staging \
  -f compose.yaml -f compose.staging.yaml config --quiet
sudo docker compose --env-file compose.staging.env -p lucidity-sync-staging \
  -f compose.yaml -f compose.staging.yaml up -d
```

The staging entry point refuses any database hostname/name/owner or sync endpoint
other than the isolated rehearsal environment. It exposes only task, project,
milestone, user, search and sync routes through the real API. It runs no background
workers or room sockets; account deletion and unrelated integrations return 403.
This protects the live Clerk identities used for native sign-in. The container
runs without root or Linux capabilities, with a read-only filesystem, loopback
binding and a 384 MiB memory cap. Public root/JWKS checks return 200, anonymous
task/credential requests return 401, and a wrong-database startup check fails
before loading the API. This is a staging-only entry point, not the production API.

After DNS points to the host, validate and install `Caddyfile.staging` as
`/etc/caddy/Caddyfile`, then reload Caddy. It provisions HTTPS for the three
hostnames, forwards staged sync with immediate streaming flushes, and leaves
`sync.lucidity.my` returning 503. An HTTPS certificate alone does not establish
service readiness. Keep this staging configuration until the activation gates
below pass; production eventually forwards to loopback 8080.

The [remote build receipt](test/results/digitalocean-2026-10-06.json) records the
source, image ID, input hashes, archive hashes and 14 passing assertion groups.
The checked image is loaded on the host as `lucidity-powersync:43fbef7f`;
checksummed service/API archives remain in `/opt/apps/artifacts`. The retained
API imports and serves its root health response with Docker networking disabled.
The temporary builder, its firewall
and its tag were deleted and absence verified on 6 October at 14:38 UTC. Only
the approved $12/month host remains; GitHub billing was unchanged.

DNS and HTTPS were verified at 15:40 UTC on 6 October; see the
[endpoint receipt](test/results/digitalocean-https-2026-10-06.json). All three
DNS-only A records point to the host with TTL Auto, and public certificate and
hostname validation passes. `Caddyfile.staging` is installed. Production returns
the intended 503 placeholder. The original staging 502 responses were replaced
by healthy API and PowerSync services after Neon setup. Normal migrations,
effective role checks, the initial snapshot and all three PowerSync probes pass.
The [hosted acceptance receipt](test/results/hosted-staging-2026-10-06.json)
records ten passing groups through the public HTTPS endpoints, using the mobile
schema/store/connector and real Node SDK. Offline project/task creation survives
a SQLite restart and uploads through Neon's WebSocket transactions; numbering,
project moves, lost acknowledgments, external writes and revocation/recovery pass.
A fresh 1,100-task snapshot converged in 3.304 seconds in the final run.

Thirty host samples during preceding runs retained at least 1,144.8 MiB available
memory, with at most 0.8 MiB swap used and no PowerSync OOM kill. PowerSync reached
96.53% of one CPU in the short burst. This supports this small rehearsal, not a
sustained load or five-application capacity claim. Native hosted acceptance
remains before production activation. Production replication and store sync flags
remain off.

The [restart receipt](test/results/hosted-restart-2026-10-06.json) additionally
verifies stopping PowerSync, restarting its PostgreSQL storage, then starting
PowerSync with the same persistent volume. A queued task uploads afterward, and
an already-connected member resumes downloads automatically. All eleven groups
pass; six SDK error events occur during the deliberate outage. This is service
recovery evidence, not a physical phone's background-execution guarantee.

The [populated backfill rehearsal](test/results/neon-backfill-2026-10-06.json)
upgraded a separate disposable database on staging's fixed 0.25-CU compute from
the 61-entry journal through migration 0060 to all 65 entries through 0064.
The synthetic workload contains 5,000 tasks, 9,200 occurrences, 20 projects,
108 memberships, 100 milestones and ten users; all counts survive and all task
payloads/audiences match their source functions. Upgrade wall time, including
remote container/Drizzle startup, was 12.004 seconds. Concurrent reads and writes
had no errors; their maximum observed latencies were 396 ms and 1,092 ms.
The rehearsal database was deleted and absence verified afterward; the staging
sync database was preserved. This was synthetic data, not a production copy.

To reproduce, create only `lucidity_sync_migration_rehearsal` in the isolated
staging project. Run the verified API archive's normal Drizzle migration command
with an owner-only environment file targeting that database and an overlay of
`meta/_journal.json` containing entries 0 through 60. Then apply
`test/backfill-fixtures.sql`, which refuses another database or a populated /
already-projected schema. Remove the journal overlay and run the normal migration
command again while measuring concurrent reads/writes. Verify counts, payloads,
audiences and journal completion before deleting this disposable database. Never
edit the production journal or manually apply migrations outside it.

## What the service can distribute

Migrations `0061_task_sync_projection.sql` through `0064_task_sync_domain_lock_order.sql` maintain five CDC projection tables inside the same transaction as the source change. Each task, project, milestone and occurrence has one payload and an audience array. The fifth table holds account-specific project access. The configured `powersync` publication includes only these tables. The intended direct SQL grants allow SELECT only on these projections; Neon PostgreSQL 17 staging verified these direct grants as described below. Sync Rules explicitly select fields, never the audience itself or future columns added to a source table. All records for an account occupy one bucket, avoiding a separate bucket for each task.

Source replication credentials belong to trusted infrastructure. Table SELECT grants restrict ordinary SQL reads and the initial snapshot, but do not create a row or table security boundary for WAL access. PostgreSQL has no separate publication access control: a replication connection can use other publications in the database. Available logical-decoding plugins can also expose changes beyond the configured publication. Keep these credentials exclusively on the service host; client authorization is enforced by the authenticated Sync Rules and upload API. See [PostgreSQL replication security](https://www.postgresql.org/docs/16/logical-replication-security.html) and [logical decoding](https://www.postgresql.org/docs/16/logicaldecoding.html).

The policy matches API enumeration: personal Inbox ownership, project ownership and explicit membership, active non-guest organization membership, recursive private-request ancestors, and write access for Trash. Organization suspension removes the organization grant; an independent explicit project membership can still grant access, just as in `authz.ts`. Public links do not grant enumeration. The assignee display contains only that person's ID, name, handle and avatar URL.

Triggers cover API, web, MCP, background workers and direct PostgreSQL changes. Content-only task edits replace the payload without recomputing permission audiences. Project membership, organization membership, private-request and ancestry changes refresh the affected project or subtree. Permission mutations take a transaction advisory lock; ordinary inserts and content edits share it and remain concurrent. Milestone and occurrence writes also share the barrier before reading parent audiences. Uploads and domain SQL functions acquire it before task row locks. Account deletion uses this barrier in place of conflicting table locks; comment and time-session writes share it so collaborator ownership checks remain serialized. Trash expiration uses the exclusive barrier against restore; profile changes use it so joined display fields cannot overwrite a newer task payload. This prioritizes consistency for permission changes. A deployment with heavy concurrent organization administration should measure lock waits before increasing its scale. Recurrence projections read the final stored task after nested occurrence triggers run.

The existing hourly Trash retention sweep clears expired download audiences even when physical deletion has a backlog. Local Trash queries also enforce the 30-day window. Online revocation removes confirmed rows at the next PowerSync checkpoint. A disconnected phone cannot learn a permission change until it reconnects; a revoked edit is rejected by the upload API and retained by the client recovery flow.

## Validate locally

Use Node 24, repository pnpm 10.28.1 and an isolated PostgreSQL 16 server with `wal_level=logical`. The acceptance runner refuses database names other than the two below and refuses non-local hosts. It resets those databases and their inactive replication slots. It never reads a root `.env` database URL. Ports 55089 and 55090 must be free.

```sh
pnpm install --filter @lucidity/api... --frozen-lockfile --ignore-scripts
pnpm --filter @lucidity/api... build
npm ci --prefix spikes/mobile-sync/powersync --workspaces=false --ignore-scripts
createdb lucidity_sync_download_test
createdb lucidity_sync_download_storage
TEST_DATABASE_URL=postgresql://localhost/lucidity_sync_download_test \
POWERSYNC_TEST_STORAGE_URL=postgresql://localhost/lucidity_sync_download_storage \
  pnpm --filter @lucidity/api exec tsx --test --test-force-exit \
  ../../infra/powersync/test/replication.mts
```

The real service uses API-issued JWTs and the API's JWKS endpoint. Acceptance covers more than 1,100 tasks, external writers, supporting records, private ancestors and descendants, offline privacy and parent moves, role changes, suspension, complete membership revocation, and narrow assignee display. The API suite also compares projection audiences with actual REST responses. Results and logs are under `.context/powersync-acceptance/`; this does not replace native airplane-mode acceptance.

For the existing isolated hosted staging project, run `test/hosted.mts` from the
repository root with Node 24 and the mobile development dependencies installed:

```sh
STAGING_DATABASE_URL_FILE=/protected/path/staging-owner.url \
STAGING_TEST_DIRECTORY=.context/digitalocean-sync/hosted-unique-run \
  node --import ./apps/mobile/node_modules/tsx/dist/loader.mjs \
  infra/powersync/test/hosted.mts
```

It checks the exact staging hostname/database/owner, uses only the fixed staging
HTTPS endpoints, and never reads root `.env`, resets a database or modifies a
replication slot. Use a fresh output directory per run. Synthetic users get random
API keys; every key is revoked and absence verified in cleanup. Fixtures remain
in the disposable project for inspection. Credentials are never printed or saved
in the result. This runner does not relax the local runner's database guards.

Set `STAGING_RESTART_REHEARSAL=1` only when coordinating the restart variant.
The runner leaves `restart-ready.json` in its fresh output directory with a nonce
and waits up to three minutes. Verify the Compose project labels, stop only
`lucidity-sync-staging-powersync-1`, restart only
`lucidity-sync-staging-storage-1`, wait for `pg_isready`, and restart PowerSync
even if the storage check fails. Record before/after container IDs and start
times in `restart-complete.json`, together with that nonce and
`storageRestarted: true` / `powerSyncRestarted: true`. The runner verifies queued
upload and automatic live-stream recovery before continuing its other checks.

## Deployment order

1. Keep `EXPO_PUBLIC_TASK_SYNC_ENABLED` disabled in release builds. Use a separate Neon project for rehearsal if logical replication is not already enabled in the production project, plus a dedicated staging service/storage database. A child branch does not isolate the replication setting: enabling it is irreversible and restarts every compute in the project. Use the direct Neon endpoint, not its transaction pooler. The continuous subscriber keeps that compute awake; verify the account's actual rate and compute limits before enabling it. See [Neon's project-wide replication behavior](https://neon.com/docs/guides/logical-replication-neon).
2. Apply normal Drizzle migrations through 0064, including operation receipts in 0060, using the migration journal. The projection migration performs a transactional backfill. Rehearse its duration and lock impact against a realistic database before scheduling production; do not apply the SQL manually and leave the journal behind.
3. `source.sql` was verified on a separate Neon PostgreSQL 17 project on 6 October: SQL `CREATE ROLE lucidity_sync WITH REPLICATION LOGIN` succeeds without `neon_superuser` membership. The role has no SUPERUSER, CREATEDB, CREATEROLE or BYPASSRLS attribute. Ordinary SQL can read exactly the five projection tables; application-table reads and projection DELETE are denied. See the [Neon permission receipt](test/results/neon-permissions-2026-10-06.json). This resolves the earlier mismatch between [PowerSync's SQL setup](https://docs.powersync.com/integrations/neon#2-create-a-powersync-database-user) and [Neon's provider-created role guide](https://neon.com/docs/guides/logical-replication-materialize#create-a-postgres-role-for-replication) for the tested project. Inspect any existing role/publication before applying the script elsewhere; do not substitute an administrator credential. Assign the password outside Git and command arguments. WAL access remains broader than the publication: staging's dedicated role created `pgoutput`, `wal2json` and `test_decoding` slots, and `pgoutput` decoded a synthetic change from a different publication despite lacking table SELECT. All audit slots, the probe publication and its table were removed. Keep this credential exclusively on trusted infrastructure.
4. Generate an RSA private key of at least 2048 bits outside the checkout. Configure the API's `POWERSYNC_PRIVATE_KEY` and HTTPS `POWERSYNC_URL`. The public `GET /api/sync/keys` must be reachable from the service. `POST /api/sync/credentials` must require authentication and return the canonical Lucidity user UUID, audience `lucidity-sync`, and a five-minute expiry. The service receives the JWKS URL, never the private key.
5. Build and test the service image in CI or on a disposable remote builder. Preserve the reviewed source commit, image ID and test receipt. Publish it to the selected registry with an immutable digest, or transfer a checksummed `docker save` archive over SSH and verify its image ID after `docker load`. The current rollout uses the archive route because the owner declined GitHub payment; delete the temporary builder after retaining the image and evidence. Image publication is a deployment action, not part of the pull-request test job. Copy `.env.example` to the host's protected environment file and set the source URL, URI-safe random storage password, JWKS URL and exact image. Protect the file with mode 0600. Start with `docker compose --env-file /etc/lucidity-sync.env up -d` from this directory. Configure the host HTTPS proxy and DNS, then verify `/probes/liveness`, `/probes/readiness`, successful initial replication and a fresh staging client.
6. Build new native development binaries for the PowerSync runtime boundary. Run the full iOS and Android task flow, account changes and recovery against staging before enabling the build flag for a small release cohort. Existing binaries cannot receive these native dependencies through an OTA update. Prepare the marketing-version bump in the release's own commit.

The Compose memory limits cap PowerSync at 768 MiB and storage at 512 MiB; they do not reserve host memory. These are starting limits, not a capacity measurement. A 2 GiB host shared with five apps has little remaining headroom; measure actual memory and replication load before placing all of them there. Increase capacity if the host cannot retain operating-system and application headroom. Local synthetic timings do not establish a production bill or phone performance.

Read-only Neon Console inspection on 2026-10-06 verified the current plan, organization charges and usage, source autoscaling bounds, connection limits, and scale-to-zero setting. Account-specific evidence is maintained in the shared hosting record. The configured spending notification is an email threshold, not a hard spending cap. Estimate continuous replication from average compute size × running hours × the plan's CU-hour rate; that is total source compute, not necessarily additional spend. Storage, history, transfer, other projects, and any credits or account-specific terms still affect the bill. See [Neon's billing rates and calculation](https://neon.com/docs/introduction/plans#compute). The DigitalOcean host bootstrap is verified above; service capacity remains unmeasured. Measure realistic migration, initial snapshot, steady-state replication and reconnect load on the selected host before choosing the release cohort.

### Production activation and staging retirement

After the staged acceptance gates pass, use Compose project `lucidity-sync`
with the reviewed image, `POWERSYNC_BIND_PORT=8080`, a separate storage password
and the production direct replication URL. Keep its protected environment file
in `/opt/apps/lucidity-sync/compose.production.env`. The production API remains
on Render; add only its `POWERSYNC_URL=https://sync.lucidity.my` and a separately
generated `POWERSYNC_PRIVATE_KEY`, then deploy the existing reviewed API source.
Verify the public JWKS before starting the subscriber. Do not copy the staging
API entry point, staging signing key or staging database URL into production.

Validate and install `Caddyfile.production` only after the production subscriber
is ready and its first snapshot succeeds. It exposes production sync with
streaming flushes and returns 503 for both retired staging routes. Mobile release
flags remain a separate rollout: provisioning a server does not enable installed
clients. Keep the authenticated upload API available for enabled clients.

Before retiring staging, verify native test queues are empty and retain recovery
records and test evidence. Stop only the `lucidity-sync-staging` services, back up
its private storage, and drop only its confirmed inactive logical slot in the
staging database. Never touch Neon's internal physical slots or production's
logical slot. Keep source data and protected configuration for inspection; a
future staging rehearsal needs fresh sync storage and a new snapshot after its
slot is dropped. This removes the idle subscriber that otherwise keeps staging's
compute awake. Do not reuse this teardown for a routine production outage.

## Operation and recovery

Monitor readiness, replication lag, oldest pending mobile upload, rejected edits, storage disk use, PostgreSQL connections and memory. Alert before disk reaches 80% and before the source replication slot retains 1 GiB of WAL; tune these initial thresholds to the actual source/host capacity. Inspect `pg_replication_slots` with `pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)` for the retained-byte count. A stopped service can retain source WAL until slot cleanup. Neon currently documents automatic removal of inactive slots after approximately 40 hours, so an extended outage can require a new snapshot; verify the actual slot before restarting. Stopping containers is not a complete rollback. Avoid dropping an active slot or deleting storage to resolve a routine incident. See [Neon's inactive-slot behavior](https://neon.com/docs/guides/logical-replication-neon#unused-replication-slots).

Back up the storage volume and host configuration without putting credentials in logs. Neon remains the source of truth; sync storage can be rebuilt from a new snapshot, but this is a coordinated operation with the source slot and service stopped. Client operation IDs remain in the source receipt table for the account lifetime, so re-upload after recovery is safe. Never clear local pending changes as a repair step.

For a bad application release, pause new cohort enrollment and restore the last tested service image/config while keeping the database and receipt migrations. Do not switch an existing account back to REST writes while its local queue is pending. Keep the compatible upload API available to drain old clients. If retiring the service, first verify that clients have synchronized or exported pending work, stop replication, back up storage, and drop only that service's confirmed inactive slot using an owner session. Dropping the publication or projections comes in a later reviewed migration, after all clients have left this runtime.

For signing-key rotation, keep the prior public key available during the five-minute token overlap before removing it. The current API exposes one configured key; a coordinated service/client reconnect after token expiry is the supported rotation procedure until multi-key overlap is implemented. Never rotate the private key independently on different API replicas.

References: [PowerSync PostgreSQL setup](https://docs.powersync.com/intro/setup-guide), [Sync Rules SQL and audience arrays](https://docs.powersync.com/sync/rules/supported-sql), [Neon logical replication](https://neon.com/docs/guides/logical-replication-guide), and [Neon scale-to-zero](https://neon.com/docs/introduction/scale-to-zero).
