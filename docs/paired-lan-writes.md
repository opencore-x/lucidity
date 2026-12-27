# Sending over paired Wi-Fi

LUCI-642. A contract for Desktop, iPhone and Android. Nothing here is built, no write lease is issued today, and the switches stay off.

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

The client asks for it in the enrollment offer (`write: { worktrees }`). The control plane names `deviceId` itself. The agent makes the grant only while `door.holder()` names that account and device. A request never supplies any of these. The transport reads the grant live on every check, so withdrawing it takes effect before a message is saved.

## Who holds control

The same single controller as the relay, checked by the same generation rule, whether the relay is up or down. Direct comes first and the relay is the backup, so a Wi-Fi send is admitted while the agent has a relay socket too. The relay sends the agent a change of holder before it forwards anything from the new device, so the old one loses both routes together.

While the agent's relay socket is down or silent, the device named last keeps control. When the socket reopens nobody holds control until the relay has named someone again, and if only the client's relay link drops while the agent stays connected the relay names nobody, so Wi-Fi sends wait in both cases. That second one means a client that alone has lost the internet cannot send over Wi-Fi. Control cannot be taken over Wi-Fi. A tenure that left and came back needs a new grant, so a client enrolls again when it takes control. An agent restart during an outage ends Wi-Fi sends until the relay names a holder again, though reads continue.

The limit that comes with this: if the Mac is offline and another device takes control through the relay, or this device is removed from the account, the Mac does not hear of it. The old device can keep sending to the listed Workers over Wi-Fi until the lease expires, up to 24 hours.

## What ends it

Expiry, a changed pairing generation, computer, account, agent release or protocol, a revocation the agent has learned, a Worker outside the list or a conversation revision that moved, sign-out, unpairing, agent drain, restart or update, and the listener closing. A removal ends access at the agent's next status check when the Mac is online. Offline, expiry is the bound.

The client withdraws on sign-out, account or computer change, or a refusal.

## Wire

The same listener, pinned server and client certificate as reads, TLS 1.3, `POST /v1/paired-reads` or a sibling `/v1/paired-writes`. The body is one of

```json
{ "kind": "paired-lan-send", "binding": { "scope": {}, "leaseId": "", "expiresAt": 0 }, "message": {} }
{ "kind": "paired-lan-receipt", "binding": {}, "message": {} }
```

`message` is the door's `DirectMessage` (`id`, `repoId`, `workerId`, `revision`, `body`, `digest`, as in `HostWriteSendSchema`) and the reply is `HostWriteReplySchema`. The binding only narrows the verified session and carries no authority. The request limit for these kinds is 256 KiB, not the 16 KiB used for reads. Each request is its own channel, with an ID the agent makes.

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

## What each side needs

- Agent: a Wi-Fi transport that holds grants and calls `door.access`, `door.send('lan', ...)` and `door.receipt('lan', ...)`, and its switch in the `directWrites` condition.
- Control plane: `write` in the offer and lease, and the device's control identity.
- iPhone and Mac: `PairedLanHTTPS` refuses anything but reads today, so it needs the two new kinds and the larger limit. Desktop's helper is compiled from the same file.
- Android: the same in its native transport.
- Desktop, iPhone and Android: a `lan` `VerifiedCodeWriteProvider` whose grant is ready only while the applied lease lists that Worker.
