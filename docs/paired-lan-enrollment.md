# Paired LAN enrollment

LUCI-642. Enrollment runs over the hosted control plane. The enrolled endpoint only locates the peer. The server leaf pin, mutually authenticated TLS, and the daemon's scoped grant authorize the LAN read.

The API serves `/api/paired-lan-enrollment` behind `LUCIDITY_PAIRED_LAN_ENROLLMENT=1`. It checks the account credential and the registered installation proof for each side. It only serves managed, currently paired computers with a live daemon runtime and the compatible supervisor verdict for that exact build and registered client release. The client selects its existing computer and binds the result to its account, installation and known release. The paired host authenticates independently. The API stages short-lived requests in process memory. Losing a staged request requires a fresh challenge. An issued lease lives in the host and client stores and keeps its original deadline.

The client generates a fresh P-256 key in protected platform storage. It sends its public key, receives a challenge, then signs the challenge binding the request, read scope, pairing generation and release. The daemon verifies the signature and calls OpenSSL to issue a client authentication certificate for the proved public key. The wire carries public certificates, public keys, endpoint metadata, read scope and signatures. OpenSSL opens the installation's private CA file. The mobile custody helpers use Android Keystore and Apple Secure Enclave respectively. Their result identifies the protected TLS identity by alias or persistent reference.

## Host integration

Supply a dedicated CA, private CA file, server identity and absolute OpenSSL 3 executable to `startPairedLanEnrollment`. Keep the identities and the grant journal under installer-verified private control directories. `loadLanHostPairing` returns the authenticated host generation. Track the current compatible runtime, pairing, listener endpoint and approval revision in the managed host owner. Call the returned service's `startReads` with explicit enablement, the intended private interface and port, the protected TLS identity and client CA, and the existing redacted Settings and scoped history sources. It starts `startPairedLanReads` and admits the exact enrolled client fingerprint under the current verified grant. Use the listener leaf as `current().serverCertificate` in base64 DER. For an ephemeral port, update `current().endpoint.port` from the returned listener before use. Publish discovery only after successful startup. Closing enrollment also aborts its listeners. Each listener has its own `close()` for replacement.

The host's `authorize(pair, read)` callback must match an explicit local policy for the exact device record, pairing generation, and requested Settings or history scope. It returns the underlying permission's absolute expiry. History scope includes a repository, an optional worktree and an exact revision. Its existing read path still enforces the Main allow-in-place boundary. The daemon gives the lease the earliest deadline among underlying permission expiry, certificate validity, and five minutes from the verified challenge. Supplying an offline permission callback cannot extend a lease. Rotation requires an online request, fresh compatible evidence, a new key proof, and current host approval.

On explicit revocation call `revoke` with the verified pair. The host checks for backend revocations in byte-bounded batches of live grants and persists confirmations against the exact device and generation as each batch returns. An incomplete status check blocks new issuance for that refresh. Existing grants retain their bounded offline deadlines. A host owner must update the current selection and close the listener at sign-out, pairing replacement, compatibility withdrawal or server identity change. A revocation learned during an outage applies immediately. A revocation the host cannot yet learn takes effect at the existing lease deadline. Keep host and client clocks synchronized before issuing credentials.

## Installed host owner

`apps/daemon/src/pairedLan/owner.ts` is off unless `LUCIDITY_DAEMON_PAIRED_LAN=1`, and runs only on macOS in a managed, paired install. The API must also serve enrollment (`LUCIDITY_PAIRED_LAN_ENROLLMENT=1`).

It keeps a CA and server identity in `paired-lan-control` under the daemon directory, using certificates built by `@peculiar/x509` over Node's WebCrypto, because the LibreSSL on stock macOS cannot certify a public key alone. The identity is replaced when it is damaged, within 30 days of expiry, or when the Mac is paired again. Files with loose permissions or links are refused, not repaired.

