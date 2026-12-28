# Paired LAN enrollment

LUCI-642. Enrollment runs over the hosted control plane. The enrolled endpoint only locates the peer. The server leaf pin, mutually authenticated TLS, and the daemon's scoped grant authorize the LAN read.

The API serves `/api/paired-lan-enrollment` behind `LUCIDITY_PAIRED_LAN_ENROLLMENT=1`. It checks the account credential and the registered installation proof for each side. It only serves managed, currently paired computers with a live daemon runtime and the compatible supervisor verdict for that exact build and registered client release. The client selects its existing computer and binds the result to its account, installation and known release. The paired host authenticates independently. The API stages short-lived requests in process memory. Losing a staged request requires a fresh challenge. An issued lease lives in the host and client stores and keeps its original deadline.

The client generates a fresh P-256 key in protected platform storage. It sends its public key, receives a challenge, then signs the challenge binding the request, read scope, pairing generation and release. The daemon verifies the signature and calls OpenSSL to issue a client authentication certificate for the proved public key. The wire carries public certificates, public keys, endpoint metadata, read scope and signatures. OpenSSL opens the installation's private CA file. The mobile custody helpers use Android Keystore and Apple Secure Enclave respectively. Their result identifies the protected TLS identity by alias or persistent reference.

## Host integration

Supply a dedicated CA, private CA file, server identity and absolute OpenSSL 3 executable to `startPairedLanEnrollment`. Keep the identities and the grant journal under installer-verified private control directories. `loadLanHostPairing` returns the authenticated host generation. Track the current compatible runtime, pairing, listener endpoint and approval revision in the managed host owner. Call the returned service's `startReads` with explicit enablement, the intended private interface and port, the protected TLS identity and client CA, and the existing redacted Settings and scoped history sources. It starts `startPairedLanReads` and admits the exact enrolled client fingerprint under the current verified grant. Use the listener leaf as `current().serverCertificate` in base64 DER. For an ephemeral port, update `current().endpoint.port` from the returned listener before use. Publish discovery only after successful startup. Closing enrollment also aborts its listeners. Each listener has its own `close()` for replacement.

The host's `authorize(pair, read)` callback must match an explicit local policy for the exact device record, pairing generation, and requested Settings or history scope. It returns the underlying permission's absolute expiry. History scope includes a repository, an optional worktree and an exact revision. Its existing read path still enforces the Main allow-in-place boundary. The daemon gives the lease the earliest deadline among underlying permission expiry, certificate validity, and 24 hours from the verified challenge. Supplying an offline permission callback cannot extend a lease. Rotation requires an online request, fresh compatible evidence, a new key proof, and current host approval.

On explicit revocation call `revoke` with the verified pair. The host checks for backend revocations in byte-bounded batches of live grants and persists confirmations against the exact device and generation as each batch returns. An incomplete status check blocks new issuance for that refresh. Existing grants retain their bounded offline deadlines. A host owner must update the current selection and close the listener at sign-out, pairing replacement, compatibility withdrawal or server identity change. A revocation learned during an outage applies immediately. A revocation the host cannot yet learn takes effect at the existing lease deadline.

## Installed host owner

`apps/daemon/src/pairedLan/owner.ts` is off unless `LUCIDITY_DAEMON_PAIRED_LAN=1`, and runs only on macOS in a managed, paired install. The API must also serve enrollment (`LUCIDITY_PAIRED_LAN_ENROLLMENT=1`).

It keeps a CA and server identity in `paired-lan-control` under the daemon directory, using certificates built by `@peculiar/x509` over Node's WebCrypto, because the LibreSSL on stock macOS cannot certify a public key alone. The identity is replaced when it is damaged, within 30 days of expiry, or when the Mac is paired again. Files with loose permissions or links are refused, not repaired.

It starts listening once the relay reports this build ready and the control plane confirms the pairing, on the first private IPv4 address of an `en` interface. It keeps listening while the Mac is offline, and after a restart waits for the relay again. It rebinds when the address changes and closes on relay refusal, a withdrawn or replaced pairing, sign-out and shutdown. This account's paired devices may read Settings and one requested conversation, or [every current one](#a-lease-for-every-conversation) behind a further switch, with Main only where in-place work is allowed. Asking for Main where it is not allowed gets a lease for Settings alone, and the control plane and the client accept that narrowing and nothing else.

## How long a lease lasts

