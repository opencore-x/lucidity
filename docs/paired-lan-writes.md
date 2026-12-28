# Sending over paired Wi-Fi

LUCI-642. A contract for Desktop, iPhone and Android. The control plane and agent sides are built, no client asks to send yet, and every switch is off.

It adds a transport, not a second set of write rules. The agent admits every message that skips the relay in one door, `createDirectWriteDoor`, described in `docs/direct-sends.md` (LUCI-643). Clients already freeze a message and reconcile it with `freezeCodeSend`, `deliverFrozenCode` and `codeReceiptDecision`, where `lan` is a route kind between `same-host` and `relay`. Sending over Wi-Fi means a transport that authenticates the client, holds its grant and calls the door, and a `lan` `VerifiedCodeWriteProvider` on the client. Where this page and the door disagree, the door wins.

## What can be sent

Whatever the shared door allows for same-Mac sends. Today that is queued text for a Worker. Anything the door does not take, such as stop, steering or attachments until it does, goes over the relay.

## What the grant proves

A write permission is part of the enrollment lease, so one client certificate names it and the agent finds it by the TLS peer. A read lease never implies it. From it the transport builds the door's `DirectGrant`:

- account, computer, protocol and agent release
- `deviceId`, the identity the relay uses for this device when it holds Code control (its installation group)
- `pairingGeneration`, which changes whenever the pairing does
- `controllerGeneration`, the control tenure at the moment the grant was made
- an explicit list of up to 64 `{ repoId, workerId }`
- an expiry no later than the lease's, so 24 hours at most

The client asks for it in the enrollment offer (`write: { worktrees }`, beside a read it also asks for). The control plane names `deviceId` itself, as `controllerDeviceId` on the challenge, and the client signs the challenge with it and the list. The agent makes the grant only while `door.holder()` names that account and device, and then the lease it issues carries `write`. A lease without `write` cannot send, so a client that takes control later enrolls again. A request never supplies any of these. The transport reads the grant live on every check, so withdrawing it takes effect before a message is saved.

The agent keeps write grants in memory only. After a restart the saved lease still reads, a send answers `unavailable`, and the client gets sending back by enrolling again.

## Who holds control

The same single controller as the relay, checked by the same generation rule, whether the relay is up or down. Direct comes first and the relay is the backup, so a Wi-Fi send is admitted while the agent has a relay socket too. The relay sends the agent a change of holder before it forwards anything from the new device, so the old one loses both routes together.

While the agent's relay socket is down or silent, the device named last keeps control. When the socket reopens nobody holds control until the relay has named someone again, and if only the client's relay link drops while the agent stays connected the relay names nobody, so Wi-Fi sends wait in both cases. That second one means a client that alone has lost the internet cannot send over Wi-Fi. Control cannot be taken over Wi-Fi. A tenure that left and came back needs a new grant, so a client enrolls again when it takes control. An agent restart during an outage ends Wi-Fi sends until the relay names a holder again, though reads continue.

The limit that comes with this: if the Mac is offline and another device takes control through the relay, or this device is removed from the account, the Mac does not hear of it. The old device can keep sending to the listed Workers over Wi-Fi until the lease expires, up to 24 hours.

## What ends it

Expiry, a changed pairing generation, computer, account, agent release or protocol, a revocation the agent has learned, a Worker outside the list or a conversation revision that moved, sign-out, unpairing, agent drain, restart or update, and the listener closing. A removal ends access at the agent's next status check when the Mac is online. Offline, expiry is the bound.

The client withdraws on sign-out, account or computer change, or a refusal.

## Wire

The same listener, pinned server and client certificate as reads, TLS 1.3, `POST /v1/paired-writes`. The body is one of

```json
{ "kind": "paired-lan-send", "binding": { "scope": {}, "leaseId": "", "expiresAt": 0 }, "message": {} }
{ "kind": "paired-lan-receipt", "binding": {}, "message": {} }
```

`message` is the door's `DirectMessage` (`id`, `repoId`, `workerId`, `revision`, `body`, `digest`, as in `HostWriteSendSchema`) and the reply is `HostWriteReplySchema`. The binding only narrows the verified session and carries no authority. The request limit for this path is 256 KiB, not the 16 KiB used for reads. Each request is its own channel, with an ID the agent makes.

A 200 carries the reply, including `unavailable` when this lease has no grant here. A 401 or 403 is final. A 404 means the agent does not take writes (an older one, or the switch is off), and the client treats it as `unavailable`. A client that replaces its lease can get a 403 for a send still on the old one, which it treats as `unavailable` too and settles by receipt.

## Switches and mixed versions

The API needs `LUCIDITY_PAIRED_LAN_WRITES=1` on top of enrollment. The agent needs `LUCIDITY_DAEMON_PAIRED_LAN_WRITES=1` on top of `LUCIDITY_DAEMON_PAIRED_LAN=1` and `LUCIDITY_RELAY_CODE_CONTROLLER=1`. Reading works without either.

- An agent that takes writes polls `/pending?write=1`. The API puts `write` in a challenge only when the computer has asked that way in the last minute, so an older agent is never sent a field it cannot parse. Otherwise the client gets a read lease.
- An API that predates writes answers a write offer with 400. The client asks again without `write`.
- An older client never asks, and its offers, signatures and leases are unchanged.
- The agent's saved journal is unchanged, so rolling it back keeps paired reads.

## Receipts and double sends

The message ID is a UUIDv7 the client makes once. The client saves the frozen body, digest, scope and conversation revision before the first dispatch, and resends exactly those bytes on every route. The agent queues by ID, so a message that arrives twice runs once.

After any outcome it cannot be sure of (timeout, dropped connection, app relaunch, `unavailable`, a change of route) the client asks for a receipt before sending anything:

| Receipt | Client does |
| --- | --- |
| `accepted` with the same digest | Done |
| `missing` at the saved revision | May resend the same bytes |
| `missing` at another revision, or a digest conflict | Keeps the message for review |
| `unavailable` | Tries the next route, or waits |
| `denied` or `review` | Stops and shows it. No other route |

## Route rules for clients

Wi-Fi first while a grant is ready, the relay when nothing could have been sent: discovery or connection failed, or the Mac answered `unavailable`. A TLS failure, a 401 or 403 and a `denied` are final. A lookup must fail within 1.5 seconds and a connection within 800 ms so the chat never waits on Wi-Fi. Show a message as sent only on an `accepted` receipt.

## What the clients still need

- iPhone and Mac: the shared Swift transport posts the two kinds to the write path, and Desktop's helper is compiled from the same file. For them `LAN_DENIED` only ever means the peer refused. A lease or selection lost on the device is `LAN_FAILED`, which is uncertain and settled by receipt. `LAN_UNREACHABLE` and `LAN_PERMISSION_DENIED` sent nothing.
- Android: the same in its native transport.
- Desktop, iPhone and Android: a `lan` `VerifiedCodeWriteProvider` whose grant is ready only while the applied lease lists that Worker.
