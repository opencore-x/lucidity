---
name: lucidity-release
description: Ship an approved Lucidity release (API, npm and daemon, update catalog, desktop installers, mobile) in the right order, then prove every part is live before calling it released. Use when cutting or promoting a release, publishing installers, or answering "is it released?". Not for feature PRs into dev, and never a reason to release without approval.
---

# Release Lucidity

This is the order and the finish line. The how-to lives in the runbooks linked
below; read the one for each part before running it. Releases need approval for
that release. Mobile EAS builds only run when asked for in that message.

## Ground rules

- Run native Prerelease checks on standard GitHub-hosted runners and keep the
  Mac mini detached. Use the current
  [runner policy](../../../docs/development-workflow.md#mac-runner-policy)
  for local diagnostics and the manual keyboard regression.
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
5. **Desktop installers.** Run hosted managed input, runtime inputs, and
   Desktop signing with owner approval in `desktop-release`. Stage the exact
   Windows tester and confirm all installers bundle the daemon. Preserve their
   ZIP digests and receipts. Follow the [Desktop installer runbook](../../../docs/desktop-distribution.md).
   - Publish immutable runtime archives with the protected hosted workflow.
     Wait for the separate full public SHA-512 verification of the exact runtime
     declaration. Preserve existing catalog entries and archive URLs.
   - Verify a usable hosted native acceptance path is ready. Use the
     [hosted distribution runbook](../../../docs/desktop-hosted-distribution.md)
     to activate the catalog with separate `desktop-catalog` owner approval.
     Read back the exact authenticated envelope on both API hosts.
   - Run fresh paired setup and in-place upgrade with profile and daemon data
     retention on the exact staged installers on hosted Apple Silicon, Intel
     and Windows. Keep the immutable native receipts linked to the exact
     candidate and active catalog. Signed-out staging leaves these tests pending.
   - Use the separate publication phase and obtain owner approval in
     `desktop-publication` after its evidence check. Keep the Mac draft and
     Windows feed-last protections. Verify the live download links.
6. **Mobile** uses the guarded scripts in the development workflow, never raw EAS.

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
- **Uploads to GitHub return 408:** the uplink is slow. One file at a time, retry
  with backoff, and never publish a partial release.
- **A failed deploy after promotion:** re-run it on `main` once the cause is fixed.
  Do not report the release as done in the meantime.
