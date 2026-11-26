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
the daemon runtime can be inspected by anyone who downloads them. Keep private
repository files, source maps, credentials and signing keys out of public
artifacts; packaging is not encryption.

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
`https://api.lucidity.my/computer-releases/VERSION/lucidity-VERSION-PLATFORM.tgz`
before packing. Bootstrap feeds use the corresponding `catalogs/CHANNEL.json`.
Keep source archives, artifact-path maps, build reports and private signing keys
outside this directory. The route serves only platform archives and the three
named catalogs; directory listings and other filenames return 404. Archives have
immutable caching; catalogs have `no-store`.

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
