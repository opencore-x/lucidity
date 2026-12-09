# Agent-requested worktree archive and deletion

Decision log for Lucidity task **#548**, 29 October 2026. The owner wants an
archive or delete requested in Code chat to produce the same visible lifecycle
feedback as an action in the app, and to disappear from the active worktree FAB.
Implementing this feature does not itself archive the checkout where it is built.

## Behavior

Coding agents receive `get_worktrees` and `manage_worktree`. They match the exact
checkout path, then submit an explicitly requested archive or delete using its
registered repository and worker IDs. They must not use `rm` or `git worktree
remove` to perform a Lucidity lifecycle change. A waiting receipt means requested,
not completed; the agent finishes its reply so its own turn can release the folder.

The computer saves the request before acknowledging it. It waits for active
turns, queued messages and setup to finish, without a time limit. The request
survives a restart. A mutation that was already running at restart becomes a
visible failure requiring inspection, because an archive hook may already have
run and must not be replayed blindly.

Archive uses the existing restorable snapshot and archive hook. Delete first
archives, then uses the existing unmerged-work check. Uncommitted files or commits
that are neither integrated into the base nor preserved remotely block deletion.
The saved archive remains available. Force is only accepted for an already
archived worktree, and agents are instructed to obtain explicit approval to
lose the reported work before using it. Main/shared session checkouts are excluded
from the agent tool. Run receipts remain for replay protection; deleted worker IDs
cannot be recreated by a stale client or reimported from its old cache.

## UI decisions

- Waiting: the current chat shows “Archive requested · waiting for work to finish”
  or the deletion equivalent. A short app-wide toast offers Details, including
  the worktree title and reason for waiting.
- Running: reuse the existing archive glow and progress banner, with “Archiving
  worktree…” or “Deleting worktree…”.
- Archived: remove it from the active FAB, fall back to Main if it was selected,
  and show the existing “Worktree archived” toast with Undo. Archive recovery
  remains available in Archived worktrees.
- Deleted: remove the local lane and FAB entry, then show “Worktree deleted”.
- Failed or blocked: preserve the saved worktree/archive and show a short toast
  with Details. The full reason is also saved as a notice on the local lane.

The compact toast initially truncated the long waiting explanation. The native
review changed it to a short status plus Details; the expanded reason belongs in
Details and the chat notice. Repeated progress updates replace one operation
notice instead of adding a new chat message at each step. These are app-wide
in-app toasts, not OS push notifications.

## Delivery and recovery

The tool answers are separate from the app's snapshot. An agent reads them as
text, and by December 2026 the full snapshot was about 870,000 characters. They
now carry each worktree's ID, title, state, branch, path and port, plus recent
receipts, 40 worktrees to a page. `get_worktrees` takes `path` or `worker_id` to
look up one worktree and its receipts, and `archived` and `offset` to page.
Create, archive and delete answer with their receipt and that one worktree.

The authenticated loopback `/worktrees` endpoint uses the same daemon registry
as phone actions. No extra phone/relay connection is opened by the agent. A
registry change emits an unsolicited `workspace-update` with the computer ID,
a complete scoped snapshot and a persistent revision. The mobile client validates
it and rejects updates for another computer. Older snapshots cannot undo a newer
push. Full list refreshes on connection, foreground and Code focus repair a missed
update, including deletions; partial history replies and older-daemon snapshots
never prune unrelated lanes. Archive-on-merge and phone-triggered deletion also
publish registry changes.

Operation receipts are stored in the runtime database. Snapshots include pending
operations and the most recent 100 receipts; full scoped lists remain authoritative
for deleted entries after older receipts fall out of the wire snapshot.

The feature needs updated daemon/MCP and mobile builds. No production daemon was
restarted and no release or PR was created for this change.

## Verification

- 23 daemon registry/gateway tests passed, including real temporary Git worktrees,
  active and queued turns, restart recovery, archive hook failure, preservation of
  uncommitted files, explicit confirmed deletion, and stale-client resurrection.
- A real WebSocket integration check verified unsolicited, computer-scoped status
  delivery. The loopback route checks authentication, validation and admission.
- 18 MCP stdio/automation tests passed, including catalog gating and lifecycle
  request forwarding. 29 coding-turn/MCP-configuration tests passed.
- 75 mobile reconciliation, transport, creation and selection tests passed.
- Repository type checks and lint passed: 15 tasks, 108 existing warnings, no errors.
- The isolated native preview uses the production `useWorktrees` hook, banner,
  toast and FAB with synthetic computer events. It checks Details, archive progress,
  Undo, removal from the FAB, deletion, missed-update refresh, failure and blocked
  deletion, including accessibility-size actions. A final reply and archive update
  in the same React batch preserve both the answer and lifecycle notice. See the
  [preview README](../apps/mobile/scripts/worktree-lifecycle-preview/README.md)
  for device coverage and how to repeat it.
