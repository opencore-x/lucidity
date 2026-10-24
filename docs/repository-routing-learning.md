# Repository routing and correction learning (LUCI-516 / LUCI-517)

Explicit Lucid requests in comments and messages can choose an allowed repository, start an isolated worktree and continue in Code. General questions retain the isolated discussion-reply path from [LUCI-259](lucid-invocations.md). Reminders and conditional follow-ups (518), and opt-in assistance and the attention view (519), remain separate.

## Selection, consent and execution

An explicit repository choice or an unambiguous repository name in a coding request wins locally. Otherwise the [selector](../packages/decisions/src/repositoryRouting.ts) uses the existing Jev client to determine coding intent and a destination. Confirmed task/project links take precedence over learned associations after coding intent is established. A saved mapping does not turn a general question or reminder into a coding request. Missing candidates, uncertain intent, unavailable inference or an out-of-allowlist result never start a guessed workspace.

Hosted routing requires its own versioned disclosure and consent, in addition to existing Fast AI availability and quotas. Version `2026-10-24.1` covers the current request, its task title/description where applicable, repository names and related confirmed task titles. Other discussion history, private notes and journals are excluded. Explicit local choices need no hosted inference. Revoking consent while inference is pending prevents that result from starting work.

The API persists a pending decision before inference, rechecks source access/revision, computer identity, consent and retrieved associations before accepting its result, and records versioned evidence. Interrupted inference requires an explicit retry rather than repeating a potentially billed request. Commands retain stable IDs and revisions across retries.

The [daemon coordinator](../apps/daemon/src/coding/lucidRouting.ts) rechecks its current allowlist and repository metadata, prepares one worktree per selected run, and verifies the destination using a read-only provider turn before setup scripts or edits. Verification requires quoted evidence from bounded files inside the selected repository. An agent correction must supply checked evidence for another allowed repository; an unsupported assertion asks the user to choose. Existing run IDs, receipts, worktrees and the Code command queue provide recovery. An uncertain interrupted execution is reported instead of replayed.

Changing repositories stops the old execution before starting the new destination and preserves its worktree. Stop also cancels setup subprocess groups. Heartbeats recheck source access, account, revision and repository availability. The invoker's mobile repository screen exposes progress, Change, Stop, saved worktrees and separate consent controls. Worktrees open only on their owning paired computer. Coding output remains in Code; public invocation status does not expose repository candidates or private execution output. A repository choice authorizes no push, merge, publish or deployment.

## Evidence and learned choices

Migration `0074_repository_routing` adds routing state, consent and events. Decisions retain their invocation/source reference, computer/project scope, candidates, chosen repository, model/prompt/retrieval/routing versions, returned scores, latency and cost when known. Corrections link the original decision to old/new destinations, reason, checked evidence paths, reporter, verification state and later outcomes. Missing cost stays unknown. Full private conversations and verification file contents are not copied into learning events.

Migration `0075_repository_learning` adds scoped associations and review receipts. An explicit user selection records a confirmed choice for the project, or the task/conversation when no project applies. Agent suggestions and completion alone remain tentative. The user can link the current repository to a task, project or conversation, replace it through an explicit choice, or forget either a learned choice or an explicit link from the repository screen. These actions affect later routing and leave existing worktrees intact.

[Retrieval](../apps/api/src/lib/repositoryLearning.ts) is private to the invoking user and computer. It revalidates source access, current project membership, current candidate availability and repository metadata. It reads at most 100 recent associations and supplies at most five confirmed task-title examples from the same project. Conversation text is never used as a retrieved example. Removed, inaccessible, moved or stale associations are skipped. Associations are checked again after hosted inference so a removed choice cannot silently start a run.

## Replay and promotion boundary

The [replay evaluator](../packages/decisions/src/repositoryReplay.ts) compares a baseline and proposed selector on the same labelled cases. Related examples share a group and cannot straddle training and held-out sets. Held-out labels are never passed to the contender. Each case runs in original, reversed and rotated candidate order, using independent cloned fixtures.

Reports separate training and held-out wrong selections, wrong initial starts, allowlist violations, corrections, unresolved/failed requests, order sensitivity, p95 latency, known cost and cost coverage. Correcting a destination does not erase a wrong initial start. Confidence is not measured accuracy. Contenders must be side-effect-free; replay cannot start a worktree or change configuration.

