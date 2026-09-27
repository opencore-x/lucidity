# CI costs, 27 September 2026

I checked GitHub billing, 745 retained September workflow runs and their jobs, the current workflows in both repositories, and Lucidity's Render deployment settings. Both projects are still in development. I would keep frequent small commits, run relevant checks locally, and reserve full cloud validation for a deliberate release candidate. No workflow, billing setting, deployment setting or database state was changed during this audit.

Sources were Lucidity main at `bf4fc91e207237e76103c8c6b97897ec537d8885` and Jaquar main at `5ffe17c88e7306624443ce99963db2330746f634`. The local Jaquar checkout was behind, so I read current files through GitHub instead of changing that checkout. Raw evidence and analysis scripts are in this workspace's gitignored `.context/ci-audit/` and `.context/ci-audit-*.json` files.

**Actual September usage:** GitHub's billing API reports 1,142 runner minutes for Lucidity: 856 Linux, 209 Windows and 77 macOS. That is $12.00 of compute at list prices, entirely covered by the allowance, with $0 net charged. Jaquar used 1,083 Linux minutes, worth $6.498 and also $0 net charged. Neucleosoft as a whole used 2,000 Linux minutes, so its other repositories account for another 917 minutes. Opencore-x's reported Actions usage matches Lucidity's.

The [Neucleosoft follow-up audit](neucleosoft-ci-audit-2026-09-27.md) accounts for the remaining 917 minutes: `neu-invoicing-pro` used 909 and `dwin-tools` used 8. The other 12 repositories have no recorded metered Actions minutes this month.

I also checked all 23 repositories in `opencore-x`. The detailed September usage report attributes every metered Actions minute to Lucidity; the other 22 repositories have no recorded metered usage. There is no additional repository consuming the apparent difference between 1,142 actual minutes and the 2,000-minute allowance. The operating-system rates explain it:

| Lucidity runner | Actual minutes | Recorded compute value | Equivalent Linux minutes, rounded |
| --- | ---: | ---: | ---: |
| Linux | 856 | $5.136 | 856 |
| Windows | 209 | $2.090 | 348 |
| macOS | 77 | $4.774 | 796 |
| Total | 1,142 | $12.000 | 2,000 |

The equivalent column divides recorded compute value by the current Linux rate of $0.006/minute. This explains the allowance consumption without treating 1,142 mixed-platform minutes as 1,142 Linux minutes. The actual compute charge remains $0 after the allowance. Windows and macOS together account for about 57% of Lucidity's compute value, making the cross-platform npm matrix the largest cost-reduction target. The detailed and summary billing responses reconcile; raw evidence is in `.context/ci-audit-opencore-usage-detail.json`, `.context/ci-audit-opencore-billing-refresh.json` and `.context/ci-audit-opencore-repositories.jsonl`. [Current GitHub runner rates](https://docs.github.com/en/billing/concepts/product-billing/github-actions#baseline-minute-costs)

