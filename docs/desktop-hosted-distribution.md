# Hosted Desktop distribution

Use **Desktop hosted distribution** after the exact promoted Desktop candidate
has been packaged on hosted Mac and Windows runners and the runtime archives
have passed the complete public SHA-512 check. The workflow uses the current
`main` checkout in `opencore-x/lucidity`.

## Production setup

Create two GitHub environments, `desktop-catalog` and `desktop-publication`.
For both, allow deployments from the `main` branch only. Set the release owner
as the sole required reviewer and clear **Allow administrators to bypass
configured protection rules**. The owner can dispatch and approve each stage
with **Prevent self-review** off. If an environment enables **Prevent
self-review**, have another person dispatch so the owner can still approve.
Set repository variable `DESKTOP_RELEASE_OWNER` to the reviewer's exact
GitHub login. The workflow checks the branch policy, reviewer account and its
approval record for the exact environment before writes. Verify the bypass
setting in GitHub's environment settings. The environment REST response omits
that setting.
[GitHub environment setup](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) ·
[Environment metadata](https://docs.github.com/en/rest/deployments/environments#get-an-environment) ·
[Approval records](https://docs.github.com/en/rest/actions/workflow-runs#get-the-review-history-for-a-workflow-run)

Use the existing repository variable `DESKTOP_CATALOG_PUBLIC_KEYS` from hosted
signing. Configure these values only on `desktop-catalog`.

| Setting | Value |
| --- | --- |
| Variable `DESKTOP_CATALOG_KEY_ID` | Trusted internal catalog signing key ID from the bootstrap key map |
| Secret `DESKTOP_CATALOG_SIGNING_KEY` | PEM for that Ed25519 catalog signing key |
| Secret `DESKTOP_CATALOG_WRITE_TOKEN` | Dedicated random 32-byte bearer token encoded as 64 lowercase hex digits, shared only with the catalog Worker |

### Internal catalog cutover

Both the Windows predecessor and the final release use the [same Worker](../infra/daemon-updates/catalog-worker.mjs). A separate private R2 bucket holds the signed envelope and its history. Caddy still serves both installed client URLs. Only the exact internal catalog read goes through the Worker. Routine activation uses HTTPS directly from the approved job. Neither a runner firewall change nor a DigitalOcean or R2 admin key is needed.

This is a one-time, separately approved infrastructure change. Before promoting a candidate that needs this path, rehearse with an isolated Worker, bucket, domain and fixture keys. Test concurrent writes from the same predecessor, stale digests, corrupt backups, response loss and both read routes. Require exactly one winner and a byte-identical backup. Keep the public runtime bucket and its credentials separate.

The **Desktop catalog rehearsal** PR workflow runs the actual Worker in workerd with fresh fixture keys, a random fixture token and an in-memory Miniflare R2 binding. A separate Caddy fixture exercises both API hostnames against a loopback origin. The workflow has no Cloudflare credentials or deploy step. Its result covers Worker behavior and proxy configuration. Use the [live fixture rehearsal on protected `dev`](desktop-catalog-rehearsal.md) for real R2 conditional writes and TLS before promoting a candidate that uses this path.

1. Promote the reviewed cutover tooling to `main` through the normal Prerelease approval. The cutover workflow can check the legacy feeds before the Worker or proxy exists. Run it before Desktop signing or Windows staging on source that requires all three R2 reads.
2. Dispatch **Desktop catalog cutover** on the exact protected `main` SHA with phase `preflight`. Supply the sorted public key map SHA-256 from the reviewed installed bootstrap trust. It reads both legacy URLs without credentials, verifies identical signed bytes, and reports the sequence, expiry and SHA-256. Freeze catalog writers, including the old SSH writer, and wait for active or queued writes to finish before taking the final snapshot. Save the live Caddy configuration and signed envelope privately. Record the frozen predecessor's digest. If the old catalog will expire before the switch, resolve that with the existing catalog procedure before freezing. Copying the envelope preserves its expiration.
3. Create the private `lucidity-desktop-catalog` bucket without public access or lifecycle deletion. Review [the Worker configuration](../infra/daemon-updates/wrangler.jsonc) in the approved account and bind only this bucket. Set `CATALOG_PUBLIC_KEYS` to the same installed trust map and disable request body and authorization header logging. Leave the Worker write token unset until the switch is verified. Keep the existing Ed25519 private key solely in GitHub.
4. Configure `DESKTOP_CATALOG_SEED_ACCOUNT_ID` and the temporary secrets `DESKTOP_CATALOG_SEED_ACCESS_KEY_ID` and `DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY` on the existing `desktop-catalog` environment. Use an expiring [R2 Object Read & Write S3 credential](https://developers.cloudflare.com/r2/api/tokens/) limited to this private bucket. Keep the runtime and rehearsal credentials separate. Dispatch phase `seed` with the reviewed predecessor SHA-256. Review the successful legacy preflight before the owner approves the seed job. The hosted job rechecks the frozen feeds and approval, creates only an absent `internal.json` with `If-None-Match: *`, and compares the private readback with the original bytes, including the final newline. A preexisting object or ambiguous write stops the job. Reconcile using the read-only `before-switch` phase. An absent object after a timeout can still be written by the original in-flight request. Never replay the seed PUT. Remove the temporary environment settings and revoke the seed credential when the object is confirmed.
5. Run `before-switch` with the same digest. It verifies the Worker's HTTPS response against both unchanged legacy URLs and checks that private backup routes are inaccessible. Have the authorized operator install and validate [the Caddy fragment](../infra/daemon-updates/downloads.caddy) on both API hosts, then approve the reload. Bypass caches for the exact catalog paths. Run `after-switch` to require HTTP 200 without redirects, `X-Lucidity-Catalog: r2-v1`, `Cache-Control: no-store`, and the exact authenticated predecessor at all three addresses. Keep the old SSH writer disabled. Configure the Worker `CATALOG_WRITE_TOKEN` secret and matching `DESKTOP_CATALOG_WRITE_TOKEN` environment secret before routine activation under the existing approvals.
6. Before the first Worker activation, a failed switch can restore the saved route and previous writer after disabling Worker writes and verifying the original hash. After an activation, freeze writes and recover using the latest verified bytes on every route. Restore the old serving path only with those bytes. Never serve an older sequence. A policy correction needs a separately approved higher signed sequence. The append-only endpoint cannot pause, retire or withdraw releases.

Use the same pinned commit, trust digest and predecessor digest for each phase after the initial preflight. This command checks the routes before the Caddy switch.

```sh
gh workflow run desktop-catalog-cutover.yml --repo opencore-x/lucidity --ref main \
  -f phase=before-switch -f commit="$MAIN_SHA" \
  -f keys_sha256="$KEYS_SHA256" -f previous_sha256="$PREVIOUS_SHA256"
```

The Worker checks the expected SHA-256, saves a create-only backup, then conditionally replaces the live object using the predecessor ETag. A racing update fails closed. If the POST response or its body is lost in transit, the same approved job can finish after one bounded, read-only check of all three no-store routes. All bytes must match the exact signed envelope, its signature must verify, and main and the release approvals must still match. HTTP rejections and incorrect response digests stop the job. See [R2 conditional writes](https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes).

If confirmation fails or the job is terminated before recording its result, compare all three routes and the run evidence before requesting a new approval. Never replay the POST. A successful readback after job termination cannot recreate that job's receipt.

`desktop-publication` uses the hosted job's repository token with
`contents: write`. It does not need the origin, catalog signing, R2 or Apple
credentials. Keep other workflows from taking over the Mac Latest feed.

## Review and run

Review the exact staged DMGs and Windows tester EXE, their bundled daemon
receipts and the successful full public SHA-512 runtime verification. Review
notes for both channels. Windows notes replace the tester release body,
including its unsigned warning, install instructions and historical links.

Provision disposable accounts and verify the hosted authenticated flow before
release. The ordinary Desktop and Windows staging jobs
exercise signed-out launch. The Windows Prerelease fixture also verifies
checksum rejection, real NSIS installation and an in-place upgrade with
disposable files retained. The fixture does not produce release evidence.
Catalog activation requires successful authenticated readiness on all three
hosted targets on the exact candidate and current catalog predecessor.

Create a plan JSON file using these fields.

| Field | Value |
| --- | --- |
| `prereleaseRun` | Successful Desktop Prerelease run ID for current main |
| `signingRun` | Successful Desktop hosted signing run ID |
| `windowsRun` | Successful Desktop Windows tester staging run ID using that signing run |
| `archiveVerificationRun` | Successful **Verify daemon archives** run ID from the hosted runtime publication handoff |
| `nativeReadinessRun` | Successful authenticated readiness run on the exact candidate and reviewed predecessor |
| `keysSha256` | Reviewed sorted public key map SHA-256 used for hosted signing |
| `previousSha256` | SHA-256 of the exact currently served internal catalog bytes, including any trailing newline |
| `compatibility` | Reviewed daemon `clientProtocols`, `serverProtocols` and `features` arrays for this release |
| `installerDigests` | Object with `mac` and `windows` SHA-256 digests from GitHub’s installer artifact ZIP metadata, including the `sha256:` prefix |
| `macNotes`, `windowsNotes` | Reviewed public Markdown release bodies |

### Activate the catalog

The catalog preflight binds the staged receipts and full public runtime
verification to the exact promoted candidate. Review that evidence before
approving `desktop-catalog`. It also binds the immutable authenticated readiness
receipts and checks them again after approval. The catalog job appends the exact release IDs,
preserving existing clients, daemon declarations, URLs and rollout policy.
A paused catalog blocks activation. Retirement, pause and rollback changes
require separate approval and the existing catalog procedure.

```sh
jq -n --arg commit "$MAIN_SHA" --arg release "$(jq -c . "$REVIEWED_PLAN")" \
  '{phase: "catalog", commit: $commit, release: $release}' |
  gh workflow run desktop-hosted-distribution.yml --repo opencore-x/lucidity --ref main --json
```

Both API hosts must serve the same authenticated catalog. Keep the successful
catalog run ID and its immutable `desktop-catalog-<run>-1` receipt. It binds
the live envelope SHA-256, exact source, reviewed plan and staged ZIPs.

### Run hosted native acceptance

On the current approved `main`, dispatch [Desktop native acceptance](desktop-native-acceptance.md)
in this order.

1. Run `readiness` before catalog activation. All three disposable identities
   must pair with their supported baselines and complete cleanup. Windows
   uses the official staged Tester baseline. Supply this run ID as
   `nativeReadinessRun` in the activation plan.
2. After catalog activation, run `fresh` against its exact envelope digest and
   reviewed plan. Each platform installs and pairs the staged candidate.
3. After all three fresh jobs succeed, run `upgrade` with the same catalog
   inputs and the successful `fresh_run` ID. Each target verifies its fresh
   receipt and cleanup before attempting another sign-in. It then upgrades
   from the supported baseline and verifies retained profile and daemon data.

All phases use the same three platform environments. Review and approve
each job separately with a new single-use ticket. Each observation uses a
clean GitHub-hosted runner and an isolated profile. After a failed or canceled
job, check for residual sessions, pairing or data before issuing another
ticket. Start any retry as a fresh dispatch.

### Approve installer publication

Use the exact reviewed plan, the successful catalog activation, and the
successful fresh and upgrade runs. The publication preflight verifies all six
observations, their owner approvals, and the active catalog before requesting
the separate `desktop-publication` approval.

```sh
jq -n --arg commit "$MAIN_SHA" --arg release "$(jq -c . "$REVIEWED_PLAN")" \
  --arg catalog_run_id "$CATALOG_RUN_ID" --arg native_fresh_run_id "$NATIVE_FRESH_RUN_ID" \
  --arg native_upgrade_run_id "$NATIVE_UPGRADE_RUN_ID" \
  '{phase: "publish", commit: $commit, release: $release, catalog_run_id: $catalog_run_id, native_fresh_run_id: $native_fresh_run_id, native_upgrade_run_id: $native_upgrade_run_id}' |
  gh workflow run desktop-hosted-distribution.yml --repo opencore-x/lucidity --ref main --json
```

After approval the publisher rechecks the same evidence and active catalog.
It validates both channels and backs up the previous Windows feed before
uploading. It verifies the Mac asset sizes and digests and confirms the Mac
release is Latest before publishing Windows. It verifies the Windows assets
and switches the fixed tester feed last. One bounded website check then waits
for the same `lucidity.build` response to link to both exact DMGs and the
exact tester EXE.

If a job stops after a possible mutation, read back both catalogs, the Mac
release and the Windows feed first. A new catalog dispatch requires new approval and
the SHA-256 of the catalog then live. An enrolled exact candidate with a fresh
catalog reuses that sequence. A publication retry requires a new publication
approval and the same successful proofs against the still-active catalog. Never reinstall an old catalog envelope during
recovery. Use a new signed sequence for an approved pause or withdrawal.
The Windows publisher tries to restore a verified previous feed if the switch
leaves the feed missing. The workflow retains that backup as a seven-day
Actions artifact. If the website check times out after both GitHub channels
are verified, confirm the Mac Latest tag and asset digests and read back the
Windows tester feed and its target EXE. Then reload `https://lucidity.build/`
and check all three exact links in the same page as caches refresh. This
read-only follow-up needs no publication rerun.
