# CLAUDE.md

## Development and release workflow

Every PR needs a `Fallback cleanup:` line with Lucidity task IDs or `none`.
Before merging a temporary compatibility fallback, verify its cleanup ticket and
removal condition. Review open tickets at every release. Follow the
[compatibility policy](docs/development-workflow.md#compatibility-fallbacks).

Do not use GitHub-hosted macOS runners. Mac builds run locally on the Mac mini;
Actions jobs target only `[self-hosted, macOS, ARM64, lucidity-mac-mini]`, with no
hosted fallback. Keep required native checks intact. See the runner policy in
[docs/development-workflow.md](docs/development-workflow.md).

Read [docs/development-workflow.md](docs/development-workflow.md) before PRs,
merges, CI changes or releases. Feature branches start from `origin/dev` and PRs
explicitly target `dev`. `main` accepts reviewed release batches or hotfixes after
the exact candidate passes **Prerelease approval**. Use
`node scripts/prerelease/promote.mjs PR_NUMBER` for main promotions; do not bypass
it with a raw merge. Preserve focused commit history and never squash. A new
source, version/config change or changed main base requires new verification.

Use the guarded mobile release/OTA scripts and the API deployment workflow.
Missing, failed, cancelled or skipped required checks cannot authorize release.
GitHub billing failures are infrastructure blockers, not passes. Branch
protection is still plan-dependent; report that limitation instead of claiming
the GitHub UI prevents merges. Keep task #549 open, recording measured CI
optimization and verification results for future agents.

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

For an approved npm release, use the existing GitHub Actions workflow `.github/workflows/npm-package.yml`: `gh workflow run npm-package.yml --ref main -f publish=true -f version=X.Y.Z`. It supports npm trusted publishing through OIDC. Ordinary branch pushes do not trigger it; `npm-v*` tags and manual runs without `publish=true` only check packages. Read the [release runbook](npm/README.md#building-a-release) and [automation handoff](docs/release-automation-handoff.md) for setup and verified status.

Routine npm releases do not require local `npm login`, `npm whoami` or `npm trust
list`. A local 401 does not test GitHub OIDC or block an approved workflow run.
Request npm account authentication only for initial trust setup or a confirmed
package-settings repair, following the runbook; do not recreate validated trust
or add a stored npm token to work around an expired local session.

Before delegating work or running heavy jobs, read the
[project constraints](docs/development-workflow.md#local-builds-and-worker-prs).

Play tester administration also has an existing CLI: `pnpm play:testers`. The same automation handoff records its login setup and successful live test.

For UI or Deck design work, read `docs/taste.md` and `docs/design.md`. Treat
unconfirmed taste hypotheses as hypotheses. Use Lucidity's automation tools to
read saved runs and feedback before continuing a design from another client.
See `docs/deck-designer.md` for setup and the review workflow.
For saved pins and small UI details, use `docs/design-references/README.md`.
Keep inspiration separate from approved patterns and code tokens.

For native implementation or review, also read `docs/ui-review-lessons.md` and update it when a review reveals a repeatable mistake.

For Lucidity Code desktop UI work, also inspect `docs/design-references/conductor.md` before changing the layout. Its dated screenshots explain the minimal UI reference; retain Lucidity branding and mobile terminology.

For Fast AI (the Lucid button's quick actions), read `docs/fast-mode.md` before adding
or changing a phrase: it lists what is understood today, where each is read, and the traps.

## Project Overview

Lucidity is a task management app built as a pnpm monorepo with Turborepo. It consists of a Hono REST API, an Expo React Native mobile app, a shared types/validation package, a Drizzle database package, and an MCP server for Claude integration.

## Commands

```bash
# Development (starts all packages)
pnpm dev

# Run individual packages
pnpm dev:api                    # API server on :3001
pnpm dev:mobile                 # Expo dev server

# iOS builds
pnpm ios:local                  # Development build on device
pnpm ios:prod                   # Production build on device

# Database (run from packages/db)
pnpm --filter @lucidity/db db:generate   # Generate migration files
pnpm --filter @lucidity/db db:migrate    # Run migrations
pnpm --filter @lucidity/db db:studio     # Open Drizzle Studio
# NOTE: Do NOT use db:push — it has a known drizzle-kit bug (#4944) that
# tries to drop/recreate pgEnum types and fails. Always use db:generate
# followed by db:migrate instead.

# Quality
pnpm lint
pnpm check-types
pnpm format                     # Prettier
```

## Monorepo Structure

```
apps/api/          → @lucidity/api      Hono REST API (tsx watch, port 3001)
apps/mobile/       → @lucidity/mobile   Expo React Native app (expo-router v6)
apps/daemon/       → @lucidity/daemon   Lucid local daemon — cron, jobs, chat (see apps/daemon/README.md)
packages/db/       → @lucidity/db       Drizzle ORM schema + Neon PostgreSQL
packages/shared/   → @lucidity/shared   Zod schemas and TypeScript types
packages/runtime/  → @lucidity/runtime  Lucid's stateless brain (prompt builders + AgentExecutor seam)
packages/mcp-server/                    MCP server for Claude integration
```

## Architecture & Data Flow

```
Neon PostgreSQL → Drizzle ORM (@lucidity/db) → Hono API (@lucidity/api)
                                                      ↓ REST (Clerk JWT or API key)
                                               React Query → Mobile UI
```

### API (`apps/api`)

- **Framework:** Hono with middleware stack: logger → CORS → clerkMiddleware → error handler
- **Auth:** Dual auth — Clerk JWT tokens (primary) and API keys (`Bearer luc_...`). The `getCurrentUser()` helper in `src/lib/auth.ts` handles both and does just-in-time user creation on first Clerk login.
- **Routes:** Each entity has its own router in `src/routes/`. Route registration order matters — `commentRouter` and `taskQueryRouter` must be mounted before `taskRouter` so `/today`, `/week`, and `/:taskId/comments` match before `/:id`.
- **IDs:** UUIDv7 (time-ordered) for all entities.
- **Validation:** Request bodies validated with Zod schemas from `@lucidity/shared`.

### Mobile (`apps/mobile`)

- **Navigation:** File-based routing with expo-router v6. Tab layout in `(tabs)/` with Projects, Today, Week, Search screens.
- **Server state:** TanStack React Query with optimistic updates on all mutations (create/update/delete). Hooks in `hooks/` wrap query/mutation logic. API client in `api/client.ts` injects Clerk tokens.
- **UI state:** Zustand store (`stores/sheetStore.ts`) manages bottom sheet task stack for drill-down navigation into subtasks.
- **Styling:** NativeWind (Tailwind for RN) with `@rn-primitives/*` headless components. Dark/light mode via `useColorScheme`.
- **Gestures:** react-native-gesture-handler for swipe actions (left=delete, right=set due today). react-native-reanimated for animations.

### Database (`packages/db`)

- **Tables:** `users`, `projects`, `tasks`, `milestones`, `comments`, `api_keys`
- **Task hierarchy:** Self-referential `parentTaskId` enables unlimited subtask nesting. Recursive CTE for cascade deletion.
- **Recurring tasks:** `recurringFrequency` field (daily/weekly/monthly/yearly) with fixed-interval recurrence calculated in API on completion toggle.
- **Task statuses:** `pending`, `in_progress`, `completed`, `blocked`, `deferred`
- **Priority:** Integer 1-1000, default 500 (lower = higher priority).

### Shared (`packages/shared`)

- Zod schemas define the shape of each entity (Task, Project, User, Milestone, Comment) plus Create/Update variants.
- TypeScript types are inferred from Zod schemas (`z.infer<typeof Schema>`).
- Both API and mobile import from this package for consistent validation and types.
- Both `@lucidity/shared` and `@lucidity/db` compile to `dist/` via `tsc` (their `package.json` `exports` point at `dist/`). The Turbo `dev` task has `dependsOn: ["^build"]`, so `pnpm dev` / `pnpm dev:api` build these packages before starting the API — a clean checkout needs no manual build. `pnpm dev` also runs `tsc --watch` in each package, so edits recompile and are picked up on API server restart. Production (Render) runs `pnpm build`, which compiles all packages before `node dist/index.js`. Dev and prod use the same compiled output.

## Key Patterns

- **Virtual Inbox:** Tasks with `projectId: null` appear in an "Inbox" section in the mobile UI. This is purely a UI concept — there's no Inbox entity in the database.
- **Optimistic updates:** Every mutation in `hooks/useTasks.ts` (and similar) snapshots cache, applies optimistic change, then rolls back on error. Temp IDs use `temp-${Date.now()}`.
- **Bottom sheet drill-down:** `sheetStore` maintains a `taskStack` array. Opening a subtask pushes onto the stack; back button pops.
- **Inline creation:** Tasks and projects are created inline (no modal/sheet). Persistent input row inside each project group.
- **Due date propagation:** When a parent task's due date changes, all descendants are updated. Recurring frequency requires a due date.

## Environment

Single `.env` file at monorepo root. The API loads it via `tsx --env-file=../../.env`. Mobile uses `APP_ENV` to select config.

Required variables: `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`.

## Versions

Every mobile build that reaches a phone outside development gets a new `version` in
`apps/mobile/package.json`: TestFlight, store builds, and OTA publishes too. Patch for fixes
and OTA-only releases, minor for features. Bump it in the release's own
`chore: prepare mobile X.Y.Z` commit, never on a feature branch, because parallel worktrees
would all bump the same number and conflict at merge. `version` is not `runtimeVersion`; that
one moves only for native changes (see the comment in `app.config.ts`).

Development builds need no bump. Settings names the Metro a dev build loaded from and the
branch and commit that checkout is on (`lib/appVersion.ts`), so "is the phone running my
code?" is answered there, not by the version number.

**Two apps.** Since 2026-09-26 a development build (any `APP_ENV` other than `production`) is a
separate app, "Lucidity Dev": `com.lucidity.app.dev`, scheme `lucidity-dev://`, App Group
`group.com.lucidity.app.dev`, iCloud container `iCloud.my.lucidity.dev`. TestFlight and the stores
stay `com.lucidity.app`, so installing one never replaces the other. Launch and log commands for a
dev build therefore take the `.dev` ID. Invite links and GitHub connect still return to the release
app, because their callbacks are fixed URLs (`inviteLanding.ts`, `GITHUB_CONNECT_REDIRECT`); a
GitHub connection is per account, so connect it from the release app. Both variants prebuild into
the same `ios/` project, and the first device build of the dev app needs an Apple Account signed
into Xcode so automatic signing can register its IDs, group and container. It did all three by itself
on 2026-09-26, with no developer-portal step. That Xcode session expires every few days: an empty
`defaults read com.apple.dt.Xcode DVTDeveloperAccountManagerAppleIDLists`, or xcodebuild saying "No
Accounts", means the owner has to sign in again, since the App Store Connect key can't register IDs.
A fresh install also asks for Local Network access and loads nothing from Metro until it's allowed.

## Connection Diagnostics & Incidents

Lucid's phone↔Mac connection has a flight recorder. When a chat turn fails or a socket misbehaves, an **incident bundle** is written to `~/.lucidity/incidents/<ISO-ts>.json` on the Mac (where the daemon and Claude Code both run). Each bundle is the phone's per-message ledger joined to the daemon's turn log, keyed by the prompt's uuidv7 `requestId`, plus the surrounding connection timeline.

To diagnose a failure, read the newest file in that directory and reason about the join. Three failure classes:

- **history-unavailable**: no retained daemon receipt. Older logs may have expired, so missing history alone cannot prove outbound loss. Do not automatically replay uncertain work.
- **execution-error**: the phone received an error. Delivery succeeded, but execution failed; inspect the error and workspace before retrying.
- **inbound-loss** — the daemon completed the turn (seq 1..N in its log) but the phone settled `timeout`/`lost`/"cut off". The reply exists and is recoverable via a `pull`.
- **session-reset** — delivered, but the daemon answered from a fresh memoryless session (`freshStart`). The turn succeeded yet lost its thread memory.

Correlate by `requestId`/`seq`, never wall-clock (phone and Mac clocks skew). A top-level `summary` field on each bundle states the class and the offending `requestId`. New incidents are surfaced automatically at session start by `.claude/hooks/incident-digest.sh`. The producer side is tracked as a Lucidity task (connection flight recorder); until it ships the directory stays empty and the hook is a no-op.

## Voice Diagnostics

Lucid's spoken replies (on-device Kokoro TTS) sometimes drop words or run sentences together. When the user taps **"Speak & Diagnose"** on a reply (the long-press menu, beside "Speak"), the phone captures that utterance's whole pipeline and ships it to the Mac, where the daemon writes a bundle to `~/.lucidity/voice-diag/<ISO-ts>.json` plus a sibling `<ISO-ts>.wav` of the exact audio it synthesized. Deliberate and low-volume — never automatic.

Each bundle records every stage transform, so a lost word can be pinned to the stage that dropped it:

- `raw` → `speakable` — the source markdown and the `toSpeakable()` output actually spoken. A word present in `raw` but gone from `speakable` is a markdown-stripping bug.
- `speakable` → `chunks` — the sentence split (each `perChunk` entry is one sentence). A merged/missing chunk is a splitter issue.
- `chunks` → audio — `perChunk[i].synthOk === false` is a sentence Kokoro failed to synthesize (a silent skip). `synthMs`/`durationMs` show synth cost and audio length.
- audio (`<ts>.wav`) — transcribe it (Whisper) and diff the transcript against `speakable`: words in the text but absent from the audio are Kokoro garbling/clipping mid-sentence.

New captures are surfaced at session start by `.claude/hooks/voice-diag-digest.sh`. Full design + phasing (auto-capture is a later step) in `.claude/HANDOFF-voice-diagnostics.md`.

## Gotchas

**Smart Capture can stop after a hosting move even when every saved environment variable matches.** Render supplies `RENDER=true` outside the service's saved variables. `smartCaptureConfig` uses that to allow a remote database, so the first DigitalOcean startup logged `remote_database_requires_opt_in` with the correct production key and enabled flag. Set `JEV_CAPTURE_ALLOW_REMOTE_DATABASE=true` in the production deployment and verify the effective worker configuration. Keep the local-development guard intact.

**Claude structured output needs the JSON Schema dialect supported by the installed SDK.** Zod 4's `z.toJSONSchema()` defaults to draft 2020-12. The pinned Claude Agent SDK rejected that dialect before the first planning call, despite TypeScript and fixture tests passing. Generate planning schemas with `{ target: 'draft-7' }` and exercise a real provider after changing schema generation. Codex also accepts this dialect. The live check and regression are recorded in `docs/daily-planning.md` and `packages/runtime/src/prompts/dayPlanning.test.ts`.

**A local phone build still uses the hosted Lucid relay.** `EXPO_PUBLIC_API_URL`
selects REST requests, while `useLucidAsk` deliberately calls
`roomWsUrl(PROD_API_URL, deviceId)`. Repointing the daemon to localhost disconnects
it from the phone even when local API health and an observer probe pass. Keep the
daemon on the hosted relay for local mobile testing and verify its advertised
features through that relay. The earlier env-store comment incorrectly described
the room as following the build's REST target.

Traps that have each cost real debugging time. They share a shape: the code looks
correct, typecheck and lint pass, and the symptom points somewhere else entirely. Read
this before concluding something is broken.

**A successful `expo export:embed --config` can still use the default Metro config.** Expo CLI 57.0.23 accepts the argument but drops it before creating and loading Metro. A native acceptance bundle therefore compiled with its development sign-in hook removed even though the wrapper recorded the intended override. Verify the selected module in the source map and emitted bundle, not just the wrapper configuration or successful export. The context-only acceptance builder loads the override through the actual Metro config module instead.

**EAS can produce a signed app after Expo Doctor fails.** The first 0.2.0 pilot
builds compiled with Expo 57.0.8 / React Native 0.86.0 while Doctor reported the
Hermes V1 memory regression affecting Reanimated/Worklets. We only inspected that
phase after submitting the builds. Run Doctor before requesting release builds
and inspect its failures separately from build success. Expo 57.0.9 / RN 0.86.2
or newer includes the memory fix; the pilot now uses Expo 57.0.21 / RN 0.86.3.
Runtime changes require new native builds; an OTA update cannot replace Hermes.

**Brand PNGs can differ slightly when regenerated on macOS and Linux.** The first
automatic 0.2.1 beta run failed the byte-for-byte image check even though the
artwork was correct. Decoding found one-level color rounding in 27 of 3,145,728
icon channels and 3 of 12,288 favicon channels. `brand:check` now compares decoded
pixels, allowing a one-level difference in at most 0.1% of channels while requiring
exact dimensions, channel counts, and alpha. Cloud validation also verifies that
visible pixel changes, palette shifts, resizing, and added alpha fail the check.

**A passing local npm install does not prove the global CLI installs.** Our first
portable 0.2.0 archive passed local installation on all three desktop platforms,
but `npm install -g` left empty external dependency directories and the daemon
could not load. Moving external dependency declarations to the public manifest
fixed imports, but npm's global bundle loader then lost optional flags and fetched
foreign-OS provider binaries too. Private libraries now ship under `vendor/` as
local file dependencies, avoiding that loader. The public manifest owns external
dependencies; MCP's separate Zod 3 uses a private package-import mapping. Source
workspace manifests keep their normal dependencies. Package CI must exercise both
local and global installs, including absence of foreign-OS provider binaries.

**SwiftUI fields can display text newer than their `onTextChange` callback.** Native
acceptance on iOS 26.5 / Expo UI 57 found a 28-character password submitted as 25
characters and a project title missing its last character. `useNativeTextChange`
observes the bound native state through its worklet listener; fields that only save
on blur or submit read `textState.get()` directly. Check the persisted value, not
just what the field displays. A plain image button also needs an explicit content
shape: the task composer's 28pt Send image ignored center taps until it used the
same 44pt rectangular touch target as the microphone.

**An Android editor that never opens may still be a placeholder.** The global task
and project sheets returned `null` while row taps and TypeScript checks passed.
They now provide the core Android editors. Inspect the platform twin before
investigating gesture dispatch or treating a matching filename as feature parity.

**An EAS build number can differ from the signed binary's number.** With local version
management, the CLI recorded 1178 from Git while the cloud archive contained
`CFBundleVersion=1`: uploaded sources had no Git history, and app config fell back to
1 on reevaluation. EAS now owns cloud build counters and increments production/pilot
builds remotely. Local Xcode/Gradle scripts retain their Git-derived numbers. Check
Info.plist or APK metadata in the artifact; dashboard metadata alone is insufficient.

**Keep this section fed.** When something costs you real time — especially when you were
confidently wrong about it — add an entry. That's what earns a place here: non-obvious from
the file you were editing, invisible to typecheck, and it misled you. Config that looks dead
but is load-bearing; a library constraint you'd reasonably infer from the types and get
wrong; a symptom that points at the wrong layer. Not ordinary bugs, and not anything a
reader would find by opening the file. Lead with the *symptom*, then the cause, then the fix
— whoever reads this arrives with a symptom, not a diagnosis. And say plainly when an
earlier session got it wrong; that admission is the part that stops the next one repeating it.

**`packages/db` has TWO barrels, and consumers import the one you didn't edit.** A new
schema file added to `src/schema/index.ts` typechecks fine inside the package and then fails
in `apps/api` with `Module '"@lucidity/db"' has no exported member 'organizationMembers'` —
because `src/index.ts` keeps its own hand-written list of `export *` lines and that is what
the package's `exports` map points at. Add every new schema file to both. Related: these
packages compile to `dist/`, so a stale build produces the identical error message for a
completely different reason — run `pnpm --filter @lucidity/db build` before believing it.

**`db:migrate` failing on an object that ALREADY EXISTS means the journal drifted, not that
the migration is wrong.** Symptom is `CREATE TYPE "public"."request_kind"` (or any create)
dying with "already exists" while applying a migration from *months* ago — which reads as a
corrupt migration file. The cause is that `drizzle.__drizzle_migrations` is behind the actual
schema, so drizzle-kit starts replaying from the first unrecorded entry. That happens whenever
someone applies migration SQL by hand against prod without writing the journal row, and it is
silent until the next `db:migrate`. Diagnose by comparing, not guessing: the recorded hash is
`sha256(<the .sql file's contents>)` and `created_at` is the `when` field from
`drizzle/meta/_journal.json` (see `drizzle-orm/migrator.js`, 30 lines). Fix is to verify each
unrecorded migration's objects really exist and then backfill its row — never to hand-apply the
next one too, which is how the hole gets deeper. Prod was 25 recorded against 31 applied on
2026-08-10.

**Widening a shared Zod schema breaks the optimistic-update objects in three apps at
once.** Adding one required field to `TaskSchema`/`ProjectSchema` compiles everywhere except
`hooks/useTasks.ts`, `hooks/useProjects.ts` and `utils/helpers.ts` in *each* of `apps/mobile`
and `apps/web`, which hand-build a full literal for the optimistic row (`userId: 'temp-user'`,
and web's `INBOX_PROJECT`). The error names the missing property but points at the client,
not at the schema you changed. Grep `temp-user` and `INBOX_PROJECT` after any schema
widening.

**A driver branch in `createDb` silently collapses drizzle's row inference everywhere.**
Returning either a neon-http or a node-postgres drizzle instance makes TypeScript infer the
union, `db.select()` starts yielding `any`, and ~40 `implicitly has an 'any' type` errors
appear in `connections.ts`, `conversations.ts` and friends — files you never touched, which
reads as an unrelated regression. Pin the return type to `NeonHttpDatabase<typeof schema>`
and cast the other branch. Also note `packages/db` is `"type": "module"`, so a bare `require`
for the conditional load typechecks (via `@types/node`) and is `undefined` at runtime — use
`createRequire(import.meta.url)`.

**The Lucid room defaults to the hosted API (`api.lucidity.build`; `api.lucidity.my` reaches the same process and relay), independently of the build's API host.** The Mac's
daemon dials prod unconditionally, so if the phone's room socket follows the build instead,
the two land in different rooms and Lucid goes "Your computer is offline". `roomFollowsEnv`
looked like dead config and was removed once; it wasn't. Consequence to accept, not fix: on
a dev build REST points at the local API while the socket points at prod, so a
server-pushed frame (a live DM) is emitted by the local API into a relay the phone isn't
listening to. To exercise live push, make both ends agree — point `EXPO_PUBLIC_API_URL` at
prod, or explicitly set `EXPO_PUBLIC_ROOM_API_URL` in a development bundle and point an
isolated development daemon at that same relay. Release bundles ignore this override.
Do not connect acceptance fixtures to the user's active computer room.

**The REST API host is build-time only.** There is no runtime environment picker any more
(no Development/Production toggle, no editable dev URL, no Developer Mode). `.env` decides.

**`@expo/ui`'s `Image` takes no remote URL** — only `systemName`, `assetName`, or `uiImage`
(a local `file://`). That does NOT mean remote images are impossible: use
`hooks/useRemoteImageUri`, which caches the URL to a local file via `expo-asset`. Two
separate sessions concluded remote avatars were unsupported because the types say nothing
about URLs. Also note a `uiImage` PNG loads in ORIGINAL rendering mode, so `color` /
`foregroundStyle` are no-ops on it (they only tint template SF Symbols).

**A `Menu` row's icon is sized by the ASSET, not by the `frame` you put on it.** UIKit builds a menu
row from an image+title pair and draws that image at its own icon size, so a `frame({ width: 14 })`
on an `@expo/ui` `Image` inside a `Menu`'s `Button` label is decoration — the octocat on the Code
screen's Repository row came back at roughly 25pt, and the constant naming its size said 14. Read
the failure the right way round: it renders *larger* than the SF Symbols in the same menu, and a
frame that was being honored could only make it smaller, so the mismatch is scale-free and needs no
pixel measuring — which matters, because the obvious fix (lower the constant) is a no-op and looks
like the change didn't take. The only lever that survives UIKit's rescale is transparent margin
baked into the PNG, which is why `components/native/GitHubMark.tsx` ships padded copies of its two
glyphs. Tune that padding against MEASURED INK — crop to the alpha bounding box first — never
against the file's dimensions: `github-mark.png` turned out to carry 12px of margin of its own, so
centring the 120px file on a 192px canvas was 50% ink while the constant said 62.5%, and the octocat
came back a third smaller than the octicon beside it whose 68.2% was real. Ink is also why the two
ratios aren't equal (56.8% filled mark, 59.9% stroked octicon): a silhouette reads heavier than a
stroke at a matched box. Same mechanism is why a `uiImage` row can't tint or dim with its row's
state — a row that ever disables wants a template SF Symbol, not artwork. And the flattening is not
just layout: `bold()` on a menu row's symbol changes NOTHING on a device either (verified), so a
symbol's weight is no more reachable than its size and `font` / `imageScale` are not worth trying.
A menu row's icon is the asset you hand it or the symbol name you pick — nothing else.

**An `@expo/ui` component mounted in a React Native tree red-screens the whole app.**
"A SwiftUI view "TextView" (tag: N) is being mounted inside a standard UIView. Double check
that in JSX you have wrapped your component with `<Host>`" — thrown from
`SwiftUIVirtualViewObjCDev didMoveToSuperview`, which names no file of yours. The trap is
that shared components don't advertise which world they belong to: `components/native/Monogram`
is SwiftUI, so dropping an avatar into a `FlatList` row takes the app down. Wrapping each one
in its own `Host` "works" and means a SwiftUI host per list row; the RN twin
(`components/native/RNMonogram`) is the actual answer, sharing `colorFor`/`initialsFor` so a
person stays the same colour on both kinds of screen. Worst part of the timing: an empty list
renders fine, so this only appears once there is one row of real data.

**A translucent header will hide the top of a scroll view.** With `LARGE_TITLE_SCREEN_OPTIONS`,
a `FlatList` that lays content out from the top puts its first row at roughly `y=66` —
behind the nav bar, invisible, and indistinguishable from "no data". Symptom: the list looks
empty while the query is `status: 'success'`. For a chat, anchor to the bottom
(`contentContainerStyle: { flexGrow: 1, justifyContent: 'flex-end' }`). Do **not** reach for
`contentInsetAdjustmentBehavior="automatic"` alongside `flexGrow: 1` — it adds a header-sized
inset that makes content taller than the viewport while the offset stays at the top, so
everything but the first row drops below the fold (and one test message won't reveal it).

**An RN `<View>` wrapping the `Host` silently breaks the native large-title collapse.**
react-native-screens drives `headerLargeTitle` by finding a scroll view in the screen's view
hierarchy; interpose a `<View style={{flex:1}}>` between the screen and an `@expo/ui` `Host`
and it never finds the SwiftUI `UIScrollView`, so the title sits frozen while rows slide
underneath. That is the real cause of #190 — it was diagnosed as a UIKit limitation
(expo/expo#40717) and worked around with `LargeTitleRow`, but `app/settings.tsx` never had
the bug because it renders `Host` as the screen's root. **Fix is to delete the wrapper, not
to rebuild the title.** The workaround costs layout too: a heading rendered as a list row
sits below the List's top inset *and* above a full section gap, measuring 142pt from nav bar
to first content against the native 64pt (iPhone 17 Pro). One caveat — iOS still won't draw
the *small* inline title in this arrangement, so keep `useCollapsingTitle`'s `headerTitle`
for that half. `app/journal/*` is the migrated example; six screens still use `LargeTitleRow`.

**The large title and the scroll-edge fade are two different mechanisms — don't infer one from
the other.** The gotcha above is real for the *large title*: react-native-screens finds the scroll
view by walking `subviews[0]` from the screen's root
(`ios/helpers/scroll-view/RNSScrollViewFinder.mm` — it is literally a `while` loop on
`subviews[0]`), so anything ahead of the `Host` ends the walk. But the **fade** over content
passing under the bar is drawn by the SwiftUI scroll view itself on iOS 26. It needs nothing from
react-native-screens, survives any number of RN `<View>` wrappers, and doesn't care what the nav
bar's appearance is. The Code screens carried a hand-rolled `HeaderBlurFade` (masked `BlurView`)
on the theory that the native effect couldn't reach a SwiftUI scroll — it was stacking a second
blur on top of a fade iOS was already drawing. Deleted. **How to tell them apart:** the large
title is a frame check (`idb ui describe-all` before/after a scroll); the fade is a pixel check
(crop the top band of two screenshots and diff them — see below).

**`sips -c H W` crops from the CENTRE, not the top left.** So "crop the top 700 rows and compare"
silently compares the middle of the screen instead, and two screenshots that differ only near the
nav bar come out byte-identical — which reads as "my change had no effect" and is how one session
nearly concluded a component was dead code. Use `ffmpeg -i in.png -vf "crop=W:H:X:Y" out.png`,
which takes an explicit offset, and diff numerically rather than by eye:
`ffmpeg -i a.png -i b.png -lavfi "blend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" -f null -`.

**Killing the API on :3001 does NOT free it, and the app can go on running a bundle whose API
host you already changed.** Two separate traps that stack into one symptom: the screens render
"Couldn't load" (or the wrong numbers) while curl against the API you just started answers
perfectly. Both bit hard on 2026-08-25 testing #310 against a worker's worktree.

First, `pnpm dev:api` runs under `tsx watch`, and the watcher is a *supervisor*. Kill the pid
holding :3001 and it respawns the child within a second or two, from **whichever checkout that
supervisor belongs to**. So `lsof -ti :3001 | xargs kill` looks like it worked, the port comes
back, and you carry on testing the other worktree's build. The tell is a number that disagrees
with the branch you think you're running: `?open=true` came back `total 632` (the unfiltered
count) because the answering API was main's, which has no `open` filter and ignores it. Kill
`pkill -f "tsx/dist/cli.mjs watch"` first, then the port, then confirm `lsof -ti :3001 | wc -l`
is 0 and *stays* 0 for a few seconds before starting yours. Confirm the owner too:
`lsof -p <pid> | awk '$4=="cwd"'` names the checkout.

Second, the dev client will keep executing a bundle it already has across `simctl terminate` +
`launch`. Editing `.env` and restarting Metro with `--clear` genuinely rebuilds it (curl the
served bundle and the new host is right there), and the app still dials the old one. Three
`.env` values and four relaunches went by before that was visible, because every check was of
the *served* bundle rather than the *running* one. Ask the simulator instead, which names the
port outright:

    xcrun simctl spawn <udid> log show --last 60s --predicate 'process == "Lucidity"' \
      | grep -iE "Hostname#.*:[0-9]+|Connection refused"

That printed `Hostname#…:3099` against an API on 3001, which is the whole answer. `Connection
refused` (rather than a timeout) means nothing is listening where it's dialling. It is not a
local-network-privacy denial, so don't go resetting TCC. Fastest fix is usually to move the
server to the port the app is asking for rather than to keep fighting the bundle.

**`Constants.expoConfig` on an Android debug build comes from the APK, NOT from Metro — so it
drifts from the JS running beside it.** Symptom: every screen sits on a spinner, the accessibility
tree is empty, and it reads as slow queries or a broken render, while `curl` against the API
answers instantly. The app was dialling `mac-mini.local:3001` (mDNS, which the emulator cannot
resolve) an hour after `.env.local` had repointed it at `localhost:3001`. There is no
expo-dev-launcher in this build, so there is no manifest to read at runtime: `expo-constants`
falls back to the `app.config` asset baked in at NATIVE build time, and only another
`expo run:android` replaces it. `EXPO_PUBLIC_*` is the opposite — babel inlines it into the bundle
on every Metro serve. So the two halves of the same config disagree, and the JS half is the one
that is right. Check them against each other rather than trusting either: the manifest is
`curl -s -H 'expo-platform: android' http://localhost:8081/ | grep -o '"apiUrl":"[^"]*"'`, the
bundle is a `grep` for the host in `launchAsset.url` fetched from that manifest. `stores/envStore.ts`
now prefers `process.env.EXPO_PUBLIC_API_URL` and keeps `extra.apiUrl` as the fallback; in a
release build one build bakes both, so they agree there.

**A second workspace's Metro on :8081 will serve your simulator its bundle, not yours.** Same trap
as the API on :3001, one layer down: `expo run:ios` in another worktree owns :8081, your
`expo start --port 8082` sits idle, and the app keeps loading the *other* checkout's JS — so your
edits appear to do nothing and every screenshot is of someone else's build. Symptom to watch for:
your Metro log shows no bundle requests at all while the app is plainly running. The dev-client
deep link (`lucidity://expo-development-client/?url=…`) does **not** override it on a build without
expo-dev-launcher. What does work is the RN launch argument:
`xcrun simctl launch <udid> com.lucidity.app.dev -RCT_jsLocation 127.0.0.1:8082`. Confirm by watching
your own Metro log for the bundle before trusting a single screenshot. Note `expo run:ios` itself
re-points you at :8081 the moment it finishes — it auto-opens
`com.lucidity.app.dev://expo-development-client/?url=http%3A%2F%2F<lan-ip>%3A8081` regardless of what
you're running, so after every build you have to terminate and relaunch with `-RCT_jsLocation`. And
you can't head that off with `expo run:ios --port 8082`: `--port` and `--no-bundler` are mutually
exclusive, and `--no-bundler` is what you want anyway when Metro is already up. And
`-RCT_jsLocation` lasts ONE launch, on a phone as much as a simulator
(`xcrun devicectl device process launch … com.lucidity.app.dev -- -RCT_jsLocation <ip>:8082`): the
moment someone kills the app and opens it from the home screen it loads from :8081 again, which
on 2026-09-25 was another checkout's Metro, so "your changes are gone" came back three times.
When a phone has to stay on your branch, serve your Metro on :8081 itself. Related: a fresh checkout
needs `pnpm --filter @lucidity/shared --filter @lucidity/db build` before Metro can resolve
`@lucidity/shared` — `pnpm install` alone leaves `dist/` missing and the bundle fails.

**The owner's phone dev build loads whichever Metro holds port 8081, and agents start theirs there.**
A Debug build with no expo-dev-launcher looks for its bundle at the Mac's IP (baked into the app as
`ip.txt`) on the port compiled into React, `RCT_METRO_PORT` = 8081. RN 0.86 ships React precompiled,
so `expo run:ios --port` can't move it. On 2026-09-25 the Metro serving the owner's iPhone went away
and within seconds another workspace's agent had its own Metro on 8081, pointed at its own API on
:3099: the next reload would have put another branch's code on the owner's phone, calling an API
that rejects its live Clerk token. Nothing on the phone says which Metro it loaded. The owner's
phone therefore uses **8090**. Run `pnpm phone:dev` from the main checkout: it starts Metro on 8090
and the local API on 3001 if they aren't up, refuses if another checkout holds either port or the
phone is locked, and launches the app with `-RCT_jsLocation <mac-name>.local:8090`. If you launch by
hand, the `--` before that flag matters; without it devicectl takes the flag as its own and prints usage. A launch argument
lasts one launch; Dev Menu → Configure Bundler stores the same host:port on the phone so home-screen
launches keep it. Agents: leave 8090 alone, and never stop a Metro you didn't start.

**Address the Mac by NAME (`mac-mini.local`), never by IP.** Symptom: the owner's dev build shows
"can't find Metro" on a morning when nothing changed. The Mac's address comes from DHCP and moved
from 192.168.1.6 to 192.168.1.10 on 2026-10-11, and the app had been pinned to the old one. React
Native pushes you toward the IP (it bakes the build machine's into the app as `ip.txt`), and this
file and the saved build recipe both said `<mac-ip>`, so every session repeated it. `scripts/phone-dev.sh`
derives the name with `scutil --get LocalHostName`; use it, and write the name in anything you
document. A name STORED on the phone works for home-screen launches too: the owner opened the app
that way on 2026-10-12 and it loaded with no relaunch. One earlier launch that day did fail, and an
earlier version of this note read that as the stored name being unreliable. React Native checks a
stored address once at startup with a `GET /status` and falls back to `ip.txt` on port 8081 if
that fails, so a Metro that is down or still starting at that moment gives the same "can't find
Metro". Check `pnpm phone:dev --status` before suspecting the name. There is no screen in the app
for entering an address. Do not launch the app on the owner's phone while they are using it: check
the lock state and ask.

**Fast Refresh goes silent when the file has a syntax error, and the app keeps showing the last
good bundle.** So a screenshot taken after a broken edit is a screenshot of the code *before* it —
identical-looking screenshots across three different edits is the tell, not a sign the edits didn't
matter. Metro logs the `SyntaxError` and otherwise says nothing on screen. `grep -c SyntaxError`
your Metro log before comparing any two shots, and prefer a full relaunch over trusting a refresh.

**`padding` on a `List` resizes the List, and its background stops filling the screen.** It
insets the *frame*, not the content, so the grouped background shrinks with it and the bare
screen shows through as a border down the sides and under the content — reported as "a bar
that looks weird", which points nowhere near the modifier that caused it. It only shows up
where the list doesn't cover the whole screen, so a long list hides it. `padding` on a
`Section` is no good either: that inflates the section's rows (a 71pt row became 83pt)
rather than adding space above it. To put air above a section use
`listSectionMargins({ length: N, edges: 'top' })`.

**A one-pixel black line across a grouped List is a fractional row height, not a render glitch.**
Symptom: in a column of two-line rows (title plus a 13pt subtitle), a few dividers run the full
width of the card instead of starting at the text, and cropping shows a single black row of pixels.
It moves when content above it changes, and it disappears on some relaunches, which is how a
session on 2026-09-26 wrote it off as a hot-reload artifact on the computer screen. It isn't. DM
Sans line heights make a two-line row's natural height a fraction of a pixel, so the seam lands
wherever the running total rounds over a pixel boundary. Changing the row spacing only moves it,
and removing the Button wrapper changes nothing. Fix is a whole-point minimum a little above the
natural height (`frame({ minHeight: 44 })` on the row's HStack, see
`components/automations/nativeRows.tsx`). To check for it, scan a narrow crop of the left gutter for
a black row between two card-grey rows rather than trusting your eye; the `ffmpeg ... rawvideo`
recipe below works.

**`headerLargeTitle: false` is required when a screen draws its own `LargeTitleRow`.** Omit
it and the title renders twice — once natively, once in the list.

**Nested `onTapGesture` does not reliably win in SwiftUI.** A tappable child inside a
tappable row (e.g. "tap the avatar for the profile, the rest of the row for the chat") loses
to the parent every time. Give a row one destination.

**Lint catches a class of bug `tsc` cannot.** The React Compiler rejects a `useCallback`/
`useMemo` whose dependency is an optional member expression (`person?.handle`) that the body
then dereferences (`person.handle`) — reported as `Compilation Skipped: Existing memoization
could not be preserved`, an *error*. Hoist to a plain binding first. `pnpm check-types` is
clean through all of these, so run `pnpm lint` before committing mobile work.

**`idb ui tap` does NOT flip a SwiftUI `Toggle` — swipe it instead.** The tap is accepted,
nothing happens, and the switch's `AXValue` reads `1` whatever state it's in, so both the
screenshot and the accessibility tree say "still on" and it looks like `onIsOnChange` was
never wired up. `idb ui swipe <x> <y> <x+30> <y>` across the switch flips it every time.
Cost an hour of chasing a controlled-component bug that didn't exist. Assert on the pixel,
not `AXValue`: crop the switch and sample it (`6da37b`-ish green is on, `78787a` grey is
off) with the `ffmpeg … scale=1:1 … rawvideo` recipe below.

**Verify UI by reading the accessibility tree, not just screenshots.** `idb ui describe-all`
gives element frames, which is how the y=66-behind-the-header bug was actually found.
`idb ui tap` takes **point** coordinates (402×874 on an iPhone 17 Pro) while screenshots are
**pixels** (1206×2622) — divide by the 3× scale or every tap silently lands off-screen and
looks like a dead button. `idb` also needs `idb_companion --udid <udid>` running, or taps
no-op with no error. The `ios-simulator` MCP wraps the same CLI, so if `idb` itself isn't
installed its `ui_*` tools fail with `spawn idb ENOENT`; `python3 -m pip install --user fb-idb`
puts it in `~/Library/Python/3.9/bin`, which is not on PATH.

**But `LucidTabBar` is invisible to that tree — it has no accessibility elements at all.** Every
control in it (the capsule, all five pill slots) is a bare `Animated.View`/`View` carrying
`accessibilityRole` + `accessibilityLabel` but no `accessible`, and RN only promotes a View to an
a11y element when `accessible` is set. So `idb ui describe-all` on a tab screen returns the nav bar,
the SwiftUI fabs and the composer, and simply omits the entire bar — which reads as "the bar didn't
render" rather than "the bar isn't exposed". Verify it by **pixel** instead: crop the capsule
(centre ≈ point 358,824 on an iPhone 17 Pro → px 1074,2472) and sample the colour —
`ffmpeg -i shot.png -vf "crop=20:20:1064:2462,scale=1:1" -f rawvideo -pix_fmt rgb24 - | xxd -p`
prints one hex triple, which is an exact assertion (`ff3b30` = the stop state, `c1c1c1` = the Lucid
mark) rather than an eyeball. Taps still work fine — hit-testing doesn't need a11y. This is also a
real VoiceOver gap, not just a testing one.

**A shell `EXPO_PUBLIC_*` override does NOT beat the root `.env` under `expo start`.**
`EXPO_PUBLIC_API_URL=http://host:3099 pnpm dev:mobile` looks like it works — Metro starts,
the bundle builds, the app runs — and the bundle still contains whatever `.env` says. Symptom
is a screen that renders perfectly with no data and no error, because the app is talking to an
API host that isn't listening; it reads as "the query returned nothing". Expo logs
`injecting env (8) from ../../.env` and that wins. To check rather than assume, grep the served
bundle: `curl -s 'http://localhost:8081/<entry>.bundle?platform=ios&dev=true' | grep -o 'host:30[0-9][0-9]'`.
The fix is to run the API on the port `.env` already names, which also means the port-3001
warning above applies — verify a route you just added answers before trusting any result.

**Port 3001 may belong to another workspace.** A stale API from a different checkout answers
200 and 404s your new routes, so you silently test the wrong build. Run yours on another
port and confirm a new route responds before trusting any result.

**A Lucidity worktree has ten ports of its own; use them instead of 3001 and 8081.** The daemon
gives every worktree a block and exports its first port as `LUCIDITY_PORT` to the agent's shell,
the setup command and the archive command (4100, 4110, and so on; the Code screen's main session
has none and keeps the defaults). `pnpm dev:api` reads it already, so in a worktree the API comes
up on `$LUCIDITY_PORT` with nothing passed. Metro does not: start it with
`expo start --port $((LUCIDITY_PORT + 1))`, and remember the bundle's API host still comes from the
worktree's `.env` (see the `EXPO_PUBLIC_*` gotcha above), so set `EXPO_PUBLIC_API_URL` there to the
same port. Conductor workspaces are not Lucidity worktrees and get no block.

**Design mockups live in `.claude/design/` and are tracked.** The rest of `.claude` is
per-user scratch and ignored. A mockup that stays untracked is invisible to every other
worktree — that already caused two screens to be built from guesswork.

**Write handoff docs to the MAIN worktree's `.claude/`, never the one you're standing in.**
Conductor worktrees are disposable, and archiving one deletes the directory — which takes
every gitignored file with it. `~/conductor/archived-contexts/<workspace>/` preserves only
Conductor's own `.context/` (a `todos.md` plus attachments), *not* `.claude/`. That is how
`HANDOFF-m10-journal.md` was lost: written in a worktree, referenced by name from six
Lucidity tasks as "full context for a fresh session", gone when the workspace was archived,
and unrecoverable. Handoffs stay gitignored — they hold throwaway scripts' output and
sometimes prod credentials, so tracking them is not the fix. Resolve the destination rather
than hardcoding a path, since it differs per machine:

    git worktree list --porcelain | head -1 | cut -d' ' -f2-

Read from there too — a handoff you can't find in the worktree you're in is probably sitting
in the main checkout. And prefer the Lucidity task/milestone comment for anything a single
task owns: that is the copy which survived this incident intact, while the doc did not.

**Turbo's cache is ALREADY shared across every worktree, and it is the ABSENCE of `cacheDir`
that does it.** Turborepo detects a linked worktree and redirects the cache to the *main*
worktree's `.turbo/cache`, so a task built in one Conductor workspace is a cache hit in the
next — a fresh worktree's `pnpm check-types` can come back `FULL TURBO` in ~280ms having built
nothing. Setting an explicit `cacheDir` in `turbo.json` **disables** that and gives every
worktree its own cache, so the obvious-looking "let's configure where the cache lives"
optimisation silently makes every new worktree slower and nothing reports it. The tell that
sharing is live: the replayed logs name a *different* workspace than the one you're standing in
(`@lucidity/notes:build: ... /lucidity/skopje/packages/notes`). It only holds while the hashes
match — `build` declares `inputs: ["$TURBO_DEFAULT$", ".env*"]`, so a root `.env` that drifts
between worktrees busts every entry, and `.env` is gitignored so nothing keeps them in step for
you. Related: a fresh worktree still needs `pnpm install` (~14s, the pnpm store is global and
hardlinked) before any of this is reachable.

**In React Native, `color: undefined` on `<Text>` is flat BLACK, not the adaptive label
colour.** So `color: mine ? '#fff' : undefined` gave dark-on-dark chat bubbles that were
unreadable in dark mode — and perfect in light mode, which is why it shipped. Name a colour
on every branch (`COLORS[scheme].foreground`). Same trap for any translucent fill: a
`rgba(120,120,128,0.20)` surface that reads fine on white nearly vanishes on near-black, so
check both schemes before believing a surface works. `xcrun simctl ui <udid> appearance dark`
flips the simulator.

**A failed fetch must not render as an empty state.** `data ?? []` turns an error into "you
have nothing", which sent one session hunting a phantom server bug. Surface the error.

**A Drizzle `sql<Date>` aggregate is a lie, and it shifts timezones.** ``sql<Date |
null>`min(${table.someTimestamp})` `` compiles clean, reads clean, and returns the string
`"2026-07-20 07:00:00"` at runtime — an aggregate bypasses the column's type mapping, so
the annotation is decoration, not a cast. The damage lands downstream: `new
Date("2026-07-20 07:00:00")` (space-separated, no `Z`) parses as **local** time, so every
timestamp silently shifts by the reader's offset. That only misbehaves for readers outside
UTC, and it reads as a data bug rather than a serialisation one. Format in SQL instead:
`to_char(min(...), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`. Plain column selects are unaffected —
this is only aggregates and raw fragments.

**A helper called from a Reanimated worklet red-screens unless it says `'worklet'` itself —
and a library written for Reanimated 3 will be missing them.** Symptom is
`[Worklets] Tried to synchronously call a Remote Function. Called "<name>" on the UI Runtime`,
thrown from inside `useDerivedValue`, pointing at a file you didn't write. It is not a version
mismatch and not a build problem: worklets 0.10 (our Reanimated 4) refuses the cross-runtime
call that 3.x tolerated, so any dependency whose peer range says `>=3.0.0` may compile, install,
typecheck and lint perfectly and then die on first render. `vendor/border-beam-native` had
exactly one such helper (`padTo`) out of a dozen that were correctly annotated — see its README
for the patch. When vendoring animation code, grep the worklet bodies for every function they
call before believing a green typecheck.

**The tab bar's overflow menu is sized by THREE things, and two of them are silent when
they drift.** `MENU_ITEMS` in `components/tabbar/MenuPanel.tsx` looks like plain data, but
each row also needs a hand-declared `useSharedValue` (hooks can't be called in a loop, so
this can't be automatic), and the panel's height comes from a separate arithmetic in
`constants.ts`. Miss the shared value and the row renders `undefined.get()`, taking down the
whole app with a red screen pointing at an animation file nowhere near the line you edited.
Miss the height and there's *no error at all* — the row draws outside the glass panel,
underneath the bar, and reads as a rendering bug. `MENU_ITEM_COUNT` had already drifted to 4
against 5 real rows before anyone noticed. Both are now runtime: the shared values are
over-provisioned to `MAX_MENU_ITEMS` with a `__DEV__` warning, and `menuHeight(n)` is a
function. Still keep `MENU_ITEMS` and `LucidTabBar`'s `OVERFLOW_ICONS` in step (drift there
only costs a missing morph, never a crash).

**A rejected write can still leave a row behind.** Anything that find-or-creates a parent
*before* validating the child leaks empty parents: a journal POST rejected with 409 had
already created the day, so a client replaying ids it didn't own could litter someone's
timeline with days they never wrote. Settle the child's identity first, then touch the
parent. Invisible until you assert on a second user's list being empty.

**Most of a `buttonStyle('plain')` row is dead to touch.** A SwiftUI Button hit-tests
where its label actually *draws*, not over the label's frame — so a `<Button><HStack>icon
· label · Spacer · chevron</HStack></Button>` responds on the icon and the text and
ignores the wide gap the `Spacer` opens up, which is most of the row. Symptom: the row
looks right, the accessibility frame reports the full width (`Button: 'Edit Profile'
@(16,414,370x52)`), and taps in the middle silently do nothing. A centred label has the
mirror-image problem — only the word itself is live, so a full-width "Save" is a ~40pt
target in a 370pt row. Fix is one modifier on the inner stack:
`contentShape(shapes.rectangle())`. Verified both directions on the simulator, before and
after. Note `frame({ maxWidth: Infinity })` does NOT do this — a frame is layout, not hit
testing. Also: `disabled` is a **modifier**, not a Button prop (`<Button disabled>` is a
type error, and would have been a no-op).

**`Stack.Protected` decides whether a route EXISTS, not which one you land on — and a
`<Redirect>` in the ROOT layout points at nothing.** Both fail the same way: a blank screen
with no error. Gating a first-run screen with `<Stack.Protected guard={!hasOnboarded}>` makes
it reachable and never shows it, because expo-router still picks the initial route the usual
way. The obvious fix — returning `<Redirect href="/welcome" />` early from the root layout —
is worse: that `return` happens *before* the layout's `<Stack>` renders, so the route it names
does not exist yet and you land on black. The redirect has to live inside the navigator, i.e.
in the layout of the group you're redirecting *away* from (`app/(tabs)/_layout.tsx`), where
the sibling route is real.

**Signing in does not NAVIGATE, so any screen you were on when you signed in is gone.**
Clerk flips `isSignedIn`, the root layout's `Stack.Protected` rebuilds the tree, and whatever
you were looking at is simply no longer a route — there is no transition to hook and nothing
in the router to go "back" to. It reads as a bug in the screen you left. Anything that has to
survive that (an invite token, a shared link, a deferred action) has to be parked outside the
navigator and picked up on the other side; `stores/pendingInviteStore.ts` is the worked
example, and the pickup belongs in `app/(tabs)/_layout.tsx` next to the onboarding redirect
for the reason above it. Same applies doubly to sign-UP, which leaves the app entirely for an
email code, so the state must be persisted rather than merely in memory.

**Typed routes reject a template literal, even a correct one.** ``router.push(`/(auth)/${mode}`)``
fails `check-types` with a wall of 200-odd literal union members, because expo-router's
generated `Href` is a union of exact strings and a template type is not assignable to it. It
reads as "this route doesn't exist" when the route is fine. Use the object form —
`router.push({ pathname: '/(auth)/sign-in', params })` — and branch on the pathname rather
than interpolating it.

**A static route segment silently shadows its dynamic sibling.** `/profile/[handle]` means
`app/profile/edit.tsx` makes `@edit` unreachable forever — the static file wins. That's why
`HANDLE_RESERVED` in `packages/shared/src/constants.ts` exists and why it lists route words
(`edit`, `settings`, `p`, …). Before adding a file under a directory that has a `[param]`
route, either reserve the word or nest one level deeper (`profile/edit/handle.tsx` is three
segments and cannot collide).

**A bare href to a screen that lives in ANOTHER tab switches tabs instead of pushing, so there
is no back button.** Symptom is a missing back chevron, which reads as a header-options problem
— the screen must be unregistered in the root `Stack`, or someone set `headerBackVisible:
false`. Neither is involved: `router.push('/projects')` from the Tasks screen resolves to
`(tabs)/(projects)/projects.tsx`, and pushing a route that belongs to a different tab is a tab
switch, which has nothing to go back to. Projects holds no slot on the bar either, so the only
way out was the overflow chevron. Nothing catches it — the href is a real route, and typed
routes don't help because `JumpRow` casts `d.href` on the way to `router.push`. The
`(dashboard)` pair fail the same way with a *worse* tell: `/today` and `/milestones` do get a
back button once you're on the Dashboard tab, so from Tasks you land somewhere that looks fine
and sends you to the wrong place. Fix is a copy of the screen in the *calling* stack —
expo-router shared routes, i.e. a one-line `export { default } from '../(other)/screen'` — and
a group-qualified href (`/(tabs)/(search)/projects`). Duplicate paths across groups are fine:
`checkForDuplicatedConfigs` compares patterns *including* the group segments, so the two are
distinct and the bare path still resolves to the original. Rule of thumb: a hub screen's jump
targets have to live in that hub's own stack, which is exactly why the Dashboard's copies of
Today and Milestones sit in `(dashboard)`.

**`navigation.navigate(tabName)` on the tab that is ALREADY focused is a silent no-op — it does
not pop that tab's nested stack.** Symptom: tap Today, then tap the Dash slot, and nothing
happens, ever. It reads as *intermittent* because the header back chevron and the swipe-back
still work, so you only meet it when you reach for the tab bar. Today/Milestones/Notes are
*pushed inside* the `(dashboard)` stack rather than being tabs of their own, so standing on one
still leaves `(dashboard)` focused and the "go to Dashboard" press has nowhere to go. A stock
`BottomTabBar` branches here and pops; our hand-rolled `LucidTabBar` didn't. Fix is to dispatch
`{ type: 'POP_TO_TOP', target: route.state.key }` when the pressed tab is the focused one —
written out longhand because expo-router re-exports `StackRouter` but **not** `StackActions`
(`expo-router/react-navigation` is only `native` + `elements`; `StackActions` sits under the
unexported `routers` subpath). Always pass `target`, or the action bubbles up and pops the root.
Related: a menu of destinations must not `router.push`. Pushing the route you're already on, or
hopping A→B→A, stacks duplicates, so back then needs as many presses as you made hops — which
reads as a dead button. `router.navigate` pops to an existing entry instead.

**A full-screen dismiss backdrop is invisible until it eats a touch.** `LucidTabBar` grows to
`BACKDROP_HEIGHT` (the whole screen) and mounts a `Pressable` over everything whenever
`isMenuOpen`. Any path that navigates without also clearing that state leaves the app rendering
perfectly and responding to nothing. The old voice overlay's `Modal` failed the same way (removed
on 2026-09-26, when the Lucid pill replaced it). Two ways in here: the pill's pan committed a tab without
calling `closeMenu`, and `toggleMenu` decided open-vs-closed by reading `menuProgress.get()`, a
**spring in flight** — two toggles landing inside one animation both saw the stale value and
both re-opened. Keep a separate shared value for where the animation is *heading* and never
branch on the animated one; that one is for drawing only.

**A config plugin that adds to `AppTheme` matches on the PARENT too, and a mismatch silently
appends a second theme.** `@expo/config-plugins`' `getAppThemeLightNoActionBarGroup()` returns
`{name: 'AppTheme', parent: 'Theme.AppCompat.Light.NoActionBar'}`, this app's generated theme is
`Theme.AppCompat.DayNight.NoActionBar`, and `assignStylesValue` treats a non-match as "not there
yet" and writes a whole new `<style name="AppTheme">`. Nothing complains at prebuild — the file
is written, `expo config` is happy, and the duplicate looks plausible if you read it. It dies
**nine minutes into the Gradle build** at `:app:mergeDebugResources` with `Found item
Style/AppTheme more than one time`, which names `styles.xml` and not the plugin that wrote it, and
`styles.xml` is gitignored generated output so there is no diff to look at. Use
`getAppThemeGroup()`, which matches by name alone. `plugins/withAndroidAccent.js` is the worked
example. Generalise: after adding any `withAndroidStyles`/`withAndroidColors` plugin, `cat` the
generated file before starting a build — the whole cost here is finding out late.

**A config plugin's `require` is NOT covered by the CLI's own dependencies — and the failure
surfaces as an unrelated pod's build script dying.** `plugins/withFreeTeamSigning.js` has always
done `require('@expo/config-plugins')` while `@lucidity/mobile` never declared it; under pnpm it
happened to resolve from a hoisted copy. Removing an unrelated dependency (`whisper.rn`) re-linked
the store, the hoisted copy vanished, and the next build failed in **`EXConstants`** with
`PhaseScriptExecution ... Generate app.config for prebuilt Constants.manifest`. Nothing in that
message names the plugin, and `npx expo config` still succeeds from the shell — only the build
script's require stack is strict. The real error (`Cannot find module '@expo/config-plugins'`,
`code: 'INVALID_PLUGIN_IMPORT'`) is buried ~95k lines into the xcodebuild log. Any package a file
in `plugins/` requires must be an explicit devDependency, or an unrelated `pnpm remove` will break
the iOS build months later.

**A pod that depends on an arm64-only pod must repeat its arch settings — CocoaPods does not
inherit them.** FluidAudio ships arm64 only and sets `EXCLUDED_ARCHS[sdk=iphonesimulator*]`; our
`ParakeetStt.podspec` didn't, so it tried to build an x86_64 simulator slice and failed with
`could not find module 'FluidAudio' for target 'x86_64-apple-ios-simulator'; found:
arm64-apple-ios-simulator`. That reads like a broken import, not an architecture mismatch. Device
builds are arm64 and never see it, so it only bites in the simulator — and `-destination
'generic/platform=iOS Simulator'` builds every arch, so CI hits it while a local run on a booted
arm64 sim may not. Mirror `ARCHS`/`EXCLUDED_ARCHS` into the dependent pod's `pod_target_xcconfig`.
Related: `pod install` now warns that FluidAudio and react-native-executorch disagree on
`EXCLUDED_ARCHS[sdk=iphonesimulator*]`, so the app target never gets a merged value — it relies on
`ARCHS[sdk=iphonesimulator*] = arm64` instead. Intel Macs cannot run this app in the simulator.

**`ld: framework 'React' not found` means RN's PREBUILT artifact is half-installed, and the
recovery has an order you cannot get wrong.** RN 0.86 links React Native core as a prebuilt
`React.xcframework` downloaded per configuration. When that download is incomplete the state is
self-perpetuating, and it presents as four different bugs in sequence — this cost six device
builds on 2026-08-10.

The trigger: `ios/Pods/ReactNativeCore-artifacts/` held only
`reactnative-core-0.86.0-release.tar.gz`. There was no `-debug.tar.gz`, so the
`[RNCore] Replace React Native Core` phase moved the Release framework's contents aside, failed
to extract Debug, and left a `React.framework` holding `Headers/`, `Info.plist` and `Modules/`
with **no binary**. Everything downstream follows from that:

- The link fails with `framework 'React' not found` even though the directory is right there —
  a framework without its binary is not a framework.
- **`replace-rncore-version.js` will not repair it.** It skips when
  `React-Core-prebuilt/.last_build_configuration` equals the configuration being built, *and*
  skips when that file is **absent** on a Debug build ("no previous build detected, but Debug…
  no need to replace"). So the broken tree survives any number of rebuilds, and `pod install`
  doesn't touch it either.
- Once the binary is restored the link succeeds and the app then dies **at launch** with
  `DYLD, Library missing: Library not loaded: @rpath/React.framework/React`. That is a
  *different* failure: `pod install` decides static-vs-dynamic by inspecting the xcframework, so
  a run made while the binary was missing classified the pod static and omitted `React.framework`
  from `Pods-Lucidity-frameworks.sh`. Nothing was copying it into the bundle.

Recovery, in this order — out of order and CocoaPods bakes in the wrong answer:
1. `curl -o ios/Pods/ReactNativeCore-artifacts/reactnative-core-<ver>-debug.tar.gz https://repo1.maven.org/maven2/com/facebook/react/react-native-artifacts/<ver>/react-native-artifacts-<ver>-reactnative-core-debug.tar.gz`
2. `printf 'Release' > ios/Pods/React-Core-prebuilt/.last_build_configuration` — forces the swap
   to actually run on the next Debug build. Deleting the marker does NOT work; see the guard above.
3. Build once (or run the script phase) so the swap restores the binary. Verify:
   `ls ios/Pods/React-Core-prebuilt/React.xcframework/ios-arm64/React.framework/React`
4. **Then** `pod install`. Confirm with
   `grep React.framework "ios/Pods/Target Support Files/Pods-Lucidity/Pods-Lucidity-frameworks.sh"` —
   if it's absent the pod is still classified static and the app will build and crash at launch.
5. Build. Check the bundle, not just the exit code:
   `ls -la <DerivedData>/Build/Products/Debug-iphoneos/Lucidity.app/Frameworks/React.framework/React`

Generalise: hermes-engine and ReactNativeDependencies use the identical mechanism, so check that
each has BOTH tarballs before assuming the problem is React. And a green `** BUILD SUCCEEDED **`
proves nothing here — the failure moved to launch, so assert on the embedded binary.

The same missing tarball has a *mild* form, and it is worth telling them apart before doing any of
the above. On 2026-08-12 the identical trigger (only `-release.tar.gz` present) failed as
`tar: …/reactnative-core-0.86.0-debug.tar.gz: m: No such file or directory` followed by
`tar extraction failed with exit code 1` — that garbled `m:` is just tar reporting a path that
isn't there. `replace-rncore-version.js` extracts to a temp dir and verifies `module.modulemap`
*before* it removes anything from `React-Core-prebuilt`, so the failure landed with the
xcframework fully intact and recovery was step 1 alone — download, re-run the build, done. **Check
which form you have before starting:** `ls React-Core-prebuilt/React.xcframework/ios-arm64/React.framework/React`.
Binary present means you only need the download; binary missing is the destructive form and needs
the full five steps.

Two corrections to step 2 while you're here. `pod install` **does** touch this tree — `rncore.rb`
installs the pod from the *debug* artifact by default (line ~144), so it re-extracts the Debug
slice and deletes `.last_build_configuration` along the way. An absent marker is therefore not
automatically the stuck state the guard describes: absent + on-disk slice already Debug is
consistent, and the script skipping the swap is the right answer. Don't write the marker back
without checking what's actually installed. Identify the slice by size rather than by inspecting
symbols — `nm`/`otool` show no `__debug` sections in either configuration (dSYMs are separate and
`@@download_dsyms` is off), so that test proves nothing. Compare bytes against the tarball instead:
`tar -tvf ReactNativeCore-artifacts/reactnative-core-<ver>-debug.tar.gz | grep 'ios-arm64/React.framework/React$'`
and match it to the installed file. On 0.86.0 the arm64 Debug binary is 68,403,656 bytes against
Release's 12,014,192 — roughly 5.7x, so the sizes are never ambiguous.

**`Build input file cannot be found` naming a `.pnpm/<pkg>@<old-version>_<hash>/` path means
`Podfile.lock` is stale, and `expo run:ios` will NOT notice.** Bumping a native dependency in
`package.json` changes its pnpm content-hash directory, so the path CocoaPods baked into the Pods
project months ago no longer exists — Xcode then lists every source file in the pod as missing,
which reads as a corrupt or half-installed package rather than a version bump. Hit on 2026-08-12
after worklets went 0.10.0 → 0.10.3 (the crash fix): `Podfile.lock` still said `RNWorklets
(0.10.0)` / `RNReanimated (4.5.0)` while `node_modules` had 0.10.3 / 4.5.3. The trap is that Expo
only re-runs `pod install` when the **Podfile** changes, and a dependency bump doesn't touch it —
`pnpm install` and `expo run:ios` both complete happily and the staleness is invisible until the
compile step. Fix is `pod install` in `apps/mobile/ios`. Diagnose by comparing the two directly:
`node -p "require('./apps/mobile/node_modules/<pkg>/package.json').version"` against
`grep '<Pod> (' apps/mobile/ios/Podfile.lock`. Related but different failure: the same drift
*after* a successful pod install shows up as a launch crash, not a build error — see the faulting
thread gotcha above.

**A docs page and a HuggingFace repo both outlive the support they describe — check
`node_modules`.** Two separate sessions wrote a whole build spec around running Moonshine on
`react-native-executorch`, on the strength of the docs site plus the still-live
`software-mansion/react-native-executorch-moonshine-tiny` HF repo. Moonshine was removed from
that library in Sept 2025 (upstream PR #574, "in favor of Whisper"); the HF weights are an
orphan that now fails at runtime with `Forward pass failed during encoding, error code: 16`.
The package tells the truth in seconds: `models.speech_to_text` lists six Whisper entries,
`SpeechToTextModelName` is a closed union, and `SpeechToTextModule` calls
`global.loadSpeechToText('whisper', ...)` with the architecture hardcoded — the native
`SpeechToText.cpp` throws `"Invalid model name"` on anything else, and ships only a `whisper/`
directory. Generalise it: before planning against a model or backend, grep the installed
package for the name and read the type union, because a vendor deletes support long before
they delete the artifacts that advertise it. (The destination survived — Moonshine itself is
alive and MIT at `moonshine-ai/moonshine` — but it needs our own native module, which is a
completely different piece of work than the one that was spec'd.)

**A bare `ios/` in `.gitignore` matches at EVERY depth, so hand-written native module source
never gets committed — and nothing warns you.** `apps/mobile/.gitignore` had `ios/` under a
"generated by expo prebuild" heading, which also swallowed `modules/parakeet-stt/ios/`: the whole
hand-written STT module (recognizer, Expo bridge, podspec). Three sessions of work lived only on
one disk, in a Conductor worktree, which archiving deletes. There is no symptom to notice —
`git status` is clean *because* the files are ignored, the app builds fine since the files are
right there, and Claude Code's checkpoints honour `.gitignore` too, so they hold no copy either
(`git ls-tree` on a checkpoint's `worktree-tree` confirms it). A handoff doc had even recorded
"everything is committed; nothing is uncommitted". Anchor the prebuild patterns as `/ios/` and
`/android/`. Generalise: when a name is both *generated output* somewhere and a *normal directory
name* elsewhere, anchor the pattern — and run `git ls-files <dir>` on anything you hand-wrote
under a path you didn't create. Trusting `git status` to tell you is the trap.

**Expo's `Exception(name:description:code:)` arrives in JS as "undefined reason" — the
`description` is dropped.** The string JS receives is built from `reason`, an `open var` whose
base implementation returns the literal `"undefined reason"`; that initializer sets a *separate*
`description` property and never touches `reason`. So a diagnostic naming the bytes on disk and
the underlying CoreML error reached the phone as `ERR_MODEL_UNUSABLE: undefined reason` — blind
debugging in exactly the situation with nothing else to go on, and it cost a day on #351. The
`code` does get through, so it looks half-working and reads as a message-formatting nit rather
than total loss of the payload. Fix is a real subclass overriding `reason` (and `code`, if you
want it independent of the class name):
`final class Foo: Exception, @unchecked Sendable { override var reason: String { detail } }`.
`expo-modules-core/ios/Core/Exceptions/Exception.swift` is 60 lines and settles it.

**The phone's real crash reports are pullable over the network — you do NOT need Xcode's GUI, a
Sentry, or the phone in your hand.** This is the first thing to reach for when the app "just
vanishes", and two sessions' worth of guessing was spent not knowing it existed. With the device
paired (`xcrun devicectl list devices`):

    xcrun devicectl device info files --device <UDID> --domain-type systemCrashLogs
    xcrun devicectl device copy from --device <UDID> --domain-type systemCrashLogs \
      --source Lucidity-<ts>.ips --destination /tmp/x.ips

`.ips` files are JSON after the first line, so `tail -n +2 f.ips | jq '.exception, .termination'`
and `jq '.faultingThread as $t | .threads[$t].frames[]'` give the faulting stack directly. The
same `copy from` with `--domain-type appDataContainer --domain-identifier com.lucidity.app` (`.dev` for a development build) pulls
the app's Documents — which is how you get `lucid-flight-recorder.json` and `lucid-sessions.json`
off the phone without touching the UI. Note `log stream --device` is GONE on modern macOS (iOS 17+
moved to CoreDevice), so don't waste time on it. Also note the crash logs are named for the
process (`Lucidity-*.ips`), while an out-of-memory kill is a *separate* `JetsamEvent-*.ips` — if
you only see the latter, you're chasing memory, not a bug. **The device must be UNLOCKED**, or the
developer disk image won't mount and everything above dies with `CoreDeviceError 12040` — which
also fails an `expo run:ios --device` at "Planning build" with `Timed out waiting for all
destinations`, reading like a broken pairing or a bad UDID rather than a locked phone. Two builds
were lost to that. `xcrun devicectl device info lockState` settles it: `passcodeRequired: true`
means locked, and the field really does flip. Running crash triage is tracked in #260.

**Read the faulting THREAD NAME before the symbols — it splits the crash classes faster.**
`com.facebook.react.runtime.JavaScript` is JS/worklets, `com.apple.root.user-initiated-qos.cooperative`
is Swift concurrency (so: our native modules). Two crashes that both live in
`JSIWorkletsModuleProxy::toOptimizedObject` are still not the same bug — `$_23` + a
`jsi::Value::getObject` assert is the 0.10.0 use-after-free above, while `$_12` + `getString` is a
**JS/native version mismatch**: pods built against one worklets/Reanimated and the JS bundle
built from another. That one crashes on *every* launch rather than intermittently, which is the
tell. It is not a code bug — it's `node_modules` never reinstalled after a version bump landed, so
check `ios/Podfile.lock` against the installed `node_modules` versions before debugging anything.
`pnpm install` in the checkout you're building from is the whole fix.

**A guard placed before an `await` is not a guard.** `ParakeetRecognizer.start()` checked
`isRecording` and then hit two suspension points (`manager.reset()`, `setPartialCallback`) before
assigning the `continuation` that `isRecording` actually reads — and the class is a `final class`,
not an actor, so nothing serialised it. Two overlapping starts therefore both cleared the check and
both called `installTap(onBus: 0)`. AVFAudio raises an **ObjC `NSException`** on the second tap of a
bus, and Swift cannot catch that: it goes straight to `std::terminate`, so the process is gone with
no JS error, nothing in the flight recorder, and a faulting thread nowhere near the JS runtime. It
needs a mic tap to land inside the window, so it presents as "voice crashes sometimes". Claim the
capture under the lock *before* the first `await`, and clear it under that same lock in teardown —
an unlocked write races the very flag the claim depends on. Generalise: in any `async` Swift, state
read for a mutual-exclusion decision must be claimed atomically before the first suspension point,
not merely tested. Fixed in `c687483`, and ported to the public `expo-parakeet-stt` the same day,
3 August 2026 (`2ea99a5` there, #381).

**"The app crashes on the Code chat screen after a message" was NOT our code — it is
`react-native-worklets` 0.10.0, and 0.10.1 fixes it.** Symptom: the app disappears intermittently,
most often right after sending, with nothing in the flight recorder but a turn stuck at
`streaming` and no terminal state. The crash is a use-after-free in the `scheduleOnRN` /
`runOnJS` delivery path — the JS function backing a remote function is released before the
scheduled task calls it. Faulting frame is
`worklets::JSIWorkletsModuleProxy::toOptimizedObject(...)::$_23`, on the
`com.facebook.react.runtime.JavaScript` thread. In Release it is `EXC_BAD_ACCESS` /
`KERN_INVALID_ADDRESS at 0x11`; in Debug the same bug aborts earlier in
`jsi::Value::getObject` — so **the two signal types are one bug, don't chase them separately**.
Upstream is software-mansion/react-native-reanimated#9751 (fixed) and #9776 (dup). It is *not*
Bundle-Mode-specific, despite every early report saying so. We landed on 0.10.0 in the SDK 57
upgrade (`bdad17b`, 2026-07-29) and the first crash carrying this signature is dated 2026-07-30 —
so date the pin before assuming an older crash is the same bug. To check which side of the fix a
checkout is on, grep `Common/cpp/worklets/SharedItems/SerializableRemoteFunction.cpp`: the broken
0.10.0 looks the function up in a `__remoteFunctionRegistry` whose entry is deleted
asynchronously, while 0.10.1+ reverts to holding it directly (`return jsi::Value(rt, *function_)`,
the same shape 0.8.3 had). Reanimated 4.5.0 peers
`react-native-worklets: 0.10.x`, so bumping worklets alone to `0.10.1` is a drop-in — no
Reanimated change required. Related trap: 4.5.0 also invoked `withTiming`/`withSpring` completion
callbacks **twice** (once `finished: true`, then `false`), fixed in Reanimated 4.5.1 — so a
`runOnJS` inside a completion callback fired twice and made this crash easier to hit.

**The flight recorder cannot see a crash, and reads as a network fault when one happens.** It is
a *delivery* recorder: it answers "did the prompt reach the Mac and did the reply come back", and
`apps/daemon/src/room/incidents.ts` has no crash class, so a turn the app died during gets filed
as `inbound-loss` or `pending` — blaming the socket for a segfault. Two structural reasons it
can't do better: the save is debounced 800ms (`apps/mobile/lib/flightRecorderStore.ts`) and there
is no crash-time flush, and every incident-shipping path needs the JS thread alive and the socket
up. There is also **no** global JS error handler anywhere (`ErrorUtils.setGlobalHandler` appears
zero times; `"main"` is `expo-router/entry`, so there is no pre-React file to install one in) and
the only React error boundary is expo-router's default at `apps/mobile/app/_layout.tsx` — no
per-screen boundary, and it persists nothing. So: **a turn stranded at `streaming` with no
terminal transition and no relaunch `pull` is the app having died, not the network.** That
absence is the only crash signal the ledger carries today.

**A `persist`ed zustand store reads its DEFAULTS for the first render or two, and the screen that
branches on one lands somewhere wrong.** SecureStore is async, so `persist` rehydrates *after* the
first render — until then every field is its initial value. `hasOnboarded` in
`stores/navPrefsStore.ts` is false for everyone during that window, and `(tabs)/_layout.tsx`
redirected to `/welcome` on it, so people who onboarded months ago got the first-run screen again.
Reported as "onboarding keeps coming back after a crash", which points at persistence having
failed; nothing was wrong with the stored value, and reading it a few frames later showed it
perfectly intact. It reads as *intermittent* because whether the redirect wins depends on how fast
the keychain answers, so it shows up after a crash, a reload or a cold start on a busy device and
never when you sit down to reproduce it. The damage isn't just the wrong screen: that screen's
"Do you write code?" toggle *flips* the Code slot, so a stale bounce silently rewrote the tab bar
of someone who had just changed it. Fix is a `hasHydrated` flag set from `onRehydrateStorage` —
which must fire on **failure** as well as success, or a keychain error leaves the app rendering
nothing forever — and the layout returning `null` until it flips. `partialize` it out of the
persisted set, or it comes back as `true` before it is true. Generalise: any store under
`createJSONStorage(() => secureStorage)` has this window, and *deciding* anything from one — a
redirect, a guard, a fetch key — has to wait for hydration rather than read a default and act.

**A screen missing from the root `Stack` still WORKS — it just silently loses the shared header
options, and the two symptoms don't look related.** expo-router registers a file-based route
whether or not `app/_layout.tsx` declares a `<Stack.Screen>` for it, so nothing errors and
navigation is fine; what the route loses is `LARGE_TITLE_SCREEN_OPTIONS`. That shows up as (a) the
heading "missing" — the screen's own `title` is still set, but without `headerLargeTitle` it renders
as a small inline label nobody reads as the page heading — and (b) a back button labelled with the
*previous* route instead of a bare chevron, because `headerBackButtonDisplayMode: 'minimal'` is in
that same shared object. So one omission is reported as two bugs ("Procurement has no heading" and
"the back button says ‹ (tabs)"), and neither points at the layout file. It hides well because every
such screen sets its own `title` inline via `<Stack.Screen options={{ title }} />` and therefore
looks configured. The tell that it had already confused someone: `app/profile/edit/*` carried
`headerLargeTitle: false` to switch off a large title it was never getting. Eleven routes were
unregistered on 2026-08-12 (procurement, standups, standup, note, notifications, orbs-demo, org,
both organizations screens, both profile/edit screens). Audit with a fixed-string match, not a plain
grep — the route names contain `[...]`, which a bare `grep` reads as a character class and reports
registered routes as missing:

    for f in $(find app -name '*.tsx' -not -path 'app/(tabs)/*' -not -path 'app/(auth)/*' \
      | sed 's|^app/||;s|\.tsx$||' | grep -v '^_layout\|^+'); do
      grep -qF "name=\"$f\"" app/_layout.tsx || echo "UNREGISTERED: $f"; done

**A cross-fade partner renders at opacity 0 on the platform that never fades it in, and that
reads as a missing title rather than a transparent one.** `useCollapsingTitle` hands
`<Stack.Screen>` a `headerTitle` that starts at 0 and is driven by `useScrollGeometryChange`,
which reports a SwiftUI scroll view's offset and does nothing on Android. So eleven screens had a
title that was present, correct and invisible — the Journal app bar was a back arrow and nothing
else. It hides best on a short screen, because there is nothing to scroll that would have shown
it, and every one of those screens also sets `title`, so they all look configured. Fix is to
supply no custom `headerTitle` on Android and let the Material top app bar draw `title`. Worth
generalising: any prop whose value is animated from a platform-specific signal needs an explicit
"and on the other platform, nothing" branch, because the fallback is not the static version, it
is the initial value forever.

**A `headerSearchBarOptions` search bar VANISHES on iOS 26 unless you say `placement: 'stacked'`.**
The default is `placement: 'automatic'`, which older iOS read as the classic bar under the large
title. iOS 26 reads it as `integrated` and puts the field on the nav bar's TRAILING EDGE — where
our screens already have a `headerRight` glass tray — so it collapses to nothing and the screen
looks like it was never given a search bar at all. Reported as "the search bar is hidden behind the
nav bar", which points at layout, insets or the `Host`, none of which are involved. Nothing warns:
the prop is accepted, `navigationItem.searchController` is set, and the nav bar just quietly has no
room. The Tasks screen carried this from the SDK 57 upgrade until 2026-08-12. Note react-native-
screens forces `allowToolbarIntegration: false` when you pick `stacked` (it works around a UIKit
bug that hides the bar on a root screen), so `stacked` is the whole fix — see
`RNSScreenStackHeaderConfig.mm` ~line 606.

**`padding` after `frame` means the constant naming the size is NOT the footprint.** SwiftUI applies
modifiers outside-in, so `frame({width: 88}), padding({all: 12})` draws 112pt across. `SQUIRCLE_SIZE`
is 88 and every JumpRow tile occupies 112 — arithmetic against the constant is out by 24pt a tile,
which over four tiles is a whole tile's worth, and the symptom is a horizontal row that overflows
"impossibly" when the numbers say it fits. `squircleFootprint()` exists so nobody has to remember.
Generalise: before sizing anything against a `frame` constant, check what follows it in the chain.

**A `Host` scrolling under the nav bar shifts its own contents down, and lands on whatever RN
laid out beneath it.** A host's *container* safe area is its frame's overlap with the screen's, so
it changes on every frame the view spends crossing the bar. SwiftUI answers each change with an
animated relayout, the RN scroll view knows nothing about it, and because a host doesn't clip, the
content slides out of its frame and draws over the next section. Reported as "the section below the
Deck collides with it while scrolling" — which points at padding or the gap constant, neither of
which is involved, and both are provably fine the moment you stop scrolling. Fix is
`ignoreSafeArea="container"` on the `Host`: a fixed-size host inside a scroll view wants its frame
to be the whole layout. Exposure is any full-bleed `Host` in a scrolling RN tree; a page-style
`TabView` is the greedy case, and `JumpRow`'s short host measured clean.

Worth copying is how it was pinned, because eyeballing screenshots said "no bug" three times —
the collision lasts ~6 frames and a still is almost never one of them. Record the scroll
(`xcrun simctl io <udid> recordVideo`), split it (`ffmpeg -i v.mp4 -vf "crop=2:<h>:<x>:0"
f%04d.png` — one column through both surfaces), and per frame walk that column for
card-colour→background transitions. Every vertical gap in the page is a known constant (147px
Deck→tile, 336px tile height, 123px tile→tile here), so "does any frame hold a gap that isn't in
the set" is a one-line assertion over the whole scroll: 6 bad frames of 207 before, 0 of 428
after. Require ~40px of surface above an edge or antialiased heading text registers as a card and
invents failures.

**A modifier array that changes LENGTH kills every `RNHostView` under it — silently, with no
error.** Symptom: the Squad board renders its SwiftUI half (the "Put a squad on <repo>" glass card,
the lead row) and the RN pile of worker cards is simply absent — a mostly-blank screen, and then
sending a message "does nothing" because the worker it spawns is a card on that dead pile. Nothing
in `FleetBoard`, `FleetPile` or `RNHostView` is wrong, and the pile renders perfectly on a cold
launch, so it reads as a Reanimated/SVG/`matchContents` problem. The cause is one conditional spread
two files away, on the `ScrollView` in `ChatSurface`:
`...(transcriptOverride ? [] : [scrollPosition(...)])`. Growing or shrinking that array rebuilds the
view on the SwiftUI side, and an `RNHostView` anywhere below does not survive the rebuild — it comes
back mounted, sized, and empty. Modifier *values* may change freely (`defaultScrollAnchor('top')` vs
`'bottom'` is fine, verified); the array's *shape* may not. Gate on a view, never on the array — the
`scrollPosition` is now unconditional and the jump-to-newest arrow it serves carries the chat-only
gate instead.

What made it look like a cold-launch-only cosmetic bug is that `activeMode` flips *after* mount in
ordinary use: `modeFor` reads a persisted store (hydration race) and then downgrades in-place →
worktree again when the daemon's repo list arrives with `allowInPlace: false`. Either flip hands
`ChatSurface` a `transcriptOverride` it didn't have at mount, so the board dies on a normal launch
while a cold launch that was already in Squad looks fine.

How to tell this class apart in a hurry, because three plausible theories cost the most time here:
put a `backgroundColor` on the RN root and count elements with `idb ui describe-all` rather than
squinting at screenshots. Present-but-invisible (an entering animation stuck at `opacity: 0`) still
lists its `Text` children; a dead host lists nothing at all. And bisect with a `setTimeout` that
forces the transition — `useState(false)` + a 6s flip reproduces a daemon-gated mode switch with no
daemon, which is the only way to test this while another device owns the room. Both "the host
doesn't re-render after mount" and "a late-mounted host is dead" are wrong, and both are one
two-minute experiment to rule out.

**An `app/*.android.tsx` route file ships in the iOS bundle, because `require.context` has no
platform filter.** Metro's platform extension (`Foo.android.tsx` beating `Foo.tsx`) is exact for
anything reached by an *import specifier*, which is why the twin approach works at all under
`components/`. Route files are not reached that way: expo-router enumerates them with
`require.context`, `DependencyGraph.matchFilesWithContext()` takes no platform argument, and
expo-router's own filter regex puts its optional `(?:\.android|\.web)?` group *after* a greedy
`.*`, so `./foo.android.tsx` matches on iOS too. Metro then emits a real `require()`. Measured on
2026-09-07: one trivial `app/*.android.tsx` importing `@expo/ui/jetpack-compose` added **+73KB to
a minified iOS bundle** (+94KB dev, 68 modules) and pulled Compose-only view names
(`TriStateCheckboxView`, `PullToRefreshBoxView`) into an iPhone build that previously had none.
Read the failure the right way round: iOS scores the foreign file specificity -1 at
`getRoutesCore.js:559` and never calls its lazy getter, so **routing is correct and pixels are
safe** — nothing looks wrong, the bytes are just there. Rule: every Android implementation lives
under `components/`, and any `app/*.android.tsx` is a one-line re-export. Related trap in the same
file: an `.android.tsx` route with **no base `.tsx` sibling** throws at boot on Android
(`getRoutesCore.js:752`) while disappearing silently on iOS.

**A `.android.tsx` file CANNOT import its own base name — it imports itself.** Metro resolves
the platform extension first, so `CardShell.android.tsx` doing `import { CARD_BG } from
'./CardShell'` resolves back to `CardShell.android.tsx` and the module recurses until the stack
blows. It surfaces as `RangeError: Maximum call stack size exceeded` with the red box pointing at
the twin's own first line, which reads like a render loop or a bad hook, and the import that
caused it looks completely ordinary. Worse when a third file is involved: `RNMonogram` imports
`colorFor` from `Monogram`, so on Android `Monogram.android.tsx` importing `./Monogram` got a
cycle rather than a self-reference, and the twin imported the component that renders it. Four
twins had this on 2026-09-07. The fix is a neutral module with no twin of its own that both sides
import (`cardTokens.ts`, `deckLayout.ts`, `destinations.ts`, `monogramIdentity.ts` are the worked
examples). That also means one destination list and one colour palette instead of copies that
drift. Rule: when you write `X.android.tsx`, anything it needs from `X.tsx` has to move to a
third file first.

**`Unable to get the view config for HStackView` is logged at MODULE LOAD, not at render, so it
does not mean the screen you are looking at is broken.** `@expo/ui`'s components call
`requireNativeViewManager` at module scope, so merely importing one anywhere in the graph logs
the warning on Android even if it is never rendered. Chasing those warnings leads you to files
that are fine. The signal that something actually rendered is the red box (`Can't find
ViewManager ...`), and in a release build there is no red box at all. Also note the red box's
stack is the native Choreographer frame, not a JS component stack, so it names no component of
yours — `pnpm check-android` is the tool for that question, not the logs.

**The universal `@expo/ui` API cannot carry an existing iOS list screen, and `Icon` renders
nothing on Android.** Both read as the obvious cross-platform bridge and both fail quietly.
`universal/List/types.ts` is `{children, onRefresh, testID}` and does **not** extend
`UniversalBaseProps`, so there is no `modifiers` prop — and this app has 32
`listStyle('insetGrouped')` calls against 32 `<List>` tags, exactly one-to-one. Drop the modifier
and iOS renders `.automatic` instead, a separate branch in `ListStyleModifier.swift`, with no
NavigationStack anywhere in the package to make `.automatic` resolve back to insetGrouped. There
is also no universal `Section` at all, against 83 `<Section>` tags. Separately,
`Icon/index.android.tsx:14` returns undefined for a bare string name and renders **null**, so the
documented "SF Symbols map to Material Symbols automatically" is not what shipped: all 220 symbol
call sites (78 distinct names) need a hand-picked Android icon. Check the props on the universal
component against the modifiers the iOS screen actually uses before assuming a shared component
is a migration path.

**An Android XML icon can become a solid dot or disappear while its types and asset bundle pass.** Expo UI 57's `VectorIconLoader` reads `pathData` and `fillColor`, but ignores strokes and `fillType`. Planning's stroked circle became a dot, its stroke-only plus disappeared, and its even-odd checkmark lost the cutout. Use filled paths with opposite winding for holes, and inspect the rendered asset in the emulator. Native `IconButton` also avoids the text button's padding shrinking an icon inside its touch target.

**A `refreshControl` collapses a ScrollView to zero height on Android, and the screen reads as
"no data" rather than as a layout bug.** React Native does not hand the style to the ScrollView
there: it wraps it in an `AndroidSwipeRefreshLayout` and splits the style in two
(`ScrollView.js`, the `Platform.OS === 'android'` branch), sending every layout prop to the
wrapper and the rest to the scroll view. The scroll view inside then measures zero however you
ask it to fill — `flex: 1`, an absolutely positioned parent, a definite height, none of it
works. Symptom: the query resolves, the components run, and the content area is empty. It bites
selectively, which is the confusing part: a List inside a ZStack with an explicit frame is fine
because the frame is handed to it outright, so two screens with the same code render
differently. Diagnose by COLOURING the views apart rather than reading the accessibility tree —
`uiautomator dump` reports "no children" for a view that never rendered and for one that
rendered at zero height, and cannot tell you which.

Retried on 2026-09-08 in five arrangements — absolutely positioned wrapper, `flex: 1` on both, an
explicit measured height from the wrapper's `onLayout`, the ScrollView as the Host's only child
with `flex: 1`, and the same with no `style` prop at all — and every one of them is dead. Colour
`contentContainerStyle` and nothing paints either, so it is the whole subtree and not just the
frame; same on a pushed screen and on a tab scene. **But it is NOT a blanket platform limit:**
`app/(tabs)/(dashboard)/index.tsx` has a working `RefreshControl` and the Dashboard renders fine.
So the difference is positional, the fix is probably one line, and the way to find it is to diff
those two trees rather than to try a sixth style.

**Metro's platform extension does not apply to a twin's EXPORTS, so a twin that exports less
than its original is a landmine.** `JumpRow.android.tsx` re-exported its neutral module by
listing names by hand and missed `squircleFootprint`; the Tasks screen imports it, got
`undefined`, and died with `TypeError: undefined is not a function` pointing at a line of
arithmetic that was perfectly correct. Match the iOS file's `export *` rather than enumerating.
`pnpm check-android` reports this now, along with any SF Symbol the lucide map does not know.

**An SF Symbol that throws takes the screen with it.** `iconFor` used to throw in `__DEV__` on
an unmapped name, on the theory that a silent hole is worse than a loud failure. It is not:
`tray.fill` blanked the entire Tasks screen, and a blank screen is far harder to read than a
missing glyph. The lookup warns and draws a dot; `pnpm check-android` is where the strictness
lives now, sweeping every `systemName`, `systemImage` and Destination `icon:` in the app.

**expo-blur on Android needs a `blurTarget`, and without one it silently draws nothing.** It
warns once and falls back to no blur at all, so `experimentalBlurMethod` on its own changes
nothing — the tab bar stayed transparent enough to read the Code screen's composer through it.
Wiring a target means threading a ref from every screen's content up to a bar that floats over
all of them. Android gets a tonal surface instead, which is the Material idiom anyway.

**`adb shell input text` reloads a React Native dev build if the string contains two "r"s.**
`input` injects raw key events and `DoubleTapReloadRecognizer` reloads on two `KEYCODE_R` inside
200ms whenever an EditText does NOT have focus. So a tap that missed its field does not fail
quietly, it restarts the app, and the symptom is a white screen a few seconds later that reads
like a crash. Two more traps in the same job: `uiautomator dump` covers the app window only, so
once the soft keyboard is up a tap aimed at a field underneath lands on a keyboard key instead
(that is how a password ended up appended to an email address with a stray "v" between them),
and BACK closes a bottom sheet rather than the keyboard. `scripts/dev-signin.sh <email>` exists
so none of this has to be driven by hand: it mints a Clerk sign-in token and deep-links it in.

**The emulator boots from a snapshot, so app state can silently rewind.** `adb shell pm list
packages` coming back empty is not a failed install — it is a quickboot snapshot taken before
the install being restored over it. Boot with `-no-snapshot` so writes land in
`userdata-qemu.img`, and take a named snapshot of a good state (`adb emu avd snapshot save
signed-in`) so it can be restored in seconds instead of signing in again.

**"A SwiftUI `Host` reads UIKit's safe area, not RN's" is true, and it does NOT mean each screen
has to inset itself.** The two are different questions and conflating them turns a one-line change
into a ten-screen sweep. What a `Host` cannot be *told* is an inset: inflating RN's safe-area
context reaches nothing inside it, which is why the floating bottom bar needed `ListBottomInset`
and why `BAR_RESERVED` is added by hand in a dozen places. What a `Host` obeys perfectly well is
its own FRAME, because it is an RN view like any other. So a chrome that wants room on an edge can
take it by making the scene container smaller instead of by announcing an inset, and every screen
inside comes out narrower having been told nothing. react-navigation exposes exactly that container
as the `sceneStyle` screen option (`elements/Screen.js`: `<Background style={[styles.container,
style]}>` wrapping a `flex: 1` content `View`), so one `sceneStyle` in `(tabs)/_layout.tsx` insets
every tab screen, SwiftUI ones included. That is how the iPad rail leaves itself room. Two details
that make it safe: it styles a view that is ALREADY in the hierarchy rather than adding one, so the
`subviews[0]` walk in `RNSScrollViewFinder.mm` that drives the native large-title collapse is
untouched (see the wrapper gotcha above, which is about adding a view, not about styling one); and
use `padding` rather than `margin` so the scene still paints full width and its background bleeds
under the floating glass. The reserved value must also be a CONSTANT, never animated: ten screens
relayouting on every frame of a spring is the arrangement where a `Host` slides its contents over
the section below it, which is why the rail reserves its collapsed width only and its expanded
state floats over content instead.

**A daemon fix on `main` is not necessarily a daemon fix that is RUNNING.** launchd loads
`apps/daemon/dist/index.js`, nothing rebuilds it, and a stale `dist` reports nothing — the daemon
starts fine, connects to the room fine, and quietly answers with months-old behaviour. On
2026-09-06 the running `dist` was built 12 Aug against source last changed 24 Aug, so the
worker-PR-title fix (`80d6f5f`, #309) had been merged for two weeks and had never once executed:
every Squad PR was still titled by the old two-argument `workerPrSummary(title, brief)`, i.e. the
clamped first line of whatever was typed at the board. Reads as "the fix didn't work" when the fix
was never loaded. Diagnose by grepping the BUILT file for something only the fix introduces
(`grep -c COMMIT_SUBJECT_PREFIX dist/coding/openFleetPr.js`) rather than comparing dates, since
`dist` mtime also moves for unrelated reasons. Fix is `pnpm --filter @lucidity/daemon build` then
`launchctl kickstart -k gui/$(id -u)/my.lucidity.daemon`, and confirm the new pid actually opens
its room socket — the restart is clean but takes ~60s to dial, and the last line in
`daemon.err.log` for that whole window is the OLD process's `[daemon] shutting down.`, which reads
as a daemon that died. Generalise: before concluding a daemon-side bug survived its fix, check
what is in `dist`, not what is in `git log`.

**A view wrapped in the tab bar's `GlassMaterial` can render, log and still be invisible.** The
Act pill's component ran, its state said active, and nothing appeared, not even in
`idb ui describe-all`. `GlassMaterial` lays its children out absolutely and takes its size from
the caller's `style`, which suits the bar's fixed geometry. Around content that sizes itself it
collapses to 0x0 and takes its children with it. Put the glass behind the content instead
(`style={StyleSheet.absoluteFill}` on the glass inside a normally laid out `View`); `ActPill`'s
`Glass` helper is the worked example. The fastest way to split "not mounted" from "mounted and
collapsed" was a plain red `View` next to it: it showed up exactly where the pill should be.

**`idb ui text` into an iOS dev build with nothing focused reloads the app, and the reload can
crash it.** Same trap as the adb one below: two "r"s reach React Native's reload shortcut when no
field has focus. On 2026-09-25 a typed instruction missed its prompt, the app reloaded, and the
reload raced a SwiftUI view mount and died in `ExpoFabricView.injectInitializer`
(`EXC_BREAKPOINT`, `_assertionFailure`), which reads as a crash in whatever you were testing. A
JS edit that forces a full reload (a hook, not a component) crashes it the same way. Confirm the
field exists (for an alert, find its `Go` button in `describe-all`) before typing, and relaunch
rather than hot-reload after editing hooks mid-test.

**"Your sign-in changed. Please try again." on a slow request meant a Clerk token refresh, not a
sign-out.** `AccountSession` registered a new token getter every time Clerk handed out a new
`getToken` function, which it does on re-renders within the same session, and the request guard
in `lib/auth/requestSession.ts` treats a new getter as a new session and throws away every
response in flight. Quick requests rarely straddled one; Act instructions, which take seconds,
lost nearly every answer. The mount is the session now (an account switch remounts it by key) and
the latest getter is read through a ref. If the message comes back, check that
`AccountSessionProvider` still registers once per mount before suspecting auth.

**A Kokoro sentence that fails in under 100ms was refused by React state, not by the audio.**
Symptom: `[kokoro] synth failed twice, skipping sentence: The model is currently generating`, or
a voice-diag capture alternating ok, fail, ok, fail. An earlier session read that pattern as
"executorch can't synthesize while a clip plays" and made `speaker.ts` fully serial, so replies
paused between sentences for months. That was wrong. `useTextToSpeech` guards `forward()` with its
`isGenerating` React state, which clears only when the hook re-renders, so a pass started right
after another resolves is refused no matter what is playing. Two passes started together are worse:
the running one dies natively (`[Kokoro::Synthesizer] Failed to execute method forward`), and on the
iPhone 14 Pro a probe of that case never settled at all. Measured on 2026-09-26 with the real model
in the simulator: back-to-back refused, queued fine, and a pass during a 3.8s clip took 753ms and
succeeded. Every pass now goes through `lib/voice/tts/oneAtATime.ts`, the launch warm-up included, and both
speaking loops synthesize the next sentence while the current one plays (the second sentence of the
voice preview started 1ms after the first ended, against 540ms of synthesis that used to be a
pause). Never call `ttsRef.current.forward` directly.

**`pnpm ios:testflight --upload` archives fine and then fails with `No signing certificate "iOS
Distribution" found`.** The Mac is missing the distribution identity. The certificate lives in EAS,
and the App Store Connect API key cannot create one through `-allowProvisioningUpdates` ("Cloud
signing permission error"). On 2026-09-26 EAS's certificate (`4YRM4C3BTH`, "iPhone Distribution:
Ankit Sejwal") was imported into the Mac mini's login keychain, and an export of the 0.3.0 archive
then succeeded with nothing else, so `pnpm ios:testflight --upload` works end to end here (source
`~/.config/expo/lucidity.env` first for the API key). Check with `security find-identity -v -p
codesigning`. On a Mac without it, the fallback is
`~/.lucidity/releases/0.2.8-2026-09-25/export-ios-with-existing-signing.mjs`, which loads the same
certificate into a temporary keychain for one export (point its `root` at your checkout), then
`xcrun altool --upload-app`. 0.2.8 and 0.3.0 (1196) went out that way.

**A release archive dies in `[CP] Copy XCFrameworks` for RNAudioAPI with `rsync ... ffmpeg_ios/
libavcodec.xcframework/ios-arm64/*: No such file or directory`.** react-native-audio-api downloads
its prebuilt ffmpeg in its podspec's `prepare_command`, and CocoaPods skips that for autolinked
`:path` pods, so any fresh `node_modules` lacks the frameworks. The same log shows clang "Failed
frontend command" for RNGestureHandler; those are compiles cancelled by the failure, not errors.
Fix: run `scripts/download-prebuilt-binaries.sh ios` in the package directory the app's symlink
points to (or copy `common/cpp/audioapi/external/` from a checkout that has it), then `pod install`.

**Deleting `apps/mobile/ios/build` to free space breaks the next archive with `Build input file
cannot be found: .../ios/build/generated/ios/ReactCodegen/...`.** That directory holds React
Native's codegen output, written by `pod install`, not only build products. Re-run `pod install`,
or delete just `ios/build/Lucidity.xcarchive` and `ios/build/export` next time.

**An Android build can fail with `Skia prebuilt binaries not found` even though Skia is installed.**
Skia 2.6.2 stores the binaries in separate platform packages; its postinstall copies them into
`@shopify/react-native-skia/libs`. A fresh release checkout on 27 September had the Android
package but lacked that copy. Run Skia's `scripts/install-libs.js`, or for an Android-only build
copy the installed `react-native-skia-android/libs` into Skia's `libs/android`. The latter avoids
copying Apple frameworks on a nearly full disk. Do not change dependency versions to fix this.

**`pnpm install` can rewrite hundreds of lockfile lines when you only added one workspace
dependency.** On 2026-09-25 adding `@lucidity/shared` to `packages/decisions` came back as 935
changed lines in `pnpm-lock.yaml`, all peer-resolution hashes, with the same package versions
on both sides, after a warning that `pnpm.overrides` and `pnpm.onlyBuiltDependencies` in
`package.json` are no longer read. The Homebrew `pnpm` here is 11.x and hands off to the pinned
10.28.1, and something in that handoff re-resolves without the overrides. It went into a commit
before anyone noticed. Check `git diff --stat pnpm-lock.yaml` before committing any install;
for a new workspace link, keep the old lockfile and add the three-line importer entry
(`specifier: workspace:*`, `version: link:../shared`) by hand.

**An EAS production build can still contain a Clerk development key.** Store distribution and
authentication environments are independent. Both `lucidity.my/connect-computer` (served by
the API) and the mobile bundle must select the same live Clerk instance. `app.config.ts` now
rejects `APP_ENV=production` without `pk_live_`; remember its root `.env.production` override
when running EAS locally. Clerk imports get new IDs, so preserve Lucidity UUIDs with the
explicit `legacy_clerk_id` mapping, never automatic email linking. See
`docs/clerk-production-cutover.md` for the temporary verifier and deployment order.

**"Could not sign in with Google" on a dev build can be an old Clerk key left in the local env.**
The app boots with `clerk isLoaded = true` and every Google sign-in fails with the generic error.
On 5 December 2026 the production Clerk instance had moved to `lucidity.build`, while `.env` and
`.env.local` still carried the `pk_live_` key for `clerk.lucidity.my`, which now answers every
request with Cloudflare error 1000, "DNS points to prohibited IP". Decode the key
(`echo ${KEY#pk_live_} | base64 -d`) and curl `https://<that host>/v1/environment` before reading
any app code. Sign-in worked again with the `.build` key and
`EXPO_PUBLIC_API_URL=https://api.lucidity.build` in `.env.local`, after restarting Metro with
`--clear`. The same night the Mac's default DNS returned nothing for `*.neon.tech` while 1.1.1.1
answered, so a local API could not reach the database either.

**"Could not sign in with Google" on iOS, while Clerk's dashboard shows the sign-in succeeded.**
The Google sheet completes and closes, then the app shows the generic error. Underneath it is a
Clerk `401 signed_out` ("You are signed out") on `GET /v1/client/sign_ins/<id>?rotating_token_nonce=...`,
the call where the app claims the session Google just created. Each attempt still leaves an active
session on the user in Clerk, on a client the app then throws away, so the dashboard makes it look
as though sign-in works. Cause: the iOS redirect was the bare `lucidity://`, which Clerk returns as
`lucidity:?created_session_id=...&rotating_token_nonce=...`. Since at least 2026-09-26 the browser
adds an empty `#` to that redirect, and in a URL with no `//` or path it lands inside the query as
`%23`, so the 40-character nonce reached Clerk as 41. Every native Google sign-in failed, TestFlight
included; the 0.3.0 TestFlight looked fine only because it was already signed in. `lib/auth/redirect.ts`
had kept the bare scheme on purpose because it "has been signing people in for months". Fix:
`<scheme>://sso-callback` on both platforms, which is Clerk's default, so the `#` stays a fragment.
Diagnosing it took a `console.warn` on the caught error (the app hides it behind the generic
message), a wrapper on `globalThis.fetch` for Clerk's requests, and Clerk's Backend API
`GET /v1/sessions?user_id=...` to see the orphaned sessions.

**Clerk's signing-key cache is shared across clients.** `@clerk/backend` 2.33.0
caches JWKS by `kid`, not by secret key. During a two-instance cutover, changing
which client verifies a token does not exclude an already cached old signing key.
`clerkMigrationMiddleware` checks the verified `sessionClaims.iss` against the
selected publishable key after authentication. Its RSA-signed regression test
warms both caches, expires the legacy window, and verifies rejection of old
Bearer tokens and cookies. Keep that check when removing cutover support.

**EAS Android speech builds can fail looking for `android-37`.** The Parakeet module hard-coded compile SDK 37 although the Expo app and cloud image use SDK 36. Let `expo-module-gradle-plugin` inherit the app's SDK version. The pinned speech AAR contributes only JNI binaries, so it does not require the upstream Kotlin facade's compile SDK.

**EAS manual signing rejects Xcode-managed Watch profiles.** Uploading an existing Xcode App Store profile can pass EAS local validation and still fail the cloud archive with “signing settings require a manually managed profile.” Run `eas credentials:configure-build --platform ios --profile testflight` with the Apple ID session to create manual App Store profiles for the Watch app and complications, reusing the existing distribution certificate. The saved App Store Connect API key could not create these profiles; the Apple ID password already in Keychain renewed the expired session without another user login. Verify `IsXcodeManaged` is false before rebuilding.

**The daemon's npm archive can ship modules that were deleted from source.** `tsc` never removes output for a file that no longer exists, and `pack:npm` copies `apps/daemon/dist` as it finds it. The first 0.9.0 archive on 11 October 2026 carried `dist/coding/conduct.js` and 17 other files from modules deleted that day; nothing imported them, so both `verify:npm` runs passed. After deleting or renaming daemon or shared source, remove `apps/daemon/dist` and `packages/shared/dist` before packing, rebuild the speech helper (its binary lives under that `dist`), and list the archive for the old names.

**Mobile `check-types` can fail on route errors that CI never sees.** `apps/mobile/.expo/types/router.d.ts` is generated when Expo starts and is ignored by Git. After a large pull it still lists the old routes, so every `router.push` to a newer screen fails with a wall of literal union members. On 10 October it produced 13 errors on lines nobody had touched, and a 14th for a route added that day. A fresh checkout has no such file and the routes are plain strings, which is why the same code passes on EAS. Start Expo once to regenerate it, or move the file aside before a release check.

**Every GitHub Actions job failing in three seconds is the account's billing, not the change.** The annotation reads "recent account payments have failed or your spending limit needs to be increased". Seen on 10 October 2026 on #450 and on #449 the day before. Run `pnpm exec turbo run check-types lint`, then each package's tests on its own. Running every package's tests together timed out six daemon and three MCP test files that pass alone, so a combined failure there is load, and `workflowCrash.test.ts` does it even within the daemon suite.

**EAS Submit does not inherit the build profile's environment.** A verified production build ID still caused credential lookup for `com.lucidity.app.dev` when Submit evaluated `app.config.ts` without `APP_ENV=production`. Set the production environment explicitly for submission and confirm the credential lookup names `com.lucidity.app`; use the exact verified build ID. On 6 October 2026, EAS also rejected the optional `--what-to-test` / changelog field because that submission feature required an Enterprise plan. Omitting that optional field allowed the normal submission; no plan upgrade or new build was needed.

**Claude shows "Sign in needed" while `claude auth status` says logged in, and refresh changes nothing.** The daemon isn't reading the login wrongly. `requireClaudeSubscription` rejected the plan: on 2 November 2026 this Mac's account reported `subscriptionType: "Claude Ultra"`, the check only allowed Pro, Max, Team and Enterprise, and `providerFailure` reads its "subscription authentication" error as a missing login. Chat, briefings and every other Claude job failed the same way. The CLI builds that label as `Claude ${planDisplayName}` from the account, so plans can appear without an SDK release; only its `Claude API` fallback means no subscription. Print `accountInfo()` from the daemon's pinned SDK before suspecting the Keychain or launchd, because `claude auth status` reports the plan differently (`max`) and is a separate CLI from the one the SDK runs.

**A new provider-account command does nothing on the desktop until the hosted relay knows it.** Pasting a token in AI accounts closed its dialog at once, left no keychain entry and wrote nothing to `daemon.err.log`. The relay checks every command against its own copy of `@lucidity/shared`, answers "This action is not supported by the connected relay" and the request never reaches the Mac, so restarting the daemon changes nothing. Widening `ProviderAccountCommandSchema` therefore needs an API release before the feature works end to end. A field added to an existing command (such as `method` on `login`) is probably stripped silently rather than rejected, so it can start the old behaviour with no error.

**Claude cannot tell a real `setup-token` from a made-up one without a request.** The SDK's `accountInfo()` and `claude auth status --json` both report a token of `sk-ant-oat01-xxxx...` as logged in, and a real token reports only `tokenSource` and `apiProvider`, with no email or plan. The first token check therefore asked for an email and told the owner that a valid token was signed out. `claudeTokenAccepted` in `providerAccounts/service.ts` makes one `claude -p --model haiku` call and reads `is_error` and `api_error_status` (401 means rejected). Tokens carry no expiry, so `claude auth status` shows `loginExpiresAt: null` for them.

**`pnpm daemon:reload` stops with a generic error, or a later `--activate` says "No prepared development refresh".** Editing a file while it packs fails the run, and it used to say only "Source changed during packaging". It now names the file and the step, ends with the first real error and a non-zero exit, and keeps the reason in `development-last-failure.json` so the later `--activate` repeats it. It also builds `shared` and the other bundled packages first; before that, a pull that changed a shared type failed type-checking in the daemon until someone ran `pnpm --filter @lucidity/shared build`. An activation cut off by its own restart leaves the daemon paused with `pending.phase: "recovery_required"` (or `activating`, `verifying`) and the app showing "Computer update in progress". The next plain `pnpm daemon:reload` finishes it, so run it again from a new session. That recovery is covered by tests against a fake service only; a real restart of the daemon has not been run through it.

**An agent tool says "Timed out waiting for the local Lucidity tool endpoint" although the message arrived: the daemon is blocking its own thread.** Local tools, the room socket and SQLite share one thread, so a slow synchronous scan stalls every tool call. In December 2026 one agent listing took 1.4s on a Mac with 102 worktree records, because a session lookup read all 817,000 saved events once per worktree, and a send built that list eight times against a 15s client limit. `daemon.err.log` shows nothing, since request times aren't logged. Poll `GET /health` on the chat port while making the call: a healthy daemon answers in a few milliseconds, so any gap is the blocking work. Fixed in #750. Keep per-worktree work out of anything a tool calls.

**Every worktree message paid a cold `--resume` because the MCP config carried the turn's request id.** Symptom: `[provider-session]` lines in `daemon.out.log` read `closed ... reason: configuration` (401 of the closures in the 9 December log, 368 of them Codex and 33 Claude, against 1,027 idle and 43 capacity), and the next message waited 1.7 to 10s for a restart instead of the 31ms a reused session takes. `sessionBindingFingerprint` hashes the whole Claude options object, `mcpServers` included (Codex hashes its thread params, whose `config.mcp_servers` is built from the same file), and `scopeCodingMcpConfig` wrote `LUCIDITY_TITLE_REQUEST_ID`, `LUCIDITY_SUMMARY_REQUEST_ID` and `LUCIDITY_MEMORY_REQUEST_ID` into the server's env, so the config path changed on every worktree and main-checkout turn and the warm session never matched. I first blamed worktree titles changing and was wrong. The env now holds only stable flags (`LUCIDITY_TITLE_TOOLS`, `LUCIDITY_SUMMARY_TOOLS`, `LUCIDITY_TURN_IDS_FILE`); `runCodeTurn` publishes the running turn's ids to that file with `publishTurnIds`, clears them in `finally`, and the MCP tools reread the file on every call. Nothing that differs from turn to turn belongs in the MCP config or any other option the fingerprint covers. `LUCIDITY_AGENT_SOURCE_ID` is still empty on agent continuation turns and set otherwise, so those turns can still close a session. After a daemon release, count `reason: configuration` closures in the log to confirm they stopped.

**The desktop dev window slows down after an hour because React keeps a performance entry for every render.** Symptom: typing and scrolling in the Vite HMR desktop app get slow after an hour or so, the renderer passes 1 GB, and `footprint` puts the growth in `app-specific tag 14` (PartitionAlloc) while the JS heap stays level, with most of it compressed or swapped. On 11 December the renderer was at 1.38 GB after 85 minutes with 59 MB still in RAM. I first suspected HMR leaking timers, then the 10-second chat pollers, and both were wrong: growth continued with no reloads. React 19.2's development build calls `performance.measure()` for each render whose props changed and never clears it, and Chromium keeps user-timing entries until they are cleared, so the window held 18,307 entries three minutes after launch. React 19.3 clears them (facebook/react#34803), so the desktop app moved to 19.3.1, while mobile stays on the 19.2.3 React Native requires. Production builds don't record them. To look inside a renderer, relaunch with `node scripts/dev.mjs --remote-debugging-port=9333` (the launcher passes extra arguments to Electron) and request a memory-infra dump over CDP (`Tracing.start` with category `disabled-by-default-memory-infra`, then `Tracing.requestMemoryDump`). It splits native memory into named allocators, and `blink_objects/.../PerformanceMeasure` growing was the clue.

**Moving the desktop's default API host signs everyone out unless the saved profile moves with it.** `DesktopAuth.load` stores the API URL inside the encrypted profile and used to throw on any mismatch, and the error the user sees is "Could not unlock your saved sign-in", which points at the keychain rather than the host. Changing the default from `api.lucidity.my` to `api.lucidity.build` in December 2026 would have done this to every 0.5.1 install. `isHostedApiUrl` now treats both names as one server and rewrites the saved profile. The same rule applies to the setup payload (`manifest.apiUrl` must equal the app's default) and the daemon's update bootstrap, which refuses a changed `feedUrl` and requires a payload's release to equal the catalog entry, archive URL included. Keep the bootstrap feed on `.my`, never rewrite URLs of versions already in the catalog, and give a new version's archives the same URL in both places.
