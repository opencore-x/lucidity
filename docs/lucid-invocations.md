# Lucid requests in shared discussions (LUCI-259)

Lucid is the user-facing agent; Lucidity is the app and Jev remains an internal name. New human comments and DMs can explicitly invoke `@lucid`. The distinct assistant suggestion and `invokeLucid` request flag distinguish this from historical text. Quoted/code mentions, edits, backfills and agent replies do not launch work. If a legacy human owns `@lucid`, ordinary human mention behavior takes precedence and the assistant is unavailable.

Lucid answers privately for the invoking user. The API keeps the answer in `lucid_invocations.response`, separate from shared messages and comments. Only the requester receives invocation metadata, progress, errors and the private response; the original human request remains part of the shared discussion. Completion does not create receipts, inbox previews, notifications or shared realtime frames. Repository requests use the separately implemented [routing and learning path](repository-routing-learning.md), and explicit contextual reminders use [private contextual follow-ups](contextual-followups.md).

The phone opens the answer through “View private reply.” Sharing opens an editable preview that names the destination, then requires “Post to conversation” or “Post to task comments.” The owner-only API rechecks current source/write access and contact blocks under the existing social locks, publishes one copy, and keeps the private original. Concurrent requests and network retries cannot post it twice. Previously published replies remain shared history; migration 0078 records those existing copies without deleting them. An older mobile client cannot open a new private answer, so the matching mobile update is needed alongside the API rollout.

Shared requests still use the full configured Lucidity MCP catalog, including writes and deletes. Each invocation uses its requester's account. Task mutations and comments explicitly requested through tools retain their normal visibility. The daemon is instructed to return lookup answers privately and never post them through a tool merely to answer a question.

## Private replies check, 26 October 2026

The private-reply API passed requester/peer/outsider access checks, concurrent share retries, source and permission changes, migration backfill, and a real peer WebSocket check. Completion leaves shared comments/messages, inbox previews, unread counts and notifications unchanged. Existing follow-up and repository-routing suites passed. Daemon tests and the updated real-provider smoke test passed with both Codex and Claude, including task lookup, update and deletion with private final answers.

Mobile types, focused view tests and targeted lint passed. iOS and Android private screens and an editable sharing preview are implemented; the fixture includes cancel and failed-share retry scenarios. Native device validation was stopped at the owner's request because disk space was low. The temporary simulator, emulator and native build were stopped and this run's build artifacts removed. Native UI acceptance and the full export remain unverified. API and daemon deployment are deferred; the API needs migration 0078 and the phone needs the matching private-reply screen.

## Shared tools check, 26 October 2026 (before private replies)

The local [tool smoke test](../apps/daemon/scripts/lucid-tools-smoke.mts) passes with both Codex and Claude. Through the real API, invocation worker and MCP server, a synthetic DM looked up Bob's assigned task, changed its priority and deleted only a specified second task. A synthetic comment then renamed its own task and published confirmation. Each second worker poll performed no additional inference. Codex took 32.8 seconds for the DM and 17.8 seconds for the comment; Claude took 18.5 and 9.2 seconds. No real tasks or conversations were used. This verifies local execution, not a deployment to the running daemon or hosted API.

Run from `apps/daemon` with both `TEST_DATABASE_URL` and `LUCID_SMOKE_DATABASE_URL` pointing to the same disposable local database named `luci_tools`, and `LUCID_SMOKE_PROVIDER=codex` or `claude`: `node --import tsx scripts/lucid-tools-smoke.mts`. Build the shared packages and MCP server first. The script resets that database and checks persisted task state, not only the model's answer.

## Earlier integration checkpoint, 24 October 2026

Verified implementation is `1b60f533`; the reusable real-provider routing check and its result are committed in `9656cd0f`. This work remains on `wt/opencore-lucidity/01a16ceb-1d33-7cb3-b223-ccb16322d4b4`. A fresh `git fetch origin main` found main unchanged at `355cf8e1`, an ancestor of the branch, with no competing migration changes. Existing commits are preserved. LUCI-519 remains [design only](message-assistance-design.md), separate from this integration work.

The migration audit verifies all 72 SQL migrations on main are unchanged, the journal prefix is unchanged, and the six new snapshots form one valid ancestry chain. The actual Drizzle migrator applied all 78 migrations on a fresh disposable PostgreSQL database and on upgrades from 0065, 0071 and 0075. Each case verified migration hashes/timestamps and a repeat migration with no additional entries. Upgrade fixtures preserved users, tasks, comments, pending task reminder deliveries and existing Fast AI usage where present. Generating against a disposable copy of the migration directory reported no schema changes.

