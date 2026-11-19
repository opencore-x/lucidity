# Seamless device switching

Checkpoint: 19 November 2026. The owner approved implementation in this conversation after asking for automatic desktop/mobile switching, live reading on both devices, and phone worktree/history refresh without “Use here”. No deployment or installed-app refresh is authorized by that implementation request.

## Contract

- Connection, attention, and execution are separate. All authenticated automatic clients keep their sockets and receive the same daemon output. Changing attention never cancels work or reconnects another device.
- `control=automatic` opts into relay capability `automaticControl: 1`. Older clients/relays keep their existing explicit takeover path.
- A foreground transition can claim attention if the incumbent is disconnected, backgrounded, or has had no input for 30 seconds. Input and user actions claim immediately. The relay clock decides inactivity; keepalives and output never extend it.
- Read requests stay passive. Mutations carry the current computer ID; diagnostics and cache imports explicitly avoid claiming attention. A computer mismatch rejects the action without forwarding or retrying it.
- Terminal writes from another device additionally require the current attention revision. The active device can continue typing before its own updated revision arrives. Daemon terminal generations, file versions, durable request IDs, queues and approval resolution remain the resource safeguards.
- `readOnly` is false for automatic peers even when another device has attention. Availability still checks authentication, computer health, capabilities and permissions. Control banners/buttons therefore disappear together; offline and permission failures remain meaningful.
- Recovery pulls saved output only. It must not resend uncertain mutations. Native iOS background suspension still interrupts live delivery; foreground refresh recovers saved history.

## Implementation checkpoint

Relay/shared protocol complete: activity arbitration, simultaneous observers, bound command envelopes, legacy fallback and real WebSocket regression tests (59 passing). Shared/API type checks passed.

Desktop and mobile integration are being validated in this checkout. Remaining: focused client commits, build/type/lint checks, and final history-routing verification. Mobile Code receipts must stay in their worktree or Main conversation rather than general Ask.

## Release acceptance

No live release has been made. Release the compatible relay before enabling the new behavior through updated desktop/mobile apps. The existing daemon already emits scoped accepted receipts and workspace pushes; this change does not require a daemon protocol migration.

Physical-device acceptance remains separate: open phone while desktop streams; return after iOS suspension; type/paste on each device; create a desktop worktree on the first click; alternate terminal input; verify drafts, queue controls, approval state and neutral device labels. Browser previews and transport tests do not establish native acceptance.
