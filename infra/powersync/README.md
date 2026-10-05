# Lucidity task replication

PowerSync 1.27.0 distributes the task domain from PostgreSQL to an account's SQLite database. Writes still go through Lucidity's authenticated API and its operation receipts. Notes and Card Studio keep their existing storage paths. This directory prepares deployment for M13 task #484; no hosted instance, production migration or mobile release has been performed.

The source is the existing Neon database. PowerSync stores its buckets in a separate PostgreSQL database on the sync host. `compose.yaml` exposes the service only on `127.0.0.1:8080`; the host's HTTPS reverse proxy forwards the chosen sync hostname there, including streaming responses without buffering or a short request timeout. PostgreSQL storage has no published port. The proposed DigitalOcean machine and account preferences remain in the shared hosting record and task #471.

`Dockerfile` installs the exact npm service version with the checked-in lockfile. The Docker Hub service image did not yet offer a 1.27.0 tag when checked, so this builds the tested package instead of silently using an older `latest` image. Node 24 and PostgreSQL 16.15 base images are pinned by digest. CI builds this image and runs the real application replication acceptance against it. Local development uses the same published Node service without building Docker images.

## What the service can distribute

Migrations `0061_task_sync_projection.sql` through `0064_task_sync_domain_lock_order.sql` maintain five CDC projection tables inside the same transaction as the source change. Each task, project, milestone and occurrence has one payload and an audience array. The fifth table holds account-specific project access. The service publishes only these tables; its database role cannot read users, keys, notes or other domain tables. Sync Rules explicitly select fields, never the audience itself or future columns added to a source table. All records for an account occupy one bucket, avoiding a separate bucket for each task.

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

## Deployment order

1. Keep `EXPO_PUBLIC_TASK_SYNC_ENABLED` disabled in release builds. Create an isolated Neon branch for rehearsal and a dedicated staging service/storage database. Use the direct Neon endpoint, not its transaction pooler. Enable logical replication in Neon, which restarts its compute. The continuous subscriber keeps that compute awake; this is a deliberate operating cost of this design.
2. Apply normal Drizzle migrations through 0064, including operation receipts in 0060, using the migration journal. The projection migration performs a transactional backfill. Rehearse its duration and lock impact against a realistic database before scheduling production; do not apply the SQL manually and leave the journal behind.
3. Run `source.sql` on the selected branch as its owner. It creates a dedicated replication login with SELECT on only the five projections, full replica identity and the `powersync` publication. Set that role's password through the provider or `psql` password prompt, never in Git or shell command arguments. If a publication or role already exists, inspect its definition instead of dropping it.
4. Generate an RSA private key of at least 2048 bits outside the checkout. Configure the API's `POWERSYNC_PRIVATE_KEY` and HTTPS `POWERSYNC_URL`. The public `GET /api/sync/keys` must be reachable from the service. `POST /api/sync/credentials` must require authentication and return the canonical Lucidity user UUID, audience `lucidity-sync`, and a five-minute expiry. The service receives the JWKS URL, never the private key.
5. Build the service image in CI and publish it to the selected registry with the reviewed commit tag and digest. Image publication is a deployment action, not part of the pull-request test job. Copy `.env.example` to the host's protected environment file and set the source URL, URI-safe random storage password, JWKS URL and exact image. Protect the file with mode 0600. Start with `docker compose --env-file /etc/lucidity-sync.env up -d` from this directory. Configure the host HTTPS proxy and DNS, then verify `/probes/liveness`, `/probes/readiness`, successful initial replication and a fresh staging client.
6. Build new native development binaries for the PowerSync runtime boundary. Run the full iOS and Android task flow, account changes and recovery against staging before enabling the build flag for a small release cohort. Existing binaries cannot receive these native dependencies through an OTA update. Prepare the marketing-version bump in the release's own commit.

The Compose memory limits reserve 768 MiB for PowerSync and 512 MiB for storage. These are starting limits, not a capacity measurement. A 2 GiB host shared with five apps has little remaining headroom; measure actual memory and replication load before placing all of them there. Increase capacity if the host cannot retain operating-system and application headroom. Local synthetic timings do not establish a production bill or phone performance.

## Operation and recovery

Monitor readiness, replication lag, oldest pending mobile upload, rejected edits, storage disk use, PostgreSQL connections and memory. Alert before disk reaches 80% and before the source replication slot retains 1 GiB of WAL; tune these initial thresholds to the actual source/host capacity. Inspect `pg_replication_slots` with `pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)` for the retained-byte count. A stopped service can retain source WAL indefinitely; stopping containers is not a complete rollback. Avoid dropping an active slot or deleting storage to resolve a routine incident.

Back up the storage volume and host configuration without putting credentials in logs. Neon remains the source of truth; sync storage can be rebuilt from a new snapshot, but this is a coordinated operation with the source slot and service stopped. Client operation IDs remain in the source receipt table for the account lifetime, so re-upload after recovery is safe. Never clear local pending changes as a repair step.

For a bad application release, pause new cohort enrollment and restore the last tested service image/config while keeping the database and receipt migrations. Do not switch an existing account back to REST writes while its local queue is pending. Keep the compatible upload API available to drain old clients. If retiring the service, first verify that clients have synchronized or exported pending work, stop replication, back up storage, and drop only that service's confirmed inactive slot using an owner session. Dropping the publication or projections comes in a later reviewed migration, after all clients have left this runtime.

For signing-key rotation, keep the prior public key available during the five-minute token overlap before removing it. The current API exposes one configured key; a coordinated service/client reconnect after token expiry is the supported rotation procedure until multi-key overlap is implemented. Never rotate the private key independently on different API replicas.

References: [PowerSync PostgreSQL setup](https://docs.powersync.com/intro/setup-guide), [Sync Rules SQL and audience arrays](https://docs.powersync.com/sync/rules/supported-sql), [Neon logical replication](https://neon.com/docs/guides/logical-replication-guide), and [Neon scale-to-zero](https://neon.com/docs/introduction/scale-to-zero).
