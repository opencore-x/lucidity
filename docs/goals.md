# Goals: first implementation

The approved October launch card is implemented in the existing Dashboard Deck. Add Goals in Card Studio, then create a goal with a title and a month, quarter, year or custom date range. The year, exact dates and timezone are shown before saving. Each non-archived goal gets a card; flip to edit, then save explicitly. Unsaved edits survive flips while the card stays mounted. Failed writes retain the draft; goal edits do not yet have a durable offline queue.

Progress opens dated observations and their sources. Context supports tasks, projects, habits and private notes. Links show their origin and reason. Removing a link persists a rejection; automatic discovery cannot restore it. Goals are personal even when their sources belong to shared projects. Source access is rechecked when returning old reviews or approving/executing work.

## Quiet tracking and reviews

The daemon registers `builtin:goals` in the existing automation service. It polls hourly while scheduled work is enabled, records at most one daily observation per goal-local date, and prepares enabled weekly/monthly/yearly reviews of completed calendar periods. Selecting a yearly timeframe enables yearly reviews. A late run catches the most recent due period rather than flooding the user with missed reviews. Each review retains its original period and goal timeframe.

Daily assessment uses a rolling seven-day evidence window. Task events include starting, completing and reopening work; habit check-ins and note changes are dated evidence. Longer reviews use stored daily evidence as well as available current sources. Event keys prevent duplicates within a review. The same event can appear in overlapping daily windows and in a broader review.

There is no invented completion percentage. Task starts/completions and habit check-ins support the current activity signal; note changes remain evidence without automatically implying success. An unavailable source yields an unknown assessment. Failed checks retain the last successful timestamp and retry later; after 48 hours the card displays a waiting state. Run failures are inspectable in automation history; the card does not yet diagnose why a computer missed a run.

Discovery is bounded to available recent context, with a confidence threshold and server validation of every source ID. Private note discovery uses the configured model through the local daemon. Note names, paths and bodies are not stored in the hosted Goals API. Notes get a stable `lucidity_id` in frontmatter so renames preserve links. The API holds opaque note IDs and modification observations. Private note text is excluded from hosted summaries; this deliberately limits what the progress summary can conclude from notes in this first version.

Routine checks send no notifications. Reviews can be opened in Lucid with their goal, period and evidence; goals also enter the existing weekly review context. Monthly/yearly reviews are stored on the goal, with no separate push delivery.

## Help requires approval

A stalled goal can receive a specific text-draft proposal with immutable scope and source IDs. Only explicit approval in the app enables execution. A new offer is blocked while one is open and for seven days after the latest offer. “Not now” cancels that proposal; pausing the goal cancels pending/running work.

The executor is tool-free: it can produce draft text for review, with no sending, publishing, task mutation or code execution. The API atomically claims each action and stores its result. A claim abandoned for 15 minutes fails and needs fresh approval rather than silently rerunning. Cancellation is polled every five seconds and forwarded to the executor.

Drafts using private notes are saved in the configured vault under a deterministic action ID; only their note ID reaches the API. A retry can recover an existing draft receipt without overwriting the user's changes. Other text drafts are stored with the goal and can be saved to notes from the app.

## Rollout and verification

Apply migration `0059_goals.sql` using the repository migration workflow before starting the new API. Ship the API before enabling Goals in a new mobile build, then update the daemon for checks and approved work. Older mobile builds receive Card Studio preferences with unknown Goals entries hidden; their writes preserve the canonical preferences. The daemon needs the updated shared/runtime packages and an available model; notes require the user's configured vault.

Implementation checks passed on 3 October 2026: shared tests, 402 mobile tests, 23 Goals/Card Studio PostgreSQL integration tests, seven Goals daemon tests, package builds/types, the Android Hermes preview bundle and targeted mobile lint. Native iOS creation, editing, flip retention, approval/cancellation and large-text checks passed using the [isolated preview](../apps/mobile/scripts/goals-preview/README.md).

Android 16 / API 36.1 now passes the same core interaction flow, including explicit saves, retained flip drafts, evidence/context display, approval/cancellation and yearly goal creation. Long titles keep the actions reachable at font scale 2.0. The plain React Native debug client's packager preference opens the fixture; an Expo development-client deep link does not. A fixture-only devtools warning banner had intercepted footer taps and is now suppressed by its specific message.

The [opt-in live model trial](../apps/daemon/scripts/goals-live-trial.md) passed twice with the configured Claude subscription, four calls each. It uses synthetic data and the real API routes to verify automatic task/note discovery, a daily assessment, a concrete proposal, explicit approval, a saved private draft and no duplicate execution. The first run exposed redundant permission requests and source IDs in generated instructions; the corrected prompts keep approval in the app. Model-written drafts still require review for factual claims and usefulness.

A connected-account check of source navigation, iCloud note access and Lucid discussion remains before release, followed by migration and API/daemon/mobile rollout. No production migration, application deployment, real example goal or live automation was created during development. Durable offline edit recovery and a more specific explanation of missed checks remain later improvements.

The branch is backed up on GitHub without a PR. The delegated CI review confirmed ordinary branch pushes trigger no workflows; a PR would trigger the scoped Linux/PostgreSQL checks. No release workflow or tag was dispatched.