Local audit evidence is `/private/tmp/lucid-integration-migrations.mjs`, its `-results.json` and `.log`, plus `/private/tmp/lucid-integration-schema.log`. The migration script creates and drops only its own databases on the disposable server at port 54429. `node /private/tmp/lucid-integration-migrations.mjs` runs it from the repository root. These are local upgrade checks, not a read of the current hosted migration ledger.

The integration review fixed alternative repository README symlinks escaping their allowlisted root in `1b60f533`. Seven routing tests, daemon types and the daemon build pass. The [real Codex repository-to-Code check](repository-routing-learning.md#real-repository-to-code-check-24-october) passes with one verified worktree and one Code turn; it does not establish Jev selection accuracy. The rejected synthetic replay gate and unavailable Claude subscription authentication remain explicit limits. No source was pushed, merged or deployed, and the user's daemon was not restarted.

The [physical iPhone follow-up check](contextual-followups.md#physical-iphone-delivery-24-october) passes delivery through Expo with Lucidity Dev closed and opening the exact source message in the production chat screen. The blue source highlight was confirmed on the phone. This uses a synthetic account and fixture navigation/authentication around the production opening hook and chat component; a physical Android device and current signed release binaries remain outstanding.

### Release sequence

1. Preserve the focused commit history when publication and merge are authorized. Refresh main again and repeat the migration comparison if it has changed. Build release artifacts from the final merged source; local source checks are not signed mobile release artifacts.
2. Follow the [existing API release runbook](../infra/api/README.md). Inspect the live migration ledger and backup/recovery position before running the normal migrator. Apply missing prerequisites through 0071, then 0072 invocation identities, 0073 retained source receipts, 0074 routing, 0075 learning, 0076 follow-ups, 0077 reply links and 0078 private replies in that order. Do not renumber or edit already applied migrations.
3. Deploy the matching API and worker together. Keep existing production feature settings, including `REMINDER_PUSH_ENABLED`, unchanged until delivery acceptance is complete. Do not run an older reminder worker against follow-up deliveries: the old task-only worker treats their null task ID as ineligible and cancels them. The current single-API deployment avoids overlapping old/new workers.
4. Install and restart the matching daemon while preserving its runtime SQLite store, provider credentials and configured repositories. Verify account/computer identity, a synthetic discussion request, repository verification, worktree creation, private Code history, Stop and reconnect behavior.
5. Ship the matching mobile controls after the API is available. Older invocation clients lack the private follow-up editor, so coordinate the rollout. Complete physical closed-app push and exact-source opening checks for current iOS and Android binaries before enabling production reminder delivery.

Rollback should retain the expanded database schema and stored receipts. Stop new work and reminder delivery before reverting application binaries; preserve worktrees and drafts. Do not leave an old worker consuming new follow-up rows or try to restore the old non-null task constraint while those rows exist. Deployment, production push enablement, publication and merges remain separate authorized actions.

## Execution and recovery

On 25 October 2026, a read-only check of the hosted API returned 404 for `/api/lucid/invocations?pending=1` while `/api/conversations` returned 200. The reported DM was saved without invocation metadata; the local daemon's built entry point already included the invocation worker. This is an API rollout gap. The mobile send path now checks Lucid identity availability before posting an explicit request, so an older server leaves the draft in the composer with a readable error. Ordinary messages and legacy human handles retain their existing behavior. Enabling replies still requires the API deployment and migrations described above; no historical message was replayed during diagnosis.

`lucid_invocations` records stable source, invoker, invocation and claim identities. Creation is atomic with the human message; repeated delivery reuses its result. A source identity remains reserved after deletion, preserving completed reply attribution and preventing replay. Deleting an individual source message or comment preserves its requester-only answer and source identity. The source text itself is not copied into the invocation row. Account, task and conversation deletion still remove their invocation rows.

The daemon polls its account's queue every five seconds using the existing chat provider runtime. It stores a receipt in local SQLite before claiming, starting inference and delivering a result. A lost claim response can be retried with the same claim token. Completed output can be redelivered without inference; a process that died after starting inference fails that run rather than running it again. Claims from another computer are exclusive and cannot starve newly queued requests. Stop or access loss aborts the active provider turn; publication always checks the current server state.

For general discussion replies, the initial context contains the invoker identity, the source request, up to 30 earlier messages in that discussion, complete task metadata for comments and participant identities for DMs. The runtime starts in a fresh temporary directory without inherited personal instructions, provider memory, session history or provider session reuse. It receives a per-invocation Lucidity MCP configuration bound to the captured account, with the full tool allowlist including deletes, configured notes and memory, automations and attachments. Companion capability switches do not narrow explicit shared requests. Native shell/file tools, unrelated MCP servers and inherited skills remain disabled in both Claude and Codex.

Lucid uses tools to retrieve current information and execute clear requests, including deletion, without a second confirmation solely because the operation writes data. The API still checks the invoking account's permissions. The final answer is requester-only by API authorization. Explicitly requested tool posts still rely on the model following the user's chosen content and destination; they are ordinary shared writes, not the private final answer. [The task-sheet audit](task-mcp-parity.md) maps available fields and actions to tools.

Input/output use the existing message safety filter. Claims, three-second heartbeats and private completion recheck source revision, prior discussion, access, contact/block state and account existence. Mutable task metadata is excluded from the context hash so a successful tool edit can still return its private confirmation. Deleting the source task or removing access still invalidates completion; Stop cannot roll back tool actions that already completed. Provider errors become a generic failure message. Turns time out after two minutes and replies are limited to 4,000 characters. Recovery does not replay an interrupted inference, which may already have performed writes.

A computer that is offline leaves requests queued with a visible explanation. A running claim with no heartbeat shows a connection-lost message after 45 seconds. Reconnecting the claiming computer delivers saved output or reports interruption; another computer does not repeat the inference. There is no automatic takeover of a lost claim. Users can stop it and submit a new request. Mobile polls while visible requests are active.

## Rollout and verified evidence

Apply migrations `0072_lucid_invocations` and `0073_retain_lucid_source_receipts`, deploy the API, install/restart the updated daemon, and ship the mobile changes. Earlier chat migrations 0069–0071 are prerequisites. Old clients do not set `invokeLucid` and therefore do not accidentally launch requests. An old API cannot serve the new invocation endpoints. Keep the daemon's local runtime store across restarts to retain recovery receipts.

Local checks passed: 17 invocation integration tests against disposable PostgreSQL with real migrations, 14 existing human-mention integration tests, 5 shared parser tests, 72 runtime adapter tests, 5 daemon recovery tests and 11 focused mobile tests. Relevant package builds, mobile types and both native JavaScript exports passed; targeted mobile lint had zero errors and three warnings. Tests cover duplicate delivery/claims/completion, source edit/deletion/replay, access revocation, blocks, account deletion, legacy handles, unsafe input/output, agent-loop suppression, pagination and process/reconnect recovery.

The [native preview](../apps/mobile/scripts/lucid-preview/README.md) records five passing iOS UI tests, both themes, accessibility-large text and the software keyboard, with [dated screenshots](design-references/lucidity-ui.md). Android native review is recorded separately there. Bundle export does not establish native acceptance. The later physical iPhone development-app check is recorded above. Hosted migrations, production delivery, daemon restart, Android and current signed release acceptance remain outstanding; no deployment or production push is included in this implementation.

## Live provider smoke check

On 24 October, Codex completed both a comment and a DM through the real API handlers, invocation worker, local SQLite receipts and provider adapter. Each returned the expected synthetic answer attributed to its invoker; a second worker poll did not repeat inference or publication. The final reusable-script run took 7.4 and 6.1 seconds respectively. It used disposable PostgreSQL, synthetic Alice/Bob accounts and an existing Codex subscription login. No real task or conversation was modified.

Claude returned the existing subscription-authentication error before answering, including when given the daemon's saved OAuth setting. Its live path remains blocked until subscription authentication is available. The failure produced a generic failed invocation, without publishing the provider error. This is distinct from the passing Claude adapter tests.

The opt-in [smoke script](../apps/daemon/scripts/lucid-invocation-smoke.mts) resets a local disposable database named `luci259`. From `apps/daemon`, with that database already running:

```sh
TEST_DATABASE_URL=postgres://YOUR_USER@127.0.0.1:54429/luci259 \
LUCID_SMOKE_DATABASE_URL=postgres://YOUR_USER@127.0.0.1:54429/luci259 \
LUCID_SMOKE_PROVIDER=codex \
node --import tsx scripts/lucid-invocation-smoke.mts
```

Use `LUCID_SMOKE_PROVIDER=claude` to check the other adapter. Both database variables must match; remote hosts and other database names are rejected before reset. The provider receives only the fixed synthetic request and its source-local context.
