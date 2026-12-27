# Sending over paired Wi-Fi

LUCI-642. A contract for Desktop, iPhone and Android. Nothing here is built, no write lease is issued today, and the switches stay off.

It adds a transport, not a second set of write rules. Clients already freeze a message and reconcile it with `freezeCodeSend`, `deliverFrozenCode` and `codeReceiptDecision`, where `lan` is a route kind between `same-host` and `relay`. The agent already decides every direct write through `CodeWriteAuthority` and `VerifiedCodeAdmission`, or the transport-independent door that replaces them. Sending over Wi-Fi means supplying a `lan` channel and grant to that door, and a `lan` `VerifiedCodeWriteProvider` to the client.

## What can be sent

The same as a same-Mac send: a plain text follow-up, queued and streamed, from a person, to a Worker (`isVerifiedWorktreeText`). No Main, attachments, slash commands, stop, approvals or new worktrees.

## What a write lease proves

A write lease is part of the enrollment lease, so one client certificate names it and the agent finds it by the TLS peer. A read lease never implies it. It binds:

- account, client installation, computer and protocol
- the pairing generation, agent release and client release
- `scope: 'code:write'` and an explicit list of up to 64 `{ repoId, workerId }`
- `controllerDeviceId`, the identity the relay names when this device holds Code control
- an expiry no later than the read lease's, so five minutes at most

The client asks for it in the enrollment offer (`write: { worktrees }`). The control plane puts it in the lease only if this device holds control at that moment, and names `controllerDeviceId` itself. The agent accepts it only if its own relay view names the same device, and records that tenure's generation, as `HostWriteGrants.acceptRelay` does. A request never supplies any of these. One write lease is live on a computer at a time, and it lives in memory only, so an agent restart or update ends it.

## Who holds control

The same single controller as the relay. While the agent has a relay socket the relay is the only writer: the Wi-Fi endpoint answers `unavailable` and admits nothing. While the relay is away the agent keeps the device it named last.

Control cannot be taken over Wi-Fi. Taking it needs the relay, and a new tenure has a new generation, which every earlier write lease fails against. Getting control back needs a new lease. An ended lease is never revived.

One limit to accept: if the Mac is offline and another device takes control through the relay, the Mac does not hear of it, and the old holder can keep sending over Wi-Fi until its lease expires, at most five minutes.

## What ends it

Any of these, checked again synchronously at the moment of queueing: expiry; a controller generation that no longer matches; a changed pairing generation, computer, account, agent release or protocol; a revocation the agent has learned; a Worker outside the list or a conversation revision that moved; sign-out, unpairing, agent drain, restart or update; the listener closing. A removal made while the Mac is offline cannot reach it, so expiry is the bound.

The client withdraws on sign-out, account or computer change, a refusal, or losing control.

## Wire

The same listener, pinned server and client certificate as reads, TLS 1.3, `POST /v1/paired-reads` or a sibling `/v1/paired-writes`. The body is one of

```json
{ "kind": "paired-lan-send", "binding": { "scope": {}, "leaseId": "", "expiresAt": 0 }, "message": {} }
{ "kind": "paired-lan-receipt", "binding": {}, "message": {} }
```

`message` is `HostWriteSendSchema` (`id`, `repoId`, `workerId`, `revision`, `body`, `digest`) and the reply is `HostWriteReplySchema`. The binding only narrows the verified session and carries no authority. The request limit for these kinds is 256 KiB, not the 16 KiB used for reads. Each request is its own channel, with an ID the agent makes.

## Receipts and double sends

The message ID is a UUIDv7 the client makes once. The client saves the frozen body, digest, scope and conversation revision before the first dispatch, and resends exactly those bytes on every route. The agent queues by ID, so a repeat cannot run twice.

After any outcome it cannot be sure of (timeout, dropped connection, app relaunch, route change) the client asks for a receipt before sending anything:

| Receipt | Client does |
| --- | --- |
| `accepted` with the same digest | Done |
| `missing` at the saved revision | May resend the same bytes |
| `missing` at another revision, or a digest conflict | Keeps the message for review |
| `unavailable` | Tries the next route, or waits |
| `denied` or `review` | Stops and shows it. No other route |

## Route rules for clients

Try the relay when nothing could have been sent: discovery or connection failed, or the Mac answered `unavailable`. A TLS failure, a 401 or 403 and a `denied` are final. A lookup must fail within 1.5 seconds and a connection within 800 ms so the chat never waits on Wi-Fi. Show a message as sent only on an `accepted` receipt.

## What each side needs

- Agent: the `lan` channel and grant in the write door, the two request kinds, and the lease fields.
- Control plane: `write` in the offer and lease, with the control check.
- iPhone and Mac: `PairedLanHTTPS` refuses anything but reads today, so it needs the two new kinds and the larger limit. Desktop's helper is compiled from the same file.
- Android: the same in its native transport.
- Desktop, iPhone and Android: a `lan` `VerifiedCodeWriteProvider` whose grant is ready only while the applied lease lists that Worker.

## Open decisions

Whether Wi-Fi should also accept sends while the Mac is online but the client is not. The agent sees the controller live then, so the generation check still holds, but it changes the rule that the relay is the only writer while it is up, for same-Mac sends too.

Whether a write lease should be shorter than the read lease, given the control limit above.