A lease lasts 24 hours, so direct reads carry on through a day without the server. `PAIRED_LAN_LEASE_MS` in `@lucidity/shared` is the one length for the control plane, the host issuer and policy, the listener and the client store. The Apple and Android modules keep equal constants of their own. The client certificate is issued for one hour longer, so TLS does not end a session first.

A client replaces a lease that is more than an hour old whenever the server answers, so an outage starts with at least 23 hours left while the app has been running. The Mac still checks every live grant for revocation every 15 seconds while it is online.

The price is revocation delay. A device that was removed, lost or stolen can keep reading what its lease covers for up to 24 hours while the Mac is offline.

The control plane stamps the challenge with its own clock. A device or Mac up to 60 seconds behind it still accepts the challenge and the lease. A device or Mac more than 90 seconds ahead of it fails to enroll, because the request's deadline has already passed there. Each reader also counts what remains of a lease on a monotonic clock from its first look, so setting the date back does not extend it while that process lives.

Desktop's key lives only as long as its helper, so a Desktop restart during an outage ends direct reads until the server is reachable again. Keeping the key would need the entitlement and provisioning profile described below, and that is not planned.

Release the API first. An API from before this change refuses a lease longer than five minutes, and so does an older app, which then stays on the relay with a newer Mac. A newer app accepts an older Mac's five-minute leases. The phone needs a new native build.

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

The module holds the key in the Secure Enclave and exposes `prepareIdentity`, `signIdentity`, `installIdentity`, `matchesIdentity`, `discardIdentity`, `applyEnrollment` and `withdrawEnrollment`. Before it installs, matches or applies an enrollment it checks that the client certificate carries the held key, that the client and server leaves chain to the anchor, that the server leaf serves the endpoint hostname, that the peer equals the selected scope and that the lease is current and at most 24 hours long. `withdrawEnrollment` is synchronous and revisions only move forward. Discarding the key in use withdraws it and removes its certificate.

`pairedLanEnrollmentOwner` checks every 15 seconds, and renews a lease more than an hour old, while the room is open, the computer is connected and the app is active. It asks for every conversation and includes Settings and the chat on screen for a computer that can grant only one chat. Opening another chat reuses an all-conversation lease. A closed room, a backgrounded app, a failed request or a timeout changes nothing, and the lease runs out on its own. Sign-out, a different account, computer, protocol or release, an unpaired or unmanaged computer and a confirmed refusal withdraw it. Both installed phone switches are off by default.

The app declares `NSLocalNetworkUsageDescription`, and iOS asks at the first lookup, which only happens with the switch on. Apple's [TN3179](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy) lists resolving a `.local` name, including through dns_sd, as needing local network access. It asks for `NSBonjourServices` when an app registers or browses service types, and for the multicast entitlement when an app sends or receives multicast itself or browses arbitrary types. The app only calls `DNSServiceGetAddrInfo` for one hostname, so my reading is that neither is needed. That still has to be confirmed on a device.

A computer that drops off the relay reports no runtime. The phone keeps the route bound to it until the lease ends, so history and Settings still read over LAN. No computer, another computer, protocol, account or device unbinds it at once, and presence alone never binds.

The phone asks the computer only for what the applied lease covers: Settings, and history for the leased repository, Worker and revision. A history read that names no revision counts as covered until the phone sees that conversation at another one. Anything else, including a read with no lease or an expired one, goes over the relay when its presence names the same computer and protocol, and is refused otherwise. That relay reply is checked against the computer, repository, Worker and revision asked for, and only a change of computer, account or foreground state retires it. A covered read also goes to the relay when nothing could be sent: the native module refuses or fails the selection, or the lookup fails. After a failed lookup an open relay serves reads for 30 seconds before the phone looks again. A Local Network permission refusal uses the relay until the app returns to the foreground or the network changes. An invalid enrollment or certificate, any TLS failure, any failure once the peer was dialed, a 401 or 403 and a lease withdrawn while the read is in flight are final.

A covered read that a lease renewal interrupts is asked once more, starting from the coverage check, and the old reply is dropped. The Mac replaces the old grant before the phone has the new one, so a 403 that arrives while a renewal is in progress waits up to ten seconds for it too, and that second attempt is only ever sent to the Mac. A second change, a withdrawn lease or a change of account, device, computer, protocol or foreground state ends the read.

The phone cannot see the Mac clear Main until the relay or a new lease tells it. When the leased Main has moved on, the Mac answers 409 with no revision and no content. The phone treats the computer as unavailable for that read, so an open relay serves it and otherwise it is refused. Every other refusal stays 403. A phone from before this change treats 409 as a failed read, which ends it just as the 403 did.

