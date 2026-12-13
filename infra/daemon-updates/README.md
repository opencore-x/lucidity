# Direct daemon downloads

Managed clients reject redirects and never contact npm to install dependencies.
Serve complete runtime archives and signed catalogs through the existing API
hostname and Caddy server; no new host, DNS name or database is required.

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

The version is illustrative. Use the exact approved release declaration and
platform matrix. Plan archive URLs as
`https://api.lucidity.build/computer-releases/VERSION/lucidity-VERSION-PLATFORM.tgz`
before packing (`api.lucidity.build` imports the same file as a `handle /computer-releases/*`
block). Versions already in the catalog keep their `api.lucidity.my` URLs. Bootstrap feeds use the corresponding `catalogs/CHANNEL.json`.
Keep source archives, artifact-path maps, build reports and private signing keys
outside this directory. The route serves only platform archives and the three
named catalogs; directory listings and other filenames return 404. Catalogs and
archives use `no-store`. Archive URLs are immutable, but the installed Caddy 2.6
cannot use the newer status-matched header syntax; a blanket immutable cache
header also cached 404/416 responses. Keep the conservative policy until
successful-response-only caching passes native tests on the deployed proxy.

Publish archives before their catalog. Copy each file to a temporary path outside
the public namespace, verify its signed byte count and SHA-512, then atomically
install it without replacing an existing version. An existing file is reusable
only when its digest matches. Fetch every newly offered archive from its final
HTTPS URL with redirects disabled and compare the downloaded bytes before
activating the catalog. Sign with `scripts/sign-update-catalog.mjs`, supplying the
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
