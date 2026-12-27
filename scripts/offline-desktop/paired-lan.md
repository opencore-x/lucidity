# Paired Desktop LAN reads

LUCI-642. The daemon listener and Desktop route are opt-in composition points. The daemon starts the listener only with `LUCIDITY_DAEMON_PAIRED_LAN=1` (see `docs/paired-lan-enrollment.md`). Desktop reads through `apps/desktop/src/pairedLanDesktop.ts` instead of this route, behind its own switch (see `docs/paired-lan-desktop.md`).

## Compose the daemon

Call `startPairedLanReads` after the installed daemon has verified its account, paired computer, release and protocol. Pass the daemon shutdown signal, an explicit private IPv4 interface and port, and the certificate, key and enrolled client CA from the installation's protected identity provider. Pass the redacted Settings view and the read-only `WorkspaceRegistry.readScopedHistory` source. Retain the existing Main allow-in-place check in that source.

The authority must return current compatible runtime evidence and look up a separately authorized read grant by the exact enrolled client certificate fingerprint. The grant binds one account, device and computer to the protocol, daemon release, original expiry, and permitted Settings and history scope. Keep known revocations across restart and issue a fresh grant ID for replacement. If any required authority is missing, the daemon must keep the feature disabled. The listener accepts only TLS-authenticated probes and reads bound to the verified lease. On account or installation replacement, incompatible runtime, interface change or server key rotation, abort the service signal and await `close()` before starting a new listener. Publish the confirmed hostname and port through the enrolled local discovery provider only after startup succeeds.

## Compose DesktopConnection

After loading protected paired credentials, verify that the enrollment matches the signed-in account, device, selected computer and installed Desktop release. Require current compatible runtime evidence, including its offline deadline. Bind the connection's existing `CodeReadRoutes` to the verified peer. Create one `startDesktopPairedLanReads` instance with that supervisor, the enrolled server name and port, TLS pin and credentials, and the exact known grant ID and expiry. Supply a local-only resolver. On an OS that confines the enrolled `.local` name to local discovery, the existing `lookupPairedLanHost` can serve that interface. The resolver supplies candidate addresses. Mutual TLS, the pinned hostname and certificate, and the live scoped lease authorize the read.

Pass `DesktopConnection.readCode` as the adapter's `route` callback. Call the adapter for Settings and history with an explicit revision. Keep the connection's sign-in and compatibility restrictions in `current()` through discovery and reads. Return its result to the caller. `CodeReadRoutes` considers relay only for unavailability and requires a matching ready relay pair. The adapter checks the history scope and revision on that reply too. A rejected TLS peer, invalid scope, expired grant or revoked permission ends the read. Abort and await `close()` on sign-out, pairing or credential replacement, compatibility withdrawal or shutdown. Clear the supervisor binding for the retired connection before binding a replacement. Address-only changes may retain the same enrollment. Resolution happens on each exchange.

There is no installed LAN provisioning source yet for independent device grants, protected TLS identity delivery or confirmed local publication. The existing same-host enrollment proves a local installation and cannot issue LAN grants. Keep the installed gate off until those authorities exist and are verified. A device can enforce revocations it knows about during an outage. A revocation it has yet to learn takes effect no later than the bounded expiry, provided that the provisioning authority stops renewal.

## Reproduce

With Node 22, OpenSSL and existing workspace dependencies, run from `apps/daemon`:

```sh
node --import tsx --test src/pairedLanReadServer.test.ts src/scopedReads.test.ts
```

Run from `apps/desktop`:

```sh
node --import tsx --test ../../scripts/offline-desktop/pairedLan.test.ts
```

Use the workspace's compiled dependency artifacts, or its TypeScript source mapping. Run the LAN test separately from the offline pipe test launcher, which blocks every TCP socket.

The integration fixture uses a fresh Desktop adapter, generated disposable TLS credentials, the actual daemon listener, the scoped Settings projection and SQLite-backed history. It changes the resolver output 20 times on IPv4 loopback, with a stale address ahead of the one listener. It records listener readiness, cold reads, p50 and p95, and requires zero hosted fetches and nonfixture dials. It exercises cancellation, in-flight revocation, expiry, credential replacement and isolated-network fallback. Enrollment and discovery are supplied by the fixture. Physical address changes and Wi-Fi isolation, installed credential custody, and native peers still need verification.

The key owner fixture needs macOS with a Secure Enclave and Xcode's Swift compiler. From `apps/desktop`:

```sh
node --import tsx --test ../../scripts/offline-desktop/pairedLanHelper.test.ts
```
