# Direct daemon downloads

Managed clients reject redirects and never contact npm to install dependencies.
Signed catalogs stay on the existing API hostname and Caddy server. Runtime
archives for agent versions released after Desktop 0.7.0 live in Cloudflare R2
at `https://downloads.lucidity.build`. Versions already in the catalog, up to the
one shipped with Desktop 0.7.0, keep their API server URLs and files, because a
published declaration cannot change.

## Runtime archives on R2

The bucket is `lucidity-downloads`, with `downloads.lucidity.build` as its R2
custom domain. Do not add a lifecycle rule that deletes by age: an archive stays
until the cleanup below removes it. The scripts use R2's S3 API (wrangler stops
at 315 MB per upload) with an Object Read & Write token limited to this bucket.
Keep it in `~/.config/cloudflare/lucidity-r2.env`, mode 600, outside the
repository:

```sh
R2_ACCOUNT_ID=...
R2_BUCKET=lucidity-downloads
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
```

Load it with `set -a; source ~/.config/cloudflare/lucidity-r2.env; set +a`.
`cleanup.mjs` and the catalog signer need the daemon built first, and the signer
needs `gh` signed in. A release goes in this order:

1. `node scripts/daemon-archives/plan.mjs VERSION` prints the three URLs. Use them
   as `archiveUrl` for `pack-runtime.mjs`, so the payload and the catalog carry
   the same ones.
2. `node scripts/daemon-archives/publish.mjs ASSEMBLED_RELEASE_DIRECTORY` checks
   every local file's size and SHA-512 against `release.json` and reads the
   bucket. Add `--publish` to upload. It never replaces an object, stops before
   the bucket would pass 8 GB and can be rerun after a dropped connection. R2
   checks each uploaded part's Content-MD5. It cannot check SHA-512, so the
   declared value is only recorded on the object. From the public address the
   script then requires a direct 206 answer, no content encoding, the declared
   total size and matching first and last MiB.
3. Run the `gh workflow run verify-daemon-archives.yml ...` command it printed and
   wait for the run to pass. A GitHub Linux job downloads each complete public
   file and compares its SHA-512, so the Mac doesn't have to pull about 1 GB back
   over a home connection. The workflow runs from `dev`, uses the account's
   Actions minutes and is blocked by a billing failure like any other job.
4. `node scripts/daemon-archives/retire.mjs CATALOG_CANDIDATE.json` lists the
   Desktop entries that would need an agent older than the newest four. Add
   `--write` to set them `supported: false` in the unsigned candidate. **A retired
   Desktop build cannot start new work with a paired computer until it is
   updated**, so tell the owner which builds are listed before writing.
5. Sign with `scripts/sign-update-catalog.mjs`. It refuses a new R2-hosted agent
   without a passed verify run for exactly those files. Activate the catalog as
   below.
6. `node scripts/daemon-archives/cleanup.mjs PUBLIC_KEYS` reads the live catalog
   from both API hosts and lists what would be deleted. Add `--delete` to delete.
   It only removes archives of catalog versions older than the newest four that no
   supported entry recommends. Anything else is left alone and named. It reports
   the bucket size and fails above 8 GB. Catalog entries stay.

The 10 GB free storage allowance is per Cloudflare account, so other buckets count
toward it. Four releases of three archives come to about 4.3 GB.

A deleted agent cannot be downloaded again. Setup from an old installer still
works because it uses the copy bundled in the installer, and rollback uses the
previous copy already on the computer. The updater picks the lowest version that
satisfies a computer's supported Desktop builds, and those archives are never
deleted. A computer with no supported build enrolled that still needs an update
(below the catalog minimum, or on a withdrawn version) could be offered a deleted
file and fail to download it. Installing the current Desktop build fixes that.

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

The public `opencore-x/lucidity-releases` repository holds desktop installers,
updater metadata and release notes. It does not mirror the private source
repository or its Git history. Daemon catalogs and complete runtime downloads
use this direct HTTPS route because managed downloads reject redirects.
Neither hosting arrangement conceals shipped JavaScript: Electron archives and
the daemon runtime can be inspected by anyone who downloads them. Lucidity-owned
code now uses the commercial license; the [license audit](../../docs/license-audit.md)
records preserved third-party terms and the old AGPL artifacts. New packages
must exclude original Lucidity source and maps without removing upstream
notices. Keep unrelated repository files, credentials and signing keys out of
public artifacts. Packaging does not encrypt executable code.

Public files live beneath `/opt/apps/lucidity-updates/public`:

```text
computer-releases/
  0.10.0/lucidity-0.10.0-darwin-arm64.tgz
  0.10.0/lucidity-0.10.0-darwin-x64.tgz
  0.10.0/lucidity-0.10.0-win32-x64.tgz
  catalogs/internal.json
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
artifact map. Atomically replace the channel JSON only after native and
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
