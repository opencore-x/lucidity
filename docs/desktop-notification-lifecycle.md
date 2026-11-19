# Desktop notification lifecycle

The Code workbench owns one notice store. Activity contributes scoped notices to
that store rather than creating a second portal/stack. The UI retains its quiet
bottom stack, stable order, individual dismiss controls and polite status roles.

- `daemon_updating` identifies a computer-wide update across every worktree.
  Known offline and legacy ownership failures also have explicit identities.
  Exact legacy messages are recognized where Electron/older relays provide no code.
  Unknown errors remain scoped to their originating workspace/message.
- Background computer and Activity-read failures have a 2.5-second grace period.
  Repeats update the same incident without moving it or changing its text merely
  to announce another occurrence. There is no arbitrary timeout for actionable errors.
- A read of the repository list passes the daemon work-admission gate. The desktop
  probes only while tracking a computer condition, only while connected/visible,
  with at most one probe in flight and backoff capped at 30 seconds. A positive
  reply followed by five seconds without a contradictory failure closes the
  condition. Socket reconnection, heartbeat and elapsed time alone do not.
- A newer failure or account/computer change invalidates earlier probe evidence.
  Short interruptions remain quiet; flapping keeps the same incident and dismissal.
- Dismissal hides a condition for its incident while recovery tracking continues.
  An explicitly attempted action that is rejected still gets feedback, even if
  its background condition was dismissed. After recovery, its notice states that
  the action was blocked and needs another attempt. Mutations are never replayed
  by this system. Uncertain timeouts retain their original outcome wording.
- Activity read failures retry reads at 2, 4, 8, 16, then 30 seconds and on return
  to the foreground/reconnection. Only a successful Activity read clears that
  read failure. Automatic retries never ask for summary regeneration. The manual
  retry action for a summary-generation failure remains explicit. Hidden Activity
  scopes do not show notices; retry controls stay disabled across remount until
  a fresh read rebinds them to the current panel.
- Computer conditions take precedence over dependent Activity-read notices;
  Activity-read failures take precedence over an older summary-update notice.
  Suppressed notices retain their state until their own recovery evidence arrives.
- File save/draft failures, delete Undo, and device-sign-in review retain their
  own completion semantics. Security review uses the same notice surface and
  remains until the authoritative unreviewed-device list changes. Reconnection
  does not dismiss either a security warning or Undo. Modal, file-pane and composer
  errors remain at the relevant action, rather than duplicating them globally.

This follows the persistence and interruption guidance from
[Carbon notifications](https://www.carbondesignsystem.com/building-blocks/core/patterns/notifications)
and the [WAI-ARIA alert pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alert/):
keep actionable information accessible and avoid repeatedly interrupting users.

## Local review foundation

Settings → Notification health exposes an inspectable JSON report. Collection is
in memory for this desktop session only: at most 128 incidents, aged out after
24 hours. Sign-out/account/computer change, app closure and Clear report discard
it. No upload, persistent log, background AI call or scheduling is enabled.

The fixed schema contains issue type, coarse scope (`computer`, `worktree`, `app`),
local incident number, occurrence counts, recurrence counts grouped by issue type, and occurrence, dismissal,
recovery or scope-end times. It never accepts message text, prompts, response
payloads, user/device IDs, repository IDs, file paths or credentials. Recovery
and dismissal are separate events; ending a scope is not reported as recovery.
The report states its coverage and how many records were dropped. It is a bounded
sample, not a complete reliability history. Activity-generation counts reflect
new recovery episodes, not every poll of the same state.

A proposed AI review workflow is to copy a report after a troublesome session,
ask an agent to inspect recurrence and recovery patterns alongside the relevant
fixture, and review its proposed change in a focused PR. For a recurring workflow,
first choose cadence, model/budget, which explicitly saved reports it may read,
and where reviews should appear. Start with a small manual trial; scheduling and
persistent collection are separate decisions. No automatic deployment is proposed.

## Checks

`src/workbenchError.test.ts` covers scope, coalescing, grace periods, dismissal,
recovery evidence, flapping, action outcomes and stale replies. `workbench.test.ts`
checks the read-only admission probe. `noticeDiagnostics.test.ts` checks privacy
shape and retention limits. `scripts/sidebar-check.mjs` exercises Activity read
retries, stable stack order, narrow layouts and update recovery in a built renderer.
These checks do not replace an installed Electron/real-computer acceptance run.