A history reply carries the newest page and the cursor for older turns, on LAN and for the Desktop's same-Mac reads. Older pages are asked with `before` and always go to the relay. Without it the phone's earlier-messages button fails and offers a retry, and the Desktop shows the button disabled, so neither presents the newest page as the whole conversation. A phone or Desktop from before this change refuses a history reply that carries the cursor, while a newer one reads replies with or without it. Update the apps no later than the computer.

After an offline app relaunch, the phone can restore the existing lease once it knows the cached paired computer for the signed-in account and installation. The enrollment record and its clock checkpoint are stored together in protected phone storage. The original lease deadline still applies. A same-boot monotonic clock counts time while the app was closed or asleep, and a reboot or missing boot identity requires an online check. When the control plane returns, the phone checks the pairing and revocation before renewing. Sign-out, a pairing change and a Mac refusal clear the saved enrollment. Restoration runs asynchronously while the first screen loads.

### Desktop on macOS

The key owner is a small helper, `apps/desktop/native/paired-lan/main.swift`, compiled together with the iOS module's enrollment checks, selector, pinned TLS and discovery sources, so both platforms apply the same rules. `pairedLanHelper` in Desktop's main process runs it as a child and speaks JSON lines on its stdin and stdout. It offers no socket or other way in.

Each enrollment gets a P-256 key generated in the Secure Enclave and held only in the helper's memory. It cannot be exported, is never written to disk or a keychain, and is gone when the helper exits. A relaunched Desktop enrolls again. Nothing here needs an entitlement, a keychain access group or a provisioning profile, so the Developer ID build can use it. A Mac without a Secure Enclave (an Intel Mac without T2) and macOS before 12.3 have no Wi-Fi route and use the relay. There is no software key fallback. While the screen is locked the key will not sign, so reads use the relay until it is unlocked. The transport reports a handshake that stopped that way as unreachable, not as a refusal.

Keeping a key across restarts would need a different design: a permanent Secure Enclave key needs a keychain access group entitlement with an embedded Developer ID provisioning profile.

Build the helper with `node scripts/build-paired-lan-helper.mjs` from `apps/desktop`. `scripts/offline-desktop/pairedLanHelper.test.ts` runs it against the real issuer and listener on loopback. Both Mac packagers build it for the target architecture into `Contents/Resources`.

### Android

Android uses the same phone enrollment owner and read routes. The bridge generates and signs with the P-256 key in Android Keystore. It validates both certificate paths against the supplied anchor, matches the client leaf to the held key and the server leaf to the enrolled hostname, and checks the selected scope and lease before installing, matching or applying an enrollment. Withdrawal takes effect synchronously. Discarding a selected key retires the selection before deleting the key. API 34 is the minimum for this discovery path. Older Android versions use the existing relay path.