It starts listening once the relay reports this build ready and the control plane confirms the pairing, on the first private IPv4 address of an `en` interface. It keeps listening while the Mac is offline, and after a restart waits for the relay again. It rebinds when the address changes and closes on relay refusal, a withdrawn or replaced pairing, sign-out and shutdown. This account's paired devices may read Settings and one requested conversation, with Main only where in-place work is allowed. Asking for Main where it is not allowed gets a lease for Settings alone, and the control plane and the client accept that narrowing and nothing else. Leases still last five minutes.

## Discovery contract

Client work is built against this. The daemon publishes one DNS-SD service on the local network with macOS `/usr/bin/dns-sd -P`, after its listener is up.

| Field | Value |
| --- | --- |
| Service type | `_lucidity-reads._tcp` |
| Domain | `local` |
| Instance name | `lucidity-<16 lowercase hex>` |
| SRV target host | `<instance name>.local` |
| SRV port | the listener port, 49152 to 65535 |
| A record | the listener's private IPv4 address. No AAAA record |
| TXT | no keys. Clients must not depend on any |

The enrolled `endpoint` carries the same three values: `serviceName` is the instance name, `hostname` is the SRV target and `port` is the SRV port. The name is random and says nothing about the account, the computer or a repository. It is kept across restarts and changes when the Mac is paired again or the identity is replaced, and the port changes with it, so a client takes all three from its current enrollment.

Android browses this type and requires an exact instance name and port (`PairedLanReadsModule.kt`). iOS resolves only the A record of `hostname` over multicast (`PairedLanDiscovery.swift`) and never browses the type, so it needs `NSLocalNetworkUsageDescription` when it is switched on. A Mac client can use `lookupPairedLanHost`. TLS verifies `hostname` against the pinned server leaf; discovery only supplies candidate addresses.

## Client integration

`loadLanClientPairing` reads the control plane's compatible pairing for the already selected scope. The Desktop and mobile provisioning bridges write just public enrollment material and opaque key handles to protected OS-backed storage. `pairedLanClientStore` serializes installation and retirement and validates selection again after native operations. It needs a native key provider that generates a non-exportable key, signs the challenge, validates and installs the client certificate chain against that key, and confirms that the selected key still has the issued leaf. The mobile native owners can call `PairedLanAndroidIdentity` and `PairedLanAppleIdentity` for these key operations. They hand the resulting identity handle, pinned server leaf, CA, bound endpoint and lease expiry to the existing enrollment selector only after successful protected installation. Withdrawal and account or permission changes must invalidate the selection before notifying a reader. The known revocation marker and latest selection survive a protected store reload.

A denied status check removes the affected enrollment and retires its key as soon as the status arrives. Any later revocation evidence applies to the original device record and pairing generation. A confirmed removal or pairing withdrawal also records a permanent revocation for that device record and pairing generation. After a generic sign-in failure, a fresh enrollment needs online authorization and proof from a new key.

### iPhone and iPad

The module holds the key in the Secure Enclave and exposes `prepareIdentity`, `signIdentity`, `installIdentity`, `matchesIdentity`, `discardIdentity`, `applyEnrollment` and `withdrawEnrollment`. Before it installs, matches or applies an enrollment it checks that the client certificate carries the held key, that the client and server leaves chain to the anchor, that the server leaf serves the endpoint hostname, that the peer equals the selected scope and that the lease is current and at most five minutes long. `withdrawEnrollment` is synchronous and revisions only move forward. Discarding the key in use withdraws it and removes its certificate.

`pairedLanEnrollmentOwner` renews every 15 seconds inside the last minute of a lease, while the room is open, the computer is connected and the app is active. It asks for Settings plus the conversation last opened in Code, and enrolls again when that changes. A closed room, a backgrounded app, a failed request or a timeout changes nothing, and the lease runs out on its own. Sign-out, a different account, computer, protocol or release, an unpaired or unmanaged computer and a confirmed refusal withdraw it. With `installedLanReadsEnabled` off the owner is never created.

The app declares `NSLocalNetworkUsageDescription`, and iOS asks at the first lookup, which only happens with the switch on. Apple's [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy) lists resolving a `.local` name, including through dns_sd, as needing local network access. It asks for `NSBonjourServices` when an app registers or browses service types, and for the multicast entitlement when an app sends or receives multicast itself or browses arbitrary types. The app only calls `DNSServiceGetAddrInfo` for one hostname, so my reading is that neither is needed. That still has to be confirmed on a device.

