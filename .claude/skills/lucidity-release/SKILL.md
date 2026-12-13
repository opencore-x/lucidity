---
name: lucidity-release
description: Ship an approved Lucidity release (API, npm and daemon, update catalog, desktop installers, mobile) in the right order, then prove every part is live before calling it released. Use when cutting or promoting a release, publishing installers, or answering "is it released?". Not for feature PRs into dev, and never a reason to release without approval.
---

# Release Lucidity

This is the order and the finish line. The how-to lives in the runbooks linked
below; read the one for each part before running it. Releases need approval for
that release. Mobile EAS builds only run when asked for in that message.

## Ground rules

- Mac builds run on the Mac mini only. Stop heavy work below 10 GB free disk.
- Never squash. Feature PRs rebase-merge into `dev`; `main` only moves through
  `node scripts/prerelease/promote.mjs PR_NUMBER` after **Prerelease approval**
  passes for that exact candidate. A changed source, version or base needs a new run.
- A missing, failed, cancelled, skipped or billing-blocked check is not a pass.
- A release PR states `API release: needed` or `API release: not needed`.

## Order

1. **Batch.** Merge the reviewed PRs into `dev`. Branch `release/prepare-YYYYMMDD`
   from `dev`, add the `chore: prepare ...` version commits, open the PR into
   `main` and wait for Prerelease. A hotfix branches from `main` and targets it.
   See [development workflow](../../../docs/development-workflow.md).
2. **Promote** with `promote.mjs`. Then sync `main` back into `dev` with a PR.
   The repo deletes merged head branches, so check `git ls-remote --heads origin main`
   after the sync and recreate `main` at the sync PR's head SHA if it is gone.
3. **API** deploys itself from `main` (`api-deploy.yml`). Watch the run to green.
   See [API deployment](../../../docs/api-deployment.md).
4. **npm and daemon**: `gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z`.
   No local `npm login` is needed. See [npm release](../../../docs/npm-release.md)
   and [automation handoff](../../../docs/release-automation-handoff.md).
5. **Desktop installers.** Build the daemon setup payload from a daemon version the
   catalog will list, sign it on the Mac, then build the installers with it. Sign
   the next catalog sequence listing the daemon and every new release ID
   (`scripts/sign-update-catalog.mjs`) and upload it. Only then publish the GitHub
   release (Mac) and replace `tester-win32-x64.yml` last (Windows tester). The website
   and auto-update both follow those, so publishing earlier hands out installers
   whose setup the catalog rejects. See [desktop distribution](../../../docs/desktop-distribution.md)
   and [daemon updates](../../../docs/daemon-updates.md#assemble-the-desktop-setup-payload).
6. **Mobile** uses the guarded scripts in the development workflow, never raw EAS.

## Done means checked

Say "released" only after each shipped part passes its check, and name anything
not checked. "Merged to main" is not released.

```sh
gh run list -w "Deploy API" -L 3                 # success on the main head SHA
npm view @opencorelabs/lucidity version          # the new version
curl -s https://api.lucidity.build/computer-releases/catalogs/internal.json \
  | python3 -c "import json,sys,base64;p=json.loads(base64.b64decode(json.load(sys.stdin)['payload']));print(p['sequence'],[d['artifact']['version'] for d in p['daemons']])"
gh release view desktop-vX.Y.Z -R opencore-x/lucidity-releases   # assets present, marked Latest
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
- **A failed deploy after promotion:** re-run it on `main` once the cause is fixed.
  Do not report the release as done in the meantime.
