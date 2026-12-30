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
     Run **Desktop managed daemon input**, then **Desktop runtime inputs**,
     then **Desktop hosted signing** with approval in the `desktop-release`
     environment. Use the
     [hosted signing guide](../../../docs/desktop-distribution.md#hosted-mac-signing)
     for workflow inputs, credentials and output receipts. Follow the
     [fresh Mac setup checks](../../../docs/desktop-distribution.md#test-a-fresh-mac-setup-before-publishing)
     for each architecture before packing and again on the packaged app.
     The managed archive is
     not the npm tarball and is never published to npm; the catalog's runtime archives
     are what clients download.
   - For the unsigned Windows installer, follow the separate
     [Windows tester runbook](../../../docs/desktop-distribution.md#opt-in-unsigned-windows-tester-channel).
     Check that every installer release ID ends in `-setup-<digest>`. The payload's
     `apiUrl` must equal the desktop default (`https://api.lucidity.build` from
     0.5.2) or the app rejects it. Keep the bootstrap `feedUrl` on `api.lucidity.my`;
     new archive URLs are on `downloads.lucidity.build`, the payload and catalog must
     carry the same ones, and older catalog entries keep theirs. Mac installers are signed and notarized; Windows is the unsigned tester.
   - Upload the runtime archives with `scripts/daemon-archives/publish.mjs DIR --publish`,
     then run the `verify-daemon-archives.yml` command it prints and wait for green.
     Don't download the full files to the Mac. Never activate a catalog before that run passes.
   - Run `scripts/daemon-archives/retire.mjs CANDIDATE.json` on the next catalog
     sequence. Retiring a Desktop build blocks its new work until it is updated, so
     name the listed builds to Ankit before `--write`. Then sign with
     `scripts/sign-update-catalog.mjs` (previous catalog, keys, artifact map), keeping
     existing entries and adding the daemon and every new release ID, and replace
     `catalogs/internal.json` last.
   - Once it is live, run `scripts/daemon-archives/cleanup.mjs PUBLIC_KEYS`, check the
     list, then add `--delete`. It keeps the newest four agent versions. Stop if the
     bucket is over 8 GB. See [direct downloads](../../../infra/daemon-updates/README.md#runtime-archives-on-r2).
   - Only then publish in `opencore-x/lucidity`. Create the GitHub release as a draft, upload the big files one
     at a time (a 500 MB asset can time out with a 408, retry it alone), verify size and
     digest, publish as Latest. Windows: versioned installer first, then replace
     `tester-win32-x64.yml` last, release stays a prerelease. The website and
     auto-update both follow those, so publishing earlier hands out installers whose
     setup the catalog rejects. The first source-repository release needs a
     manual in-place install for clients on the historical feed. Keep unrelated
     GitHub releases from taking the Mac Desktop Latest feed.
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