A computer that drops off the relay reports no runtime. The phone keeps the route bound to it until the lease ends, so history and Settings still read over LAN. No computer, another computer, protocol, account or device unbinds it at once, and presence alone never binds.

The phone asks the computer only for what the applied lease covers: Settings, and history for the leased repository, Worker and revision. A history read that names no revision counts as covered until the phone sees that conversation at another one. Anything else, including a read with no lease or an expired one, goes over the relay when its presence names the same computer and protocol, and is refused otherwise. That relay reply is checked against the computer, repository, Worker and revision asked for, and only a change of computer, account or foreground state retires it. A covered read also goes to the relay when nothing could be sent: the native module refuses or fails the selection, or the lookup fails. After a failed lookup an open relay serves reads for 30 seconds before the phone looks again. A Local Network permission refusal uses the relay until the app returns to the foreground or the network changes. An invalid enrollment or certificate, any TLS failure, any failure once the peer was dialed, a 401 or 403 and a lease withdrawn while the read is in flight are final.

A covered read that a lease renewal interrupts is asked once more, starting from the coverage check, and the old reply is dropped. The Mac replaces the old grant before the phone has the new one, so a 403 that arrives while a renewal is in progress waits up to ten seconds for it too, and that second attempt is only ever sent to the Mac. A second change, a withdrawn lease or a change of account, device, computer, protocol or foreground state ends the read.

The phone cannot see the Mac clear Main until the relay or a new lease tells it. When the leased Main has moved on, the Mac answers 409 with no revision and no content. The phone treats the computer as unavailable for that read, so an open relay serves it and otherwise it is refused. Every other refusal stays 403. A phone from before this change treats 409 as a failed read, which ends it just as the 403 did.

A history reply carries the newest page and the cursor for older turns, on LAN and for the Desktop's same-Mac reads. Older pages are asked with `before` and always go to the relay. Without it the phone's earlier-messages button fails and offers a retry, and the Desktop shows the button disabled, so neither presents the newest page as the whole conversation. A phone or Desktop from before this change refuses a history reply that carries the cursor, while a newer one reads replies with or without it. Update the apps no later than the computer.

After an offline app relaunch, the phone can restore the existing lease once it knows the cached paired computer for the signed-in account and installation. The enrollment record and its clock checkpoint are stored together in protected phone storage. The original lease deadline still applies. A same-boot monotonic clock counts time while the app was closed or asleep, and a reboot or missing boot identity requires an online check. When the control plane returns, the phone checks the pairing and revocation before renewing. Sign-out, a pairing change and a Mac refusal clear the saved enrollment. Restoration runs asynchronously while the first screen loads.

### Desktop on macOS

The key owner is a small helper, `apps/desktop/native/paired-lan/main.swift`, compiled together with the iOS module's enrollment checks, selector, pinned TLS and discovery sources, so both platforms apply the same rules. `pairedLanHelper` in Desktop's main process runs it as a child and speaks JSON lines on its stdin and stdout. It offers no socket or other way in.

Each enrollment gets a P-256 key generated in the Secure Enclave and held only in the helper's memory. It cannot be exported, is never written to disk or a keychain, and is gone when the helper exits. A relaunched Desktop enrolls again. Nothing here needs an entitlement, a keychain access group or a provisioning profile, so the Developer ID build can use it. A Mac without a Secure Enclave (an Intel Mac without T2) and macOS before 12.3 have no Wi-Fi route and use the relay. There is no software key fallback.

Keeping a key across restarts, which a longer offline lease might ask for, would need a different design: a permanent Secure Enclave key needs a keychain access group entitlement with an embedded Developer ID provisioning profile.

Build the helper with `node scripts/build-paired-lan-helper.mjs` from `apps/desktop`. `scripts/offline-desktop/pairedLanHelper.test.ts` runs it against the real issuer and listener on loopback. It is not packaged into the app yet.

### Android

