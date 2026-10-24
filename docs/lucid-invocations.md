# Lucid requests in shared discussions (LUCI-259)

Lucid is the user-facing agent; Lucidity is the app and Jev remains an internal name. New human comments and DMs can explicitly invoke `@lucid`. The distinct assistant suggestion and `invokeLucid` request flag distinguish this from historical text. Quoted/code mentions, edits, backfills and agent replies do not launch work. If a legacy human owns `@lucid`, ordinary human mention behavior takes precedence and the assistant is unavailable.

This foundation answers for the invoking user in the source thread. Acknowledgement, progress, Stop and the final reply are visible to that thread's readers; the invoker alone can stop a run. Responses are attributed to the invoker “via Lucid.” Source and reply links resolve exact comments/messages, including messages outside the latest page. Repository requests use the separately implemented [routing and learning path (LUCI-516/517)](repository-routing-learning.md), with private worktree progress in Code. Explicit reminders use [private contextual follow-ups (LUCI-518)](contextual-followups.md). General discussion replies themselves cannot edit code or schedule work. Opt-in assistance and attention design (LUCI-519) remain separate.

## Execution and recovery

`lucid_invocations` records stable source, invoker, invocation and claim identities. Creation is atomic with the human message; repeated delivery reuses its result. A source identity remains reserved after deletion, preserving completed reply attribution and preventing replay. Only IDs and hashes survive there, not deleted content. Account, task and conversation deletion still remove their invocation rows.

The daemon polls its account's queue every five seconds using the existing chat provider runtime. It stores a receipt in local SQLite before claiming, starting inference and delivering a result. A lost claim response can be retried with the same claim token. Completed output can be redelivered without inference; a process that died after starting inference fails that run rather than running it again. Claims from another computer are exclusive and cannot starve newly queued requests. Stop or access loss aborts the active provider turn; publication always checks the current server state.

For general discussion replies, the context contains the invoker identity, the source request, up to 30 earlier messages in that discussion, and the current task title/description for comments. The runtime starts in a fresh temporary directory with no tools, MCP servers, personal instructions, memories, session history or provider session reuse. This isolation applies to both Claude and Codex and does not change ordinary coding-session tool exposure. Input/output use the existing message safety filter. Claims, three-second heartbeats and final publication recheck source revision, shared context, access, contact/block state and account existence. Provider errors become a generic failure message. Turns time out after two minutes and replies are limited to 4,000 characters.

A computer that is offline leaves requests queued with a visible explanation. A running claim with no heartbeat shows a connection-lost message after 45 seconds. Reconnecting the claiming computer delivers saved output or reports interruption; another computer does not repeat the inference. There is no automatic takeover of a lost claim. Users can stop it and submit a new request. Mobile polls while visible requests are active.

## Rollout and verified evidence

Apply migrations `0072_lucid_invocations` and `0073_retain_lucid_source_receipts`, deploy the API, install/restart the updated daemon, and ship the mobile changes. Earlier chat migrations 0069–0071 are prerequisites. Old clients do not set `invokeLucid` and therefore do not accidentally launch requests. An old API cannot serve the new invocation endpoints. Keep the daemon's local runtime store across restarts to retain recovery receipts.

Local checks passed: 17 invocation integration tests against disposable PostgreSQL with real migrations, 14 existing human-mention integration tests, 5 shared parser tests, 72 runtime adapter tests, 5 daemon recovery tests and 11 focused mobile tests. Relevant package builds, mobile types and both native JavaScript exports passed; targeted mobile lint had zero errors and three warnings. Tests cover duplicate delivery/claims/completion, source edit/deletion/replay, access revocation, blocks, account deletion, legacy handles, unsafe input/output, agent-loop suppression, pagination and process/reconnect recovery.

The [native preview](../apps/mobile/scripts/lucid-preview/README.md) records five passing iOS UI tests, both themes, accessibility-large text and the software keyboard, with [dated screenshots](design-references/lucidity-ui.md). Android native review is recorded separately there. Bundle export does not establish native acceptance. Physical devices, hosted migrations, production delivery and daemon restart were not performed. These are release checks still to complete; no deployment or push is included in this implementation.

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