Discovery matches the enrolled service name and port, then uses the discovered network's socket factory. Network changes and leaving the foreground invalidate outstanding native selections. An unavailable discovery or pre-connect failure can use the relay for the same computer and protocol. A local-network permission refusal on the phone uses the same-computer relay until the app returns to the foreground or the network changes. TLS authentication failure and a host's 401 or 403 end the read. Android 17 enforces the local-network runtime permission for apps targeting API 37 or higher. Apps targeting API 36 or lower retain implicit access through the Internet permission by default. A future build targeting API 37 needs a way to obtain local-network access. [Android local network permission](https://developer.android.com/privacy-and-security/local-network-permission)

### Before enabling phone reads in a build

Keep `installedLanReadsEnabled` off until the control-plane endpoint and managed Mac listener can be tested together with approved devices and compatible client and host releases. Verify Secure Enclave and Android Keystore custody on real hardware, enrollment and withdrawal through the hosted pairing flow, and discovery on a regular and an isolated Wi-Fi network. Exercise a Mac address change, Wi-Fi to mobile data and back, background and foreground transitions, a declined Local Network prompt on iPhone and iPad, a wrong computer, revocation, lease expiry during a read, and sign-out or account change. Confirm the relay stays responsive when discovery fails and stale replies never reach the newly selected conversation. The JVM, Apple loopback and mobile route fixtures use synthetic identities. Physical network transitions and device permission prompts need the hardware checks above.

### Still to do

Desktop enrolls and reads behind a switch ([paired-lan-desktop.md](paired-lan-desktop.md)), and none of that has run between two computers. Windows has no key owner. Verify native custody, endpoint discovery and physical-device cancellation before activating any route.

A read lease never permits a write. Sending is a separate grant with its own switches, bound to the current controller generation, described in [paired-lan-writes.md](paired-lan-writes.md). No client asks for it yet.

## Fixture

The enrollment fixture uses the HTTP router, daemon issuer, private lease journal, and the opt-in listener on loopback. It uses synthetic client keys with the protected client state machine and Desktop read route. It covers invalid proof, fresh issuance, wrong server pin, mismatched lease, read scope, cancellation, a policy change during a held read, offline reads, expiry, certificate rotation, runtime replacement, restart, persisted revocation and a stale callback during pairing replacement. The API database suite exercises the mounted registration, pairing and compatibility path with disposable Postgres.

## Offline lease length

A paired Wi-Fi lease lasts 24 hours, for reading and for sending. That is the chosen length. It touches these together.

- The length is shared by the control plane, host issuer and permission policy, listener, client store and enrollment checks, and the native modules.
- The client certificate has to outlive the lease, or TLS ends the session first. The server leaf lives 397 days and is replaced 30 days early.
- Revocation is only learned online. Neither side can check it during an outage, so the lease length is the revocation delay.
- Restarts. The client does not restore an enrollment offline, because selection needs the pairing from the control plane first, and Desktop's key does not outlive its process. A Desktop restart during an outage therefore ends Wi-Fi until the internet returns.
- Clocks. A lease stamped ahead of a device's own clock needs a small tolerance, and a clock set backwards must not stretch a lease while the process lives.

The risk, plainly: a device that was removed, lost or stolen can stay connected for up to 24 hours while the Mac is offline. In that time, on the same network as the Mac, it can read the leased conversation and Settings, and it can also send to the listed Workers if it held control. The Mac learns of a removal at its next status check once it is online. Using it takes an unlocked device with the app signed in.

## A lease for every conversation

Without this, Wi-Fi opens only the conversation a device last enrolled for, because a lease names one and a new lease needs the control plane. With `LUCIDITY_DAEMON_PAIRED_LAN_ALL_CONVERSATIONS=1` on the computer, on top of `LUCIDITY_DAEMON_PAIRED_LAN=1`, the lease says `conversations: true` in place of one repository and revision. It is off by default.

The device lists the computer's conversations with `discoverWorkspaces` and reads any of them. The agent checks at each read that the conversation is current, not archived or removed, and that Main is still allowed, so a conversation that started after enrollment is included and Main turned off afterwards is not. A reply holds the latest 10 turns plus any imported older messages. There is no paging further back, no archived conversation and no attachment file. A lease like this never permits a send, which keeps its own list of Workers.

A conversation that is no longer current answers 409, which a client treats as unavailable. A 403 would read as a refusal of the whole lease. It ends like any other lease, after 24 hours at most, or on device removal, unpairing or a changed pairing. Restarting the agent with the switch off ends the ones already issued, which are then refused outright until the device enrolls again.

### Versions

The offer keeps the single conversation in `read` and adds `conversations: true`. The control plane passes that on only to an agent whose last poll said `conversations=1`, so an older agent, or one with the switch off, gets today's offer. An API from before this answers 400, and the client asks again without the field. A client that does not ask is never given the wider lease.

The agent's grant journal still records the single-conversation read, with the wider leases listed by id in `paired-lan-conversations.json` beside it, so an agent from before this can open the journal after a rollback. A client's saved enrollment has no such arrangement. An app rolled back while holding one of these leases cannot read its saved record and stays on the relay until it is upgraded again.

### For a client

Set `conversations: true` on the `LanClientSelection` and keep passing the current conversation as `read`, which is what an older computer grants. The installed lease's `read` is a `LanReadGrant`. While it says `conversations`, do not enroll again when the conversation on screen changes, and treat every history read and `discoverWorkspaces` as covered. `grantsLanRead(asked, granted, conversations)` is the acceptance rule. Both phone transports carry discovery. The phone's chat list still needs repository and Worktree lifecycle details from the relay.

### What it costs

A lost device is worth more. The case that matters is a device that was stolen and then removed, still unlocked with the app signed in, on the same network as a computer that cannot reach the server. The computer cannot hear of the removal, so this lasts until the lease ends, up to 24 hours. Without the switch that device reads Settings and one conversation. With it, it reads the latest turns of Main (where in-place work is allowed) and every Worktree in every configured repository, with repository names and Worktree titles. Turns include prompts, replies and tool calls with their output, so file contents, command output and any secret that was printed. That includes conversations started after the theft. A computer that is online still drops a removed device at its next status check.
