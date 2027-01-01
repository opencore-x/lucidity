---
name: lucidity-release
description: Ship an approved Lucidity release (API, npm and daemon, update catalog, desktop installers, mobile) in the right order, then prove every part is live before calling it released. Use when cutting or promoting a release, publishing installers, or answering "is it released?". Not for feature PRs into dev, and never a reason to release without approval.
---

# Release Lucidity

This is the order and the finish line. The how-to lives in the runbooks linked
below; read the one for each part before running it. Releases need approval for
that release. Mobile EAS builds only run when asked for in that message.

## Ground rules

- Run CI, builds and all release steps on standard GitHub-hosted runners.
  Keep home computers out of the release path. If a step lacks a hosted
  workflow, add and verify that workflow before shipping. See the
  [runner policy](../../../docs/development-workflow.md#mac-runner-policy).
- Never squash. Feature PRs rebase-merge into `dev`; `main` only moves through
  `node scripts/prerelease/promote.mjs PR_NUMBER` after **Prerelease approval**
  passes for that exact candidate. A changed source, version or base needs a new run.
- A missing, failed, cancelled, skipped or billing-blocked check is not a pass.
- Before each release or hotfix, review all open Lucidity tasks titled
  `Fallback cleanup for ...`, record each outcome and list the reviewed IDs on
  the release PR's `Fallback cleanup:` line. Use `none` only after checking.
  Follow the [compatibility policy](../../../docs/development-workflow.md#compatibility-fallbacks).
- A release PR states `API release: needed` or `API release: not needed`.

## Order

1. **Batch.** Merge the reviewed PRs into `dev`. Branch `release/prepare-YYYYMMDD`
   from `dev`, add the `chore: prepare ...` version commits, open the PR into
   `main` and wait for Prerelease. A hotfix branches from `main` and targets it.
   See [development workflow](../../../docs/development-workflow.md).
2. **Promote** with `promote.mjs`. Then sync `main` back into `dev` with a
   reviewed PR or a fast-forward when possible, following the
   [promotion workflow](../../../docs/development-workflow.md#promotion-commands-for-humans-and-ai-agents).
3. **API** deploys itself from `main` (`api-deploy.yml`). Watch the run to green
   before step 4: the new daemon calls API routes the old API lacks.
   See [API deployment](../../../docs/api-deployment.md).
4. **npm and daemon**: `gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z`.
   No local `npm login` is needed. The run goes green a few minutes before
   `npm view` shows the version, so poll before calling it failed. See [npm release](../../../docs/npm-release.md)
   and [automation handoff](../../../docs/release-automation-handoff.md).
5. **Desktop installers.** The order is daemon archive, payload, installers,
   upload the archives, catalog, then publish. Details in [desktop distribution](../../../docs/desktop-distribution.md)
   and [daemon updates](../../../docs/daemon-updates.md#assemble-the-desktop-setup-payload).
   - Use the hosted workflows on the approved `main` commit in this order.
     Run **Desktop managed daemon input**, then **Desktop runtime inputs**
     with the managed run ID, then **Desktop hosted signing** with approval in the `desktop-release`
     environment. Use the
     [hosted signing guide](../../../docs/desktop-distribution.md#hosted-mac-signing)
     for workflow inputs, credentials and output receipts. Follow the
     [fresh Mac setup checks](../../../docs/desktop-distribution.md#test-a-fresh-mac-setup-before-publishing)
     for each architecture before packing and again on the packaged app.
     The managed archive is
     not the npm tarball and is never published to npm; the catalog's runtime archives
     are what clients download.
   - Run **Desktop Windows tester staging** on the same approved `main` commit
     with the successful signing run and reviewed catalog key-map digest.
     The Windows runtime receipt identifies the input matrix. Keep the
     installer and its matching evidence artifact. The hosted
     signed-out install and launch check is one part of acceptance. Record paired
     setup, profile retention and an in-place upgrade for the exact installers
     on hosted infrastructure. See the
     [Windows tester runbook](../../../docs/desktop-distribution.md#opt-in-unsigned-windows-tester-channel).
   - Check that every installer release ID ends in `-setup-<digest>`. The payload
     `apiUrl` must match the app default, `https://api.lucidity.build`. Keep the
     bootstrap feed on `api.lucidity.my`. New runtime archive URLs on
     `downloads.lucidity.build` must match in the payload and catalog. Preserve
     existing catalog URLs. Mac installers are signed and notarized. Windows
     uses the unsigned tester channel.
   - Run **Publish Desktop runtime archives** on the approved `main` commit in
     the protected `desktop-runtime-publication` environment. Use the exact
     signing attempt's runtime artifact. Wait for the separate hosted **Verify
     daemon archives** run on `dev` to pass the full public SHA-512 check for
     the matching declaration digest before catalog signing. See the
     [R2 runtime archive runbook](../../../infra/daemon-updates/README.md#runtime-archives-on-r2).
   - Follow the [hosted distribution runbook](../../../docs/desktop-hosted-distribution.md#review-and-run)
     with the exact signing and staging receipts, runtime verification and public
     notes. Stage the official Windows baseline, verify its public runtime and
     obtain separate approval for the supported catalog predecessor. Complete
     authenticated readiness on all three hosted targets before approving
     `desktop-catalog` signing and activation. Verify both API hosts serve the same
     authenticated envelope. Complete fresh paired setup and in-place upgrade
     with profile and daemon data retention on both Mac architectures and
     Windows before approving `desktop-publication`. The publisher verifies
     asset sizes and digests, marks the complete Mac release Latest, and switches
     the Windows tester feed last.
     Confirm the website links to the expected installers. Existing clients on
     the historical feed need a one-time manual in-place install.
   - Keep client retirement and archive cleanup as separately approved
     maintenance on hosted infrastructure. Before retiring a build, tell Ankit
     which clients would lose the ability to start new work. Follow the 8 GB
     bucket cap and retention rules in the
     [R2 runtime archive runbook](../../../infra/daemon-updates/README.md#runtime-archives-on-r2).
6. **Mobile** uses the [guarded hosted release workflows](../../../docs/development-workflow.md#api-native-mobile-and-ota-releases).

## Done means checked

Say "released" only after each shipped part passes its check, and name anything
not checked. "Merged to main" is not released.

```sh
gh run list -w "Deploy API" -L 3                 # success on the main head SHA
npm view @opencorelabs/lucidity version          # the new version
curl -s https://api.lucidity.build/computer-releases/catalogs/internal.json \
  | python3 -c "import json,sys,base64;p=json.loads(base64.b64decode(json.load(sys.stdin)['payload']));print(p['sequence'],[c['id'] for c in p['clients']],[d['artifact']['version'] for d in p['daemons']])"
gh release view desktop-vX.Y.Z -R opencore-x/lucidity            # assets present, marked Latest
curl -s https://lucidity.build/ | grep -oE 'Lucidity-[A-Za-z]+-[0-9.]+-[a-z0-9-]+\.(dmg|exe)' | sort -u
```

The website's download links refresh from the release feeds every five minutes and
the page is cached for five more, so allow ten minutes before reading a stale
link as a failure. Also hit one route or page that only the new API serves.

## When a step fails

- **Deploy API fails with "No space left on device":** the host is full. The
  install script prunes old releases; if it still fails, someone with host access
  checks `df -h` and `du -sh /opt/apps/lucidity-api/releases/*`.
- **Every Actions job fails in seconds:** GitHub billing. It is a blocker, not a pass.
- **Hosted installer upload stops partway through:** read back the live catalog
  and both releases before another dispatch. Follow the recovery steps in the
  [hosted distribution runbook](../../../docs/desktop-hosted-distribution.md#review-and-run).
- **A failed deploy after promotion:** re-run it on `main` once the cause is fixed.
  Do not report the release as done in the meantime.