These are minutes, not hours. Each Free organization has its own 2,000-minute allowance, shared by its repositories. Windows and macOS have higher rates, so raw mixed-platform minutes are not interchangeable with Linux minutes. GitHub, EAS, Render and Neon have separate allowances and bills. Buying GitHub capacity will not resolve a Neon quota block. [GitHub billing documentation](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

The latest failed runs in [Lucidity](https://github.com/opencore-x/lucidity/actions/runs/36118198880) and [Jaquar](https://github.com/neucleosoft/jaquar/actions/runs/36233330962) explicitly say billing prevented the jobs from starting. They had no assigned runner. I excluded them from duration estimates. The failures alone do not demonstrate paid execution or failing code.

The workflow breakdown below uses job timestamps, rounded up per job, to locate waste. It is an estimate rather than an invoice: Lucidity sums to 1,150 minutes versus 1,142 in billing; Jaquar sums to 1,082 versus 1,083. Billing totals remain authoritative. Historical runs also used earlier workflow revisions.

| Repository / workflow | Runs with a runner | Estimated runner minutes | Main finding |
| --- | ---: | ---: | --- |
| Lucidity CI | 112 | 450 | 120 minutes on main pushes; no path filtering |
| Lucidity npm package | 40 | 424 | Cross-platform local/global install matrix on relevant PR updates |
| Lucidity mobile beta | 10 | 276 | 263.6 minutes inside the EAS build-and-submit wait step |
| Lucidity Watch native | 0 | 0 | All retained attempts blocked before execution |
| Jaquar CI | 236 | 967 | Firmware 699, panel 236, clock service 32 |
| Jaquar panel zones | 99 | 99 | PR runs 84, scheduled runs 14, manual run 1 |
| Jaquar K LVGL | 2 | 16 | PR/main pair for a prototype now paused |

GitHub rounds each job separately, which matters for matrices and short jobs. The median executed main CI run in either repository consumed about four rounded runner minutes. Frequency and fan-out are the larger issue here. [Job execution and billable time](https://docs.github.com/en/actions/how-tos/monitor-workflows/view-job-execution-time)

**Lucidity changes I would make:**

1. Make mobile releases explicit. `.github/workflows/mobile-beta.yml:4` currently starts after successful main CI and can build both mobile platforms after relevant merges. Its `--wait` at line 84 keeps a GitHub machine occupied while EAS does the build elsewhere. Submit the selected commit to EAS, record its workflow URL, and let the GitHub job exit. Track EAS completion separately; successful submission is not a successful release. The installed EAS CLI supports selecting a ref and defaults to not waiting. One retained run waited about 128 minutes and still failed. The EAS charges are additional and were not measured here.
2. Move the full npm install matrix to explicit package verification before publishing. `.github/workflows/npm-package.yml` currently creates one packing job and six local/global installation jobs across Linux, Windows and macOS. The workflow accounted for about 64% of Lucidity's estimated compute value. Keep both install modes on all supported platforms for releases. During development, a local package smoke check is sufficient unless packaging or platform behavior changed. A future release workflow also needs to build the macOS speech helper and verify the actual archive that will be published; the current Linux packing job alone does not prove that helper is present.
3. Make full CI manually selectable for a release candidate, with affected-package checks during development. `.github/workflows/ci.yml` currently runs the whole type/lint/test suite, including PostgreSQL startup, on every PR update and again on main. Documentation-only changes need no database container. API/database releases still need the real integration suite. Record the tested commit, and repeat relevant validation if it changes before release.
4. Keep native Watch checks tied to native changes and releases. This workflow has generated no measured runner cost yet, so it is not a historical savings claim. Prefer an OTA update for compatible JavaScript changes and a native build when the runtime or native dependencies change. Build only the affected platform when appropriate.

CI, npm package and Watch native were already manually disabled on GitHub before this audit. Mobile beta is active but its automatic path depends on successful CI. I would change the triggers before enabling anything again. Existing Lucidity verification workflows already cancel superseded runs. Dependency caches also already exist; adding generic caching is not the main fix. Turbo has no explicit persisted task cache configured in CI, so its local incremental behavior should not be assumed to survive a fresh hosted runner.

**Jaquar changes I would make:**

1. Use the existing `.github/ci_local.py` for development checks, and make the full GitHub run an explicit check of the final release candidate. The current unfiltered `.github/workflows/ci.yml` runs K firmware, panel and clock-service jobs for unrelated changes elsewhere in the repository. Separate their inputs so a clock-service edit does not compile firmware and a documentation edit does not start any build. Update the local helper alongside workflow changes so the local and hosted commands remain aligned.
2. Remove automatic duplicate main runs. Main-triggered CI consumed about 289 estimated minutes in September, roughly 27% of Jaquar's measured workflow minutes. Removing those runs alone would have left about 794 of Jaquar's billed minutes in this historical scenario. With Neucleosoft's other repositories unchanged, the organization would be around 1,711 minutes. Future usage will depend on development volume.
3. Add cancellation per branch/PR and explicit job timeouts. These are missing in Jaquar. Keep all board/channel, published-version, release-history, native heat/temperature and panel integrity checks before a firmware release. CI binaries remain validation artifacts; releasable firmware still follows the repository's main-checkout build process. Merging makes firmware available, while installation requires the board's explicit Check/Update action.
4. Make K LVGL manual-only while that product remains paused. Its historical cost was only 16 minutes, so this is cleanup rather than the biggest saving. Keep a weekly or manual Figma drift check for panel releases because Figma can change without a Git commit. The weekday schedule cost only 14 minutes in the retained history. If PR path filtering remains, include `K/src/zones.cpp`, which is an input to the comparison but is missing from the current trigger paths.

The active firmware workflow already stopped building the retired four-inch environment. I would not count that removal as a new saving. Both repositories currently report zero stored Actions artifacts and zero cache usage, so cleanup is not the immediate cost reduction. Lucidity's small historical artifact-storage usage was also fully discounted.

**The Render failure in the screenshot is a separate quota problem.** Deployment `dep-dasb233l550s739493sg` started at 11:30 IST on 27 September for documentation-only PR #401. The migration failed at its initial `CREATE SCHEMA IF NOT EXISTS "drizzle"` query because Neon returned: `Your account or project has exceeded the quota. Upgrade your plan to increase limits.` There is no evidence here of a bad migration statement. The previously deployed API remained live, but its own database queries returned HTTP 402 quota errors, still present at 13:20 IST. The API root returned HTTP 200 because that route does not check the database.

Render currently has auto-deploy enabled on every main commit, an empty root directory and no build filter. Recent mobile version, Android configuration and release-documentation merges all caused API builds. I would use deliberate API deployments during development, or at least filter to the API and its transitive shared/database dependencies, lockfile and build configuration. Render supports repository-relative build filters. [Render monorepo filtering](https://render.com/docs/monorepo-support)

I subsequently confirmed the exhausted bucket in the signed-in Neon console: Lucidity used 110.14 CU-hours against its Free plan's 100 monthly compute hours. The project explicitly reports that its compute allowance is exhausted. Storage is only 37.36 MB against 0.5 GB, and network transfer is 368.52 MB. Its single branch has compute autoscaling from 0.25 to 2 CU. Compute consumption measures capacity multiplied by active time, independently of the amount of stored data. At a constant 0.25 CU, 100 CU-hours lasts 400 active hours, about 16.7 days. The console evidence is saved in `.context/neon-quota-check.json` and `.context/neon-quota-billing.json`.

There is an idle-cost issue in the application: `apps/api/src/smartCapture/worker.ts:168` polls every second, and `apps/api/src/lib/taskOccurrences.ts:44` polls every minute. Both were active in the logs. These intervals prevent normal database suspension between uses; Neon documents suspension after five inactive minutes. This explains how even a small database can keep consuming compute. The exact share of the month's usage attributable to each worker has not been measured. [Neon scale to zero](https://neon.com/docs/introduction/scale-to-zero)

Neon access needs to be restored through its quota/account settings or the allowance reset before a deployment retry will work. I did not purchase capacity or retry migrations. Neon MCP is not exposed in this session. The current CLI runs through `npx neon`, but its default credential profile is missing, so the account check used the existing browser login instead.

I would implement this in separate focused changes: mobile release dispatch/waiting, npm release verification, general Lucidity CI triggers, Jaquar job selection/cancellation, and Render deploy filtering. Before landing trigger changes, I would validate the YAML and check representative documentation-only, single-component, shared-dependency and release cases locally. Every release would retain a recorded successful check for its final commit. No expensive cloud run is needed to validate this audit document. Jaquar's repository instructions require approval of the concrete scope before opening its PR, and separate authorization to merge it.
