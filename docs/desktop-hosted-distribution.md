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

1. Freeze catalog writers and save the current Caddy configuration and signed envelope privately. Verify both API URLs agree byte for byte and check the signature, sequence and expiry with the installed trust keys. Disable the old SSH writer before switching. Keep its previous configuration for recovery.
2. Create the private `lucidity-desktop-catalog` bucket without public access, lifecycle deletion or runtime credentials. Seed only an absent `internal.json` with those exact bytes, including the final newline. Never overwrite a preexisting object. Read it back and compare the SHA-256.
3. Review [the Worker configuration](../infra/daemon-updates/wrangler.jsonc) in the approved account. Bind only this bucket. Configure `CATALOG_PUBLIC_KEYS` with the reviewed JSON public key map and `CATALOG_WRITE_TOKEN` as a Worker secret. Keep the Ed25519 private key solely in the GitHub environment. Disable request body and authorization header logging. Use the protected environment for the matching write token. Verify the custom domain and TLS before routing clients.
4. Compare `https://catalog.lucidity.build/computer-releases/catalogs/internal.json` with both existing URLs. Install and validate [the Caddy fragment](../infra/daemon-updates/downloads.caddy) on both API hosts, then reload with operator approval. Bypass caches for these exact paths. Require HTTP 200 without redirects, `X-Lucidity-Catalog: r2-v1`, `Cache-Control: no-store`, and identical authenticated bytes at all three addresses. Verify private backup paths are inaccessible.
5. Before the first write, a failed cutover can restore the saved route and previous writer after disabling Worker writes and verifying the original hash. After a write, freeze writes and recover using the latest verified bytes on every route. Restore the old serving path only with those bytes. Never serve an older sequence. A policy correction needs a separately approved higher signed sequence. The append-only endpoint cannot pause, retire or withdraw releases.

If activation times out, compare all three responses before doing anything else. A lost response may follow a successful write. The Worker checks the expected SHA-256, saves a create-only backup, then conditionally replaces the live object using the ETag read with the predecessor. A racing update fails closed. The release job still verifies the published bytes. See [R2 conditional writes](https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes).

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

Dispatch [Desktop native acceptance](desktop-native-acceptance.md) on the same
current `main`. Use the original attempt for readiness and acceptance. Start
a fresh dispatch after any failed observation or cleanup. Before catalog activation,
the gate expects `Native readiness (macos-arm64)`, `Native readiness
(macos-x64)` and `Native readiness (windows-x64)`. Each job uses the real
Desktop sign-in and browser pairing actions against a supported baseline.
Windows uses the [official staged Tester baseline](desktop-native-acceptance.md).
It verifies the expected account, the paired daemon and test
cleanup before uploading `desktop-native-readiness-<run>-<attempt>-<target>`.
Its only file is `acceptance.json` with schema 1, `source`, the predecessor
`catalogSha256`, `run`, `attempt`, `job`, `target`, `platform`, `arch`, and
true `checks.browserSignIn`, `checks.pairedSupportedDaemon` and
`checks.cleanup`. The Windows receipt also binds the official `windowsBaseline`.
A workflow file alone cannot unlock catalog activation.

After the approved catalog job finishes, the gate expects three successful jobs named
`Native acceptance (macos-arm64)`, `Native acceptance (macos-x64)`, and
`Native acceptance (windows-x64)` on standard GitHub-hosted runners. Apple
Silicon uses `macos-26`, Intel uses `macos-26-intel`, and Windows uses
`windows-latest`. Mac signing still uses the existing Apple Silicon runner.
Each target verifies both observations and cleanup from the same attempt
before assembling its receipt. Windows must also prove authenticated service
startup and per-user cleanup. Both release gates require Windows to pass.

An authorized operator must provision isolated test accounts with no real data
and an approved path to supply short-lived, account-bound Clerk sign-in tickets
to protected native jobs. Keep the production Clerk administration key and
browser session state out of the runner inputs, logs and artifacts. Verify
the expected account identity before approving the real browser pairing.
Use a private browser handoff from the app's Sign in action to
`/connect-computer`, then use the app's computer setup action and approve its
pairing through the same browser session. Keep pairing links and tickets out
of logs. Rendered signed-in state, connected daemon identity and retained data
must be observed from the installed app and agent. The browser orchestration
and private ticket delivery for this flow still need a real hosted proof.
Use separate fresh and upgrade profiles and disposable agents. Pin the
supported prior installer for each target. Revoke the test sessions, detach
the disposable computers and clean up fixture data after the test.

The producer must verify the active signed catalog on both hosts before and
after the test, install the exact staged DMG or EXE, verify fresh paired setup,
then verify an in-place upgrade from the supported prior version with the
profile and daemon data retained. Upload one immutable
`desktop-native-acceptance-<run>-<attempt>-<target>` ZIP per job with only
`acceptance.json`. The receipt records:

- `schema: 1`, `source` (commit, tree, parents, Desktop version and daemon
  version), `catalogRun`, `catalogSha256`, `run`, `attempt` and `job`.
- `target`, the actual Node `platform` and `arch`, `installer` (its receipt
  `path` and `sha512`), `installerZipDigest`, `releaseId` and
  `installedDaemonSeal`. The Windows receipt also binds the `windowsBaseline`
  from approved readiness.
- `checks` with `freshPairedSetup`, `inPlaceUpgrade`, `profileRetained` and
  `daemonDataRetained` all true from observations of the installed candidate.

The native producer and publication preflight use the same plan and activation
receipt verifier. It checks the original catalog job's owner approval and
requires the catalog artifact to have been created during that job. The named
native workflow, hosted job, timing, source, run attempt, immutable ZIP,
candidate inventory and exact current catalog are all checked. A signed-out
smoke, manual link or an older candidate's evidence cannot qualify.

### Approve installer publication

Dispatch again with the same reviewed plan and the two successful run IDs.
The publication preflight verifies the catalog receipt, the catalog owner's
approval history and the three native proofs before the publication approval
appears. Approve `desktop-publication` only after reviewing those results.

```sh
jq -n --arg commit "$MAIN_SHA" --arg release "$(jq -c . "$REVIEWED_PLAN")" \
  --arg catalog_run_id "$CATALOG_RUN_ID" --arg native_acceptance_run_id "$NATIVE_ACCEPTANCE_RUN_ID" \
  '{phase: "publish", commit: $commit, release: $release, catalog_run_id: $catalog_run_id, native_acceptance_run_id: $native_acceptance_run_id}' |
  gh workflow run desktop-hosted-distribution.yml --repo opencore-x/lucidity --ref main --json
```

After approval the publisher rechecks the same evidence and active catalog.
It verifies GitHub asset sizes and digests, marks the complete Mac draft
Latest and switches the fixed Windows tester feed last. It then waits for
`lucidity.build` to link to the expected two DMGs and tester EXE.

If a job stops after a possible mutation, read back both catalogs, the Mac
release and the Windows feed first. A new catalog dispatch requires new approval and
the SHA-256 of the catalog then live. An enrolled exact candidate with a fresh
catalog reuses that sequence. A publication retry requires a new publication
approval and the same successful proofs against the still-active catalog. Never reinstall an old catalog envelope during
recovery. Use a new signed sequence for an approved pause or withdrawal.
The Windows publisher tries to restore a verified previous feed if the switch
leaves the feed missing. The workflow retains that backup as a seven-day
Actions artifact. A website-link timeout after assets are published needs a
separate link check as caches refresh.
