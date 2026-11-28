# Provider accounts (task #594)

Lucidity keeps named Claude and Codex profiles on the paired computer. The
existing terminal login remains the `current` profile. Adding an account creates
a separate native profile directory; connecting an existing folder records a
reference and does not move its credentials. Disconnecting a profile preserves
its native credentials and history.

## Settings and sign-in

- Desktop: Settings > AI accounts.
- Mobile: Your computer > AI providers > Accounts & assignments.
- Desktop shows sign-in choices immediately, then loads the account list and
  checks both CLI sign-ins in the background. Refresh repeats the sign-in
  check without enrolling either identity or changing routing. Provider plans
  are visible when reported. Email addresses are masked until hover or
  keyboard focus.
- Give an account a label, then choose a new sign-in or an existing profile folder
  on the paired computer. Labels do not establish company membership. The
  provider-reported identity appears separately after verification.
- Codex uses the bundled app-server's device-code flow. Open the provider URL,
  enter the code and choose the intended account. Provider or organization device
  authorization restrictions can prevent this flow; Lucidity reports failure.
- For the current Claude Code profile, **Open Claude Code sign-in** checks the
  existing CLI login first. If it is signed out, Lucidity runs the bundled
  `auth login --claudeai` command on the paired computer and verifies the profile
  when the command completes. **Copy command** lets you run `claude auth login`
  in Terminal on that same computer and refresh the account list afterward. Separate
  Claude accounts continue to use separate profile folders.
- Login has waiting, complete, failed, cancelled and expired states. Challenges
  expire after ten minutes and are held in memory, not the profile registry.
  Lucidity never asks for a provider password or MFA secret.

## Account selection

Select each provider's default account. Save `github.com/flowbi` against Work Codex
to apply it to all repositories whose `origin` resolves to that host and owner,
including repositories discovered later and their worktrees. Other repositories
use the computer default. A repository assignment, such as
`github.com/flowbi/app`, takes precedence over its organization assignment.
Saving the same target, scope and provider replaces that assignment atomically.

Rules match the normalized Git `origin`, not the local directory name or an
account label. SSH and HTTPS GitHub-style origins are supported. SSH host aliases,
unrecognized remote formats and repositories without an origin require a
recognizable origin before routing can proceed when rules exist. Non-repository
chat uses the computer default. Forks match their own origin, not their upstream.

Claude and Codex assignments are separate. If an organization has a Codex
assignment and no Claude assignment, requests for Claude are blocked rather than
sent to its personal default. Managed profiles and assigned repositories do not
automatically fall back across accounts or providers. Existing conversations
remain pinned to their account. A conflicting new organization assignment asks
the user to start a new conversation; it does not transfer that history.

Each profile owns a separate executor, retained transport and native session
store. Model discovery uses the repository/conversation account too. Before using
a connected profile, Lucidity rechecks the native provider identity against its
enrollment record. Changing defaults while a turn is in flight cannot enable a
fallback that was disallowed when it began. Recovery receipts retain account IDs.

The registry is `~/.lucidity/provider-accounts/accounts.json` (mode 0600), with
managed directories below the same root (mode 0700). Client responses exclude
directory paths and internal identity keys. New settings require matching relay,
daemon and client versions; a source commit does not update an installed app.

## Verification and remaining acceptance

Local checks cover routing precedence, host boundaries, optimistic revisions,
identity mismatch, legacy and resumed sessions, cross-provider fallback, native
recovery, login cancellation, observer write restrictions and account-scoped
readiness. Native Mac arm64 probes with the bundled Claude and Codex binaries
confirmed two independent fresh profiles were signed out; they did not change
the existing computer login or run inference.

An isolated macOS arm64 probe with bundled Claude Code 2.1.332 reached browser
sign-in from `auth login --claudeai` without a folder-trust prompt. The probe
stopped before opening the browser or authenticating.

The desktop browser fixture exercises the production settings shell with
synthetic accounts: create/login/cancel, assignment, refresh failure/recovery,
narrow 130% layout and clearing private account data on sign-out. It does not
prove provider authentication. Mobile TypeScript checks cover both native screen
implementations, not device rendering or keyboard interaction.

Before release, complete real two-account sign-in and concurrent-use acceptance
for each provider, including SSO/MFA, expiry, cancellation and reconnect. Verify
the new screens on iOS and Android and native login on supported desktop OSes.
Merge, relay deployment, installed daemon activation and client delivery remain
separate release steps. No installed daemon or personal credentials were changed
by these implementation checks.
