# Neucleosoft Actions usage, 27 September 2026

I checked September billing across all 15 Neucleosoft repositories to account for the 917 minutes outside Jaquar. Almost all of it comes from `neu-invoicing-pro`. The detailed usage report and repository-specific summaries agree, and the totals reconcile to the organization's 2,000 minutes. All recorded minutes are Linux; the allowance covered the full $12.00 compute value, leaving $0 net charged.

| Repository | September minutes | Share of organization |
| --- | ---: | ---: |
| jaquar | 1,083 | 54.15% |
| neu-invoicing-pro | 909 | 45.45% |
| dwin-tools | 8 | 0.40% |
| Other 12 repositories | 0 recorded | 0% |

Zero means no metered Actions minutes in this report, not proof that a repository has no workflows. The latest attempted runs in [Invoicing](https://github.com/neucleosoft/neu-invoicing-pro/actions/runs/36253381505) and [dwin-tools](https://github.com/neucleosoft/dwin-tools/actions/runs/35466768345) were blocked by billing before a runner started. September's totals therefore do not predict the full demand once runs are allowed again.

**Invoicing is the other large consumer.** I read its repository instructions and current CI at `0302c5a0e0e440f794c1b95212b885a2bb5203e8`, then collected job records for all 285 retained September runs. Seventy-five runs used a runner. Job timestamps estimate 915 rounded minutes, slightly above billing's authoritative 909. The breakdown is:

| Job group | Estimated minutes |
| --- | ---: |
| Four live database-test shards | 525 |
| RLS guards and tenant-isolation tests | 222 |
| Lint, types and unit tests | 148 |
| Changed-file selection | 20 |

Database jobs account for about 82% of the estimated total. Individual expensive runs used 84–101 runner minutes across their parallel jobs. For example, [this successful PR check](https://github.com/neucleosoft/neu-invoicing-pro/actions/runs/35352052215) used about 101 rounded runner minutes. These jobs create temporary Neon branches and run database suites over the network. That uses GitHub runner time and separate Neon resources; the Neon charges were not measured in this audit.

The workflow already has concurrency cancellation, timeouts, dependency caching and changed-file selection for its four live-test shards. The RLS job runs unconditionally, including for web-only and documentation-only changes. The database selector includes `server/`, `packages/db/`, `packages/shared/` and workflow files, but misses the root lockfile and other dependency/runtime configuration. I would correct that coverage before applying the same selector to additional jobs.

I would make these changes in separate commits:

1. Remove automatic main-push repetition while keeping validation of the chosen release commit. Main pushes consumed about 261 estimated minutes, roughly 29% of Invoicing's total. Removing those runs alone would leave about 648 of its 909 billed minutes in this historical scenario. Alongside Jaquar's estimated 289-minute reduction, organization usage would be about 1,450 minutes, with other activity unchanged. These are estimates from historical runs, not a future allowance guarantee.
2. Run the full database suite for a backend PR when it is ready to merge, with new validation whenever the tested code changes. Keep relevant checks during development and skip database work for changes proven unrelated. Invoicing has been in production since 23 September, so tenant-isolation, accounting and tax calculations still need coverage before changes ship. Its existing manual Render release process already avoids deployment on every merge.
3. Benchmark a temporary PostgreSQL 18 service on the GitHub runner for the bulk of database tests. The repository already supports localhost Postgres, and `docs/infrastructure.md` records developer tests becoming 3–6 times faster after moving off remote Neon. That is evidence for a CI experiment, not a measured hosted-runner saving. Preserve role setup, fresh migrations and the complete isolation checks, and keep a smaller Neon-specific compatibility check before releases. The CI database must remain disposable and separate from business data.

`dwin-tools` is not worth prioritizing for cost reduction. I checked its six September runs and workflow at `c10fd9dbd492932fffcbdd7601a74265bbb29752`. Four runs executed its Python 3.9/3.12 matrix, costing two rounded minutes each. The tests took about 26 seconds in total across all eight jobs. Removing useful format-compatibility coverage would save very little.

**Running locally and reporting to the PR:** I would start with a single local verification command that checks out the exact PR commit in a clean directory, creates a disposable PostgreSQL 18 database, runs the same migration, RLS, accounting and isolation suites, and publishes the result. GitHub's commit-status API supports pending, success, failure and error states from external systems, and shows them on the corresponding PR. A short PR comment can carry the suite results and link from the status. This reporting uses API requests without a GitHub-hosted runner. It would not create an Actions job or make ordinary local log files into Actions artifacts. [GitHub commit statuses](https://docs.github.com/en/rest/commits/statuses)

The report would record the tested commit, base commit, tool versions, commands, exit codes, duration and skipped suites. Success must come from the completed commands. A different PR head needs its own validation; a changed merge base can also require another run. Tests would use generated fixtures and throwaway credentials, with business data and production connection settings excluded. The local runner would keep detailed logs privately and publish only a sanitized summary. Publishing credentials should stay outside the test process. A local status records a result from a trusted developer machine; it is not independent hosted verification or proof that another operating system passes.

A self-hosted GitHub Actions runner is the automated alternative. GitHub queues the existing workflow on our hardware and presents its normal job logs, statuses and reports. Current GitHub documentation says self-hosted runner usage is free; hardware, maintenance and any applicable artifact-storage costs remain ours. I would use a dedicated machine or isolated VM with limited concurrency, rather than install an unrestricted background runner in a busy coding workspace. The machine must be available for jobs to finish. [Self-hosted runners](https://docs.github.com/en/actions/concepts/runners/self-hosted-runners), [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

Moving PostgreSQL onto a GitHub-hosted runner, as proposed above, is a third option: it removes remote database latency and Neon test-compute consumption, but still consumes hosted runner minutes. For the lowest-maintenance first step, I would build local verification plus PR reporting, then add a self-hosted queue only if manual execution becomes inconvenient. Release validation would still include the deployed environment's requirements and a small Neon compatibility check. This is a proposed workflow; no runner was registered and no test status was published during this discussion.

The existing [Lucidity and Jaquar audit](ci-cost-audit-2026-09-27.md) covers those repositories. This follow-up is read-only apart from this report: no workflow, provider, billing or deployment settings changed, and no CI runs were triggered. Raw billing evidence is in `.context/ci-audit-neucleosoft-usage-detail.json` and `.context/ci-audit-neucleosoft-by-repo.json`; workflow sources, job records and analysis are in `.context/ci-audit/`. I validated all 291 additional run records were collected and that the repository totals match organization billing.
