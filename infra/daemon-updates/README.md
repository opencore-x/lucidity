# Direct daemon downloads

Managed clients reject redirects and never contact npm to install dependencies.
Catalog URLs stay on the existing API hosts. After the [internal catalog cutover](../../docs/desktop-hosted-distribution.md#internal-catalog-cutover), Caddy proxies only internal.json to a dedicated R2 Worker. Runtime
archives for agent versions released after Desktop 0.7.0 live in Cloudflare R2
at `https://downloads.lucidity.build`. Versions already in the catalog, up to the
one shipped with Desktop 0.7.0, keep their API server URLs and files, because a
published declaration cannot change.

## Catalog checks

The catalog is a signed policy file. It tells the managed daemon which releases
are compatible, which versions are required or withdrawn, and where to download
approved runtime archives. The internal catalog is served by DigitalOcean on
both `api.lucidity.my` and `api.lucidity.build`.

A running managed daemon checks the catalog once an hour by default, about 24
routine requests per day for an always-on computer. Setup and updater startup
check immediately. A newly observed authenticated client release can also trigger
an earlier check. Existing bootstraps keep their saved polling interval.

## Runtime archives on R2

The bucket is `lucidity-downloads`, with `downloads.lucidity.build` as its R2
custom domain. Do not add a lifecycle rule that deletes by age: an archive stays
until the cleanup below removes it. Desktop release uploads use the protected
`desktop-runtime-publication` GitHub environment in `opencore-x/lucidity`.
Restrict its deployment branches to `main` and configure its protection rules
before enabling production use. Set the environment variable `R2_ACCOUNT_ID` and
the environment secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from an R2 S3
credential with Object Read & Write limited to `lucidity-downloads`. The workflow
fixes `R2_BUCKET` to that bucket. Keep the credential out of repository secrets
and the signing environment. [Cloudflare R2 credential setup](https://developers.cloudflare.com/r2/get-started/s3/)

A release goes in this order:

1. `node scripts/daemon-archives/plan.mjs VERSION` prints the three URLs. Use them
   as `archiveUrl` for `pack-runtime.mjs`, so the payload and the catalog carry
   the same ones.
2. Dispatch **Publish Desktop runtime archives** on `main`. Supply the full
   current `main` SHA, the matching successful Desktop Prerelease run ID, the
   successful **Desktop hosted signing** run ID on that SHA, and the GitHub
   artifact ID of `desktop-runtime-release-<signing-run-id>-<run-attempt>`.
   Standard hosted Linux checks the signing workflow identity and latest attempt,
   the artifact ZIP SHA-256, and all three runtime sizes and SHA-512 hashes.
   The publisher stops at the 8 GB bucket cap, accepts retries for identical
   objects, and refuses replacement. It spot checks the first and last MiB at
   each public URL.
3. Wait for the separately dispatched **Verify daemon archives** run on `dev`.
   It downloads every byte and checks SHA-512. Match its run name to the version
   and declaration digest from the publisher. A successful upload or dispatch
   alone cannot authorize catalog signing. If dispatch fails after an upload,
   rerun the publication workflow with the same inputs or use the verifier
   command printed by the publisher.
4. `node scripts/daemon-archives/retire.mjs CATALOG_CANDIDATE.json` lists the
   Desktop entries that would need an agent older than the newest four. Add
   `--write` to set them `supported: false` in the unsigned candidate. **A retired
   Desktop build cannot start new work with a paired computer until it is
   updated**, so tell the owner which builds are listed before writing.
5. Sign with `scripts/sign-update-catalog.mjs`. It refuses a new R2-hosted agent
   without a passed verify run for exactly those files. Activate the catalog as
   below.
6. In separate maintenance, `node scripts/daemon-archives/cleanup.mjs PUBLIC_KEYS` reads the live catalog
   from both API hosts and lists what would be deleted. Add `--delete` to delete.
   It only removes archives of catalog versions older than the newest four that no
   supported entry recommends. Anything else is left alone and named. It reports
   the bucket size and fails above 8 GB. Catalog entries stay.

Catalog signing and activation still require their own trusted signing key and
deployment path. Installer publication separately requires accepted native
installer receipts, the live catalog, and GitHub release write permission. The
runtime upload workflow carries none of those permissions or signing keys.

The 10 GB free storage allowance is per Cloudflare account, so other buckets count
toward it. Four releases of three archives come to about 4.3 GB.

A deleted agent cannot be downloaded again. Setup from an old installer still
works because it uses the copy bundled in the installer, and rollback uses the
previous copy already on the computer. The updater picks the lowest version that
satisfies a computer's supported Desktop builds, and those archives are never
deleted. A computer with no supported build enrolled that still needs an update
(below the catalog minimum, or on a withdrawn version) could be offered a deleted
file and fail to download it. Installing the current Desktop build fixes that.

### Windows Tester baseline archives

The Windows Tester 0.7.2 baseline uses a Windows-only daemon 0.19.2 declaration.
The prior [0.19.1 public archive](https://github.com/opencore-x/lucidity/actions/runs/53117605147)
stays intact. Before NSIS packaging, official staging checks the 0.19.2 URL.
If it exists, staging downloads it and compares the complete size and SHA-512.
A different file stops staging before packaging. The public check does not
reserve the URL. The protected publisher still enforces immutable writes.

After official staging and independent installation pass, the protected publisher accepts
`publication_mode=windows-baseline`. Supply the exact main SHA and Desktop
Prerelease run, the baseline workflow run ID, the baseline ZIP artifact ID and
its installed evidence artifact ID. Use the original first attempt.

Staging checks both artifact ZIP digests, the exact installed receipt, and the
source tarball and Windows runtime SHA-512. The publisher receives only the
Windows runtime file and the unchanged release declaration. Wait for
**Verify daemon archives** to pass for the single Windows runtime and its
declaration digest before requesting signed predecessor catalog approval. On
retry, reuse an existing successful first-attempt verifier only when it matches
that exact declaration and verifier source. A matching archive alone cannot
authorize the catalog change.
The rehearsal artifacts are for testing. Normal Desktop publication uses the
existing signing inputs and requires the complete Desktop runtime matrix.

### Windows Tester baseline predecessor

After the exact public runtime passes full SHA-512 verification, the
**Desktop Windows baseline catalog** workflow can append support for that
Tester before authenticated readiness. It shares the `desktop-catalog`
protected environment and catalog origin with normal Desktop distribution.
An uncredentialed preflight shows the proposed append and public verifier run
before the approval prompt. The protected job repeats the checks and compares
the result with the preflight proof. The release owner approves the workflow
separately on the exact approved
`main` commit. Its `baseline` JSON takes `prereleaseRun`, `baselineRun`,
`baselineArtifact`, `baselineEvidence`, `archiveVerificationRun`,
`keysSha256` and `previousSha256`. Use the official baseline ZIP and
independent install receipt from attempt 1, plus attempt 1 of the public
verification run for the same runtime. Review `previousSha256` against the
identical signed envelope on both public hosts and `keysSha256` against the
bootstrap key map used by the staged installer.

If an activation stops after the write might have happened, compare the
authenticated live catalog with the verified installer release ID and exact
daemon declaration. When both entries match, reconcile the existing append
without another write. If both are absent, review the live digest before
requesting a fresh first-attempt run. Stop for review if the entries disagree.

The only new entries are the staged Windows Tester 0.7.2 release ID and its
Windows-only daemon 0.19.2. The daemon inherits the published 0.19.0
compatibility declaration. Existing catalog policy, releases and
recommendations are preserved. The signed activation digest is the
predecessor for baseline readiness. Normal Desktop 0.8.0 activation and
installer publication keep their own workflows and approvals.

Existing Windows clients keep their 0.19.0 recommendation. An older Windows
daemon that has recorded a failure for 0.19.0 can select 0.19.2 as a fallback
under the existing selector. Review that behavior before catalog approval.

## API server hosting

Install `downloads.caddy` as `/etc/caddy/lucidity-downloads.caddy` before using
the [production Caddy template](../powersync/Caddyfile.production). Its route
matches both `api.lucidity.my` and `/computer-releases/*`, since the existing site
also serves the apex and www hostnames. Those hostnames and all other API paths
keep their existing proxy behavior. The nested route preserves matcher ordering,
so the private-path catchall cannot precede the archive and catalog handlers.
Preserve all other live sites and TLS configuration when applying the template's
API route. Validate the complete resulting configuration before an approved
reload. Installing the route alone does not publish files, create keys, enroll
computers or authorize a production catalog.

New Desktop installers, updater metadata and release notes live in
`opencore-x/lucidity`. The separate `opencore-x/lucidity-releases` repository
retains the historical Desktop feeds and downloads. Daemon catalogs and complete
runtime downloads use this direct HTTPS route because managed downloads reject
redirects.
Neither hosting arrangement conceals shipped JavaScript: Electron archives and
the daemon runtime can be inspected by anyone who downloads them. The
[license audit](../../docs/license-audit.md) records third-party terms and
earlier artifact licensing. Stage compiled output and preserve upstream
notices. Keep unrelated repository files, credentials and signing keys out of
public artifacts. Packaging does not encrypt executable code.

Public files live beneath `/opt/apps/lucidity-updates/public`:

```text
computer-releases/
  0.10.0/lucidity-0.10.0-darwin-arm64.tgz
  0.10.0/lucidity-0.10.0-darwin-x64.tgz
  0.10.0/lucidity-0.10.0-win32-x64.tgz
  catalogs/beta.json
```

The version is illustrative and these files are the versions published before
R2. `api.lucidity.build` imports the same file as a `handle /computer-releases/*`
block. Versions already in the catalog keep their `api.lucidity.my` or
`api.lucidity.build` URLs. Bootstrap feeds stay on `api.lucidity.my` and use the
corresponding `catalogs/CHANNEL.json`.
Keep source archives, artifact-path maps, build reports and private signing keys
outside this directory. The route serves only platform archives and the three
named catalogs; directory listings and other filenames return 404. Catalogs and
archives use `no-store`. Archive URLs are immutable, but the installed Caddy 2.6
cannot use the newer status-matched header syntax; a blanket immutable cache
header also cached 404/416 responses. Keep the conservative policy until
successful-response-only caching passes native tests on the deployed proxy.

Publish archives before their catalog, and do not activate it until the complete
public files have passed the SHA-512 check above. For the files already on this
server, an existing file is reusable only when its digest matches and is never
replaced. Sign with `scripts/sign-update-catalog.mjs`, supplying the
previous signed catalog, trusted public keys and the assembler's verified
artifact map. For the internal channel use the protected Worker activation above. For local channels, atomically replace the JSON only after native and
compatibility acceptance and release approval. Never roll catalog sequence back;
pause or withdraw through a new signed sequence.

The serving account needs read/traverse access only. The publishing account owns
the directory; do not give the API process or Caddy write access. Preserve
previous compatible archives for rollback. TLS/proxy and company-device tests
remain required; removing npm downloads does not bypass network restrictions.

Run `python3 infra/daemon-updates/test_downloads.py /absolute/path/to/caddy` to
exercise the fragment using an isolated loopback listener, temporary public
files and no production configuration or service changes. It checks archive
bytes, range requests, caching, catalog content, missing/private paths and the
fallback route. Production HTTPS and real signed content are separate checks.

On 25 November 2026 the acceptance script passed against Caddy 2.6.2 on the
existing hosting server using only a temporary directory and loopback listener.
The listener and directory were removed afterward. No production route or
catalog was installed. Local evidence: `.context/daemon-download-route.log`.

On 26 November the namespace/hostname route from `e436c11b` was installed in the
existing live Caddyfile, preserving the other sites, followed by the tested
no-store fix in `cfb22972`. Full Caddy validation/reload and direct origin checks
passed. The public directory is empty, owned by `deploy:caddy` with mode 0750;
Caddy can read it but cannot write it. API HTTPS returns 200; missing catalogs,
archives and private paths return 404 without redirects. Public apex/www probes
returned Cloudflare 403, while their direct origin routes returned 302/200;
public website access remains a separate check. No catalog, source archive,
installer or runtime was uploaded, and no client was enrolled. Backups remain at
`/etc/caddy/Caddyfile.before-daemon-downloads-20261126` and
`/etc/caddy/lucidity-downloads.before-no-store-20261126.caddy`.

Evidence is in `.context/catalog-host-{route-tests,activation,origin-checks,cache-before,cache-after,cache-activation}.log`
and `.context/catalog-host-{https-checks,final-https}.json`. The source-distribution audit is
`.context/public-npm-source-audit.json` and
`.context/catalog-payload-source-audit.json`. The commercial licensing choice is recorded; rebuild compiled-only packages
and obtain final versioned release approval before publishing content.
