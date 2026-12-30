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
| Variable `DESKTOP_CATALOG_ORIGIN` | Dedicated SSH account and production catalog origin host on port 22, in `user@host` form |
| Variable `DESKTOP_CATALOG_KNOWN_HOSTS` | Origin SSH host key entry verified independently by the production operator |
| Secret `DESKTOP_CATALOG_SSH_KEY` | Private key for the dedicated forced command |

Install [the activation program](../infra/daemon-updates/activate-internal-catalog.mjs)
on the existing Linux catalog origin as
`/usr/local/libexec/lucidity/activate-internal-catalog.mjs`, owned by root and
readable by the origin deploy account. Use the origin's reviewed Node binary.
Install the same trusted public key JSON as
`/etc/lucidity/desktop-catalog-public-keys.json`, owned by root. The helper
updates the existing production `internal.json` file and expects the existing
file and both API routes to be in service.

Use a dedicated unprivileged SSH login such as `lucidity-catalog`, with a
root-controlled authorized keys file and no other authorized keys or login
methods. The login needs only one passwordless sudo command, as the user that
already owns the catalog directory. For an origin using `deploy` and
`/usr/bin/node`, the corresponding sudoers rule and authorized key entry are:

```text
lucidity-catalog ALL=(deploy) NOPASSWD: /usr/bin/node /usr/local/libexec/lucidity/activate-internal-catalog.mjs
restrict,command="/usr/bin/sudo -n -u deploy /usr/bin/node /usr/local/libexec/lucidity/activate-internal-catalog.mjs" ssh-ed25519 <dedicated-public-key>
```

Keep the SSH login out of the deploy and Caddy groups. Do not grant write
access to the route, key configuration, code, or its containing directories.
Create `/opt/apps/lucidity-updates/catalog-backups` outside the public tree,
owned by the origin deploy account with mode 0700. The helper reads a bounded
request, authenticates both envelopes with installed keys, compares the exact
predecessor hash, and writes a private backup before atomically replacing
`internal.json`. It uses `.internal-catalog.lock` in the catalog directory.
Operators changing that catalog through the existing pause or rollback
procedure must use the same exclusive lock. If the helper is killed and the
lock remains, verify no writer is active and inspect the served hashes before
removing the stale lock.

### Temporary access to the catalog origin

The existing API origin uses temporary runner ingress for SSH. Arrange for a
production firewall operator to watch the approved `desktop-catalog` job. The
job prints `Catalog origin SSH access` with its public IPv4 `/32` and waits up
to five minutes for TCP port 22. Identify the firewall attached to the
catalog origin and, through the operator's existing DigitalOcean access, add
an inbound SSH rule for that single `/32` on port 22. Preserve existing rules
and avoid overlapping API and catalog deployments when they share that
firewall. Keep the catalog environments free of the API deploy key and
DigitalOcean token.
[API runner ingress](api-deployment.md#github-configuration)

Remove only the rule added for this run when `Catalog origin SSH step
finished` appears, or when the job fails, times out, or is canceled. If the
runner disappears, use the copied `/32` from the job log to remove the rule
and verify it is gone before retrying. Keep broad GitHub runner ranges and
public SSH access off the firewall. The catalog job uses IPv4 and verifies the
pinned origin host key before sending the signed request.
[DigitalOcean rule removal](https://docs.digitalocean.com/reference/doctl/reference/compute/firewall/remove-rules/)

`desktop-publication` uses the hosted job's repository token with
`contents: write`. It does not need the origin, catalog signing, R2 or Apple
credentials. Keep other workflows from taking over the Mac Latest feed.

## Review and run

Confirm native acceptance for the exact packaged DMGs and Windows tester EXE
on hosted infrastructure. Review fresh paired setup, a supported in-place
upgrade, and retained profile and agent data. Windows staging includes a
signed-out packaged install on the hosted runner. Record the remaining native
acceptance separately with the exact installer digests before either approval.
Review the notes for both channels. Windows notes replace the tester release
body, including its unsigned warning, install instructions and historical
links.

Create a plan JSON file using these fields.

| Field | Value |
| --- | --- |
| `prereleaseRun` | Successful Desktop Prerelease run ID for current main |
| `signingRun` | Successful Desktop hosted signing run ID |
| `windowsRun` | Successful Desktop Windows tester staging run ID using that signing run |
| `archiveVerificationRun` | Successful **Verify daemon archives** run ID from the hosted runtime publication handoff |
| `keysSha256` | Reviewed sorted public key map SHA-256 used for hosted signing |
| `previousSha256` | SHA-256 of the exact currently served internal catalog bytes, including any trailing newline |
| `compatibility` | Reviewed daemon `clientProtocols`, `serverProtocols` and `features` arrays for this release |
| `nativeAcceptance` | Object with `macDigest` and `windowsDigest` from GitHub's artifact ZIP metadata (`sha256:…`) and an `evidence` link to the exact native acceptance record in the source repository or Lucidity task |
| `macNotes`, `windowsNotes` | Reviewed public Markdown release bodies |

The preflight links the native acceptance record for the owner's review. It
checks the staging receipts and compares their ZIPs against the reviewed
digests. The owner verifies paired setup and upgrade evidence before approving
`desktop-catalog`. The public runtime verification is tied to the full runtime
declaration digest, verifier source and successful job attempt.

Dispatch once for the exact promoted candidate, after approval to release.

```sh
jq -n --arg commit "$MAIN_SHA" --arg release "$(jq -c . "$REVIEWED_PLAN")" \
  '{commit: $commit, release: $release}' |
  gh workflow run desktop-hosted-distribution.yml --repo opencore-x/lucidity --ref main --json
```

The catalog job appends the exact release IDs, keeping every previous client,
daemon, URL, withdrawal, and rollout policy. A paused catalog blocks this
path. Retiring clients or changing pause or rollback state requires separate
approval and the existing catalog procedure. After activation, both API hosts
must serve the exact same authenticated envelope. Approve
`desktop-publication` only after that check succeeds. The publisher verifies
GitHub's installer asset sizes and digests, marks the complete Mac draft
Latest, and switches the fixed Windows tester feed last. It waits for
`lucidity.build` to link to the expected two DMGs and tester EXE.

If a job stops after a possible mutation, read back both catalogs, the Mac
release and the Windows feed first. A new dispatch requires new approval and
the SHA-256 of the catalog then live. An enrolled exact candidate with a fresh
catalog reuses that sequence. Never reinstall an old catalog envelope during
recovery. Use a new signed sequence for an approved pause or withdrawal.
The Windows publisher tries to restore a verified previous feed if the switch
leaves the feed missing. The workflow retains that backup as a seven-day
Actions artifact. A website-link timeout after assets are published needs a
separate link check as caches refresh.