Android uses the same phone enrollment owner and read routes. The bridge generates and signs with the P-256 key in Android Keystore. It validates both certificate paths against the supplied anchor, matches the client leaf to the held key and the server leaf to the enrolled hostname, and checks the selected scope and lease before installing, matching or applying an enrollment. Withdrawal takes effect synchronously. Discarding a selected key retires the selection before deleting the key. API 34 is the minimum for this discovery path. Older Android versions use the existing relay path.

Discovery matches the enrolled service name and port, then uses the discovered network's socket factory. Network changes and leaving the foreground invalidate outstanding native selections. An unavailable discovery or pre-connect failure can use the relay for the same computer and protocol. A local-network permission refusal on the phone uses the same-computer relay until the app returns to the foreground or the network changes. TLS authentication failure and a host's 401 or 403 end the read. Android 17 enforces the local-network runtime permission for apps targeting API 37 or higher. Apps targeting API 36 or lower retain implicit access through the Internet permission by default. A future build targeting API 37 needs a way to obtain local-network access. [Android local network permission](https://developer.android.com/privacy-and-security/local-network-permission)

### Before enabling phone reads in a build

Keep `installedLanReadsEnabled` off until the control-plane endpoint and managed Mac listener can be tested together with approved devices and compatible client and host releases. Verify Secure Enclave and Android Keystore custody on real hardware, enrollment and withdrawal through the hosted pairing flow, and discovery on a regular and an isolated Wi-Fi network. Exercise a Mac address change, Wi-Fi to mobile data and back, background and foreground transitions, a declined Local Network prompt on iPhone and iPad, a wrong computer, revocation, lease expiry during a read, and sign-out or account change. Confirm the relay stays responsive when discovery fails and stale replies never reach the newly selected conversation. The JVM, Apple loopback and mobile route fixtures use synthetic identities. Physical network transitions and device permission prompts need the hardware checks above.

### Still to do

Windows has no key owner. Verify native custody, endpoint discovery and physical-device cancellation before activating any route.

No write lease is issued by this control plane. A write requires a separate verified authority bound to the current controller generation through `CodeWriteAuthority`. Without that authority the daemon denies the write.

## Fixture

The enrollment fixture uses the HTTP router, daemon issuer, private lease journal, and the opt-in listener on loopback. It uses synthetic client keys with the protected client state machine and Desktop read route. It covers invalid proof, fresh issuance, wrong server pin, mismatched lease, read scope, cancellation, a policy change during a held read, offline reads, expiry, certificate rotation, runtime replacement, restart, persisted revocation and a stale callback during pairing replacement. The API database suite exercises the mounted registration, pairing and compatibility path with disposable Postgres.

## Longer offline leases

Not changed, and still five minutes. To last longer offline, all of these would have to move together.

- The length is set three times: `PAIRED_LAN_LEASE_MS` (control plane, host issuer and permission policy, client store and enrollment), `OFFLINE_READ_LEASE_MS` (listener and the host's lease restore) and a constant in `PairedLanAppleEnrollment.swift`.
- The client certificate lives 24 hours. A lease past that needs a longer certificate, and an expired one ends the TLS session whatever the lease says. The server leaf lives 397 days and is replaced 30 days early, which also bounds it.
- Revocation is only learned online. Neither side can check it during an outage, so the lease length is the revocation delay.
- Restarts. The client does not restore an enrollment offline, because selection needs the pairing from the control plane first, and Desktop's key does not outlive its process. A long lease that survives a relaunch needs both the pairing cached and a persistent key.
- Clocks. Both sides reject a lease whose `issuedAt` is ahead of their own clock, so a device running behind the control plane by more than the request's travel time cannot enroll. A longer lease also lets a clock set backwards stretch it, so it would want a monotonic deadline beside the wall clock while the process lives.

The risk with a lost or stolen device: it keeps reading the leased conversation and Settings, on the same network as the Mac, for up to the lease length after it was removed, if the Mac is offline or has not polled. The Mac learns of a removal at its next status check when online. The thief needs the device unlocked and the app signed in. With write leases the same window would also allow sending to the listed Workers, so writes should keep a short lease even if reads get a longer one.