Fifteen selector/replay tests passed, including the implemented selector with confirmed retrieval. Its synthetic held-out comparison has 12 requests across candidate orders: wrong starts change from 7 to 0, order-sensitive cases from 2 to 0, and unresolved requests from 0 to 3. **The review gate rejects this result because unresolved requests regress.** The fixture's 10 ms p95 and $0.012 total cost are supplied synthetic values, not provider measurements. This verifies behavior and exposes a tradeoff; it establishes neither production accuracy nor promotion approval.

A representative, labelled historical corpus and live latency/cost measurements remain necessary before considering a routing revision for promotion. Passing the evaluator only makes a change eligible for human review. No automatic prompt promotion, model-weight training, provider fine-tuning or self-authored rollout is enabled.

## Grouped improvement review

The existing Fast-mode review job now calls a [repository review](../apps/api/src/lib/repositoryRoutingReview.ts). Three distinct failed/corrected invocations in a versioned computer/project/repository group can create one private Inbox task with bounded evidence and code references. Each pass examines up to 500 recent events, handles at most five groups and retains up to 1,000 event IDs per receipt.

Task creation and the durable group receipt are atomic. Subsequent evidence can append without overwriting the user's description. Closed, deleted or moved-to-shared review tasks are not recreated or updated. Review-generated tasks are excluded from routing review input, and unavailable consent is not treated as a routing failure. Existing voice review remains functional if the routing API is unavailable. No real account improvement task was created during implementation checks.

## Verification and rollout

The focused checks passed against disposable data and synthetic services:

- 13 routing API integration tests with real migrations, including claims/retries, authorization, privacy, separate consent/revocation, associations, stale metadata, removal during inference, concurrent review deduplication and closed/self-generated review tasks.
- Daemon tests for routing (7), invocation dispatch/recovery (6), worktree registry (16), Code execution (24), setup cancellation (7), and Fast-mode review (10). The seventh routing test reproduces an alternative README symlink escaping its allowlisted repository; `1b60f533` closes that boundary before sending verification context. Its routing suite, daemon types and build pass.
- 15 selector/replay tests, relevant shared/database/decisions/API/daemon builds, mobile types, focused mobile view tests and lint. Full Expo lint has zero errors and existing warnings.
- Native iOS and Android routing checks are recorded in the [preview README](../apps/mobile/scripts/lucid-preview/README.md), with explicit fixture limits.

Implementation is committed locally in separate concerns: contracts `5b9efe26`, storage `92354ca6`, API `da95f6d2`, deferred setup `28cb8dd0`, daemon execution `3103662f`, learning storage `ace8ab23`, associations/retrieval `863a2071`, grouped review `fd6e6e06`, mobile routing `1aa10351`, and mobile saved-choice controls `a4576d0e`. This handoff records their verification. Earlier LUCI-259 and replay commits remain intact.

No deployment, push or user-daemon restart was performed. For rollout, apply migrations 0074 and 0075 after LUCI-259's prerequisites, deploy the API, update/restart the daemon while retaining its local runtime store, and ship the mobile controls. Recheck the deployed path after rollout. Claude subscription authentication was unavailable during the earlier LUCI-259 smoke check. Physical repository-routing interaction and production builds remain untested.

## Real repository-to-Code check, 24 October

The opt-in [routing smoke script](../apps/daemon/scripts/lucid-routing-smoke.mts) passed with the existing Codex subscription against production code at `1b60f533`. It uses real API handlers, PostgreSQL, invocation claims, the repository coordinator, workspace registry, provider verification, Code execution and SQLite history. Only the request transport and synthetic account/repository are supplied by the fixture.

An explicitly named synthetic calculator repository was selected locally, verified read-only before setup, then fixed in one isolated worktree. The calculator tests passed with their original contents. The source checkout stayed clean at its original commit, the fix stayed uncommitted in the disposable worktree, and no private Code output appeared in the source discussion. Duplicate polls, including a new invocation consumer over the same receipts, did not repeat verification, Code execution or worktree creation. The passing run took 41.9 seconds with one verification and one Code turn. This does not measure Jev selection quality or full daemon restart recovery.

From `apps/daemon`, against an already running disposable database:

```sh
TEST_DATABASE_URL=postgres://YOUR_USER@127.0.0.1:54429/luci259 \
LUCID_SMOKE_DATABASE_URL=postgres://YOUR_USER@127.0.0.1:54429/luci259 \
LUCID_SMOKE_PROVIDER=codex \
node --import tsx scripts/lucid-routing-smoke.mts
```

Both database variables must match, and the script rejects remote hosts and any database name other than `luci259` before resetting its tables. It creates and removes its own synthetic repository, worktrees and runtime store; it does not touch configured repositories or real tasks.
