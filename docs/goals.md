# Goals: first implementation

The approved October launch card is implemented in the existing Dashboard Deck. Add Goals in Card Studio, then create a goal with a title and a month, quarter, year or custom date range. The year, exact dates and timezone are shown before saving. Each non-archived goal gets a card; flip to edit, then save explicitly. Unsaved edits survive flips while the card stays mounted. Failed writes retain the draft; goal edits do not yet have a durable offline queue.

Progress opens dated observations and their sources. Context supports tasks, projects, habits and private notes. Links show their origin and reason. Removing a link persists a rejection; automatic discovery cannot restore it. Goals are personal even when their sources belong to shared projects. Source access is rechecked when returning old reviews or approving/executing work.

The task sheet also has a Goal row alongside Project and Milestone. Its menu can link a task to several goals; selecting a checked goal removes the link and remembers the correction. Linked archived goals remain visible for removal. Read-only tasks disable linking, and a failed save retains the previous links.

## Quiet tracking and reviews

The daemon registers `builtin:goals` in the existing automation service. It polls hourly while scheduled work is enabled, records at most one daily observation per goal-local date, and prepares enabled weekly/monthly/yearly reviews of completed calendar periods. Selecting a yearly timeframe enables yearly reviews. A late run catches the most recent due period rather than flooding the user with missed reviews. Each review retains its original period and goal timeframe.

Daily assessment uses a rolling seven-day evidence window. Task events include starting, completing and reopening work; habit check-ins and note changes are dated evidence. Longer reviews use stored daily evidence as well as available current sources. Event keys prevent duplicates within a review. The same event can appear in overlapping daily windows and in a broader review.

There is no invented completion percentage. Task starts/completions and habit check-ins support the current activity signal; note changes remain evidence without automatically implying success. An unavailable source yields an unknown assessment. Failed checks retain the last successful timestamp and retry later; after 48 hours the card displays a waiting state. Run failures are inspectable in automation history; the card does not yet diagnose why a computer missed a run.

Discovery and assessment are bounded to available recent context. Assessments send compact source descriptions, recent evidence and prior summaries with explicit coverage counts, rather than every project task and nested historical evidence. The connected-account trial reduced input from 597,559 to 35,168 characters while retaining all 16 evidence events. Discovery uses a confidence threshold and server validation of every source ID. Private note discovery uses the configured model through the local daemon. Note names, paths and bodies are not stored in the hosted Goals API. Notes get a stable `lucidity_id` in frontmatter so renames preserve links. The API holds opaque note IDs and modification observations. Private note text is excluded from hosted summaries; this deliberately limits what the progress summary can conclude from notes in this first version.

Routine checks send no notifications. Reviews open in Lucid with their goal, period and evidence within the chat transport limit. Large internal event keys are excluded, and excerpts carry source availability and coverage counts; goals also enter the existing weekly review context. Monthly/yearly reviews are stored on the goal, with no separate push delivery.

## Help requires approval

A stalled goal can receive a specific text-draft proposal with immutable scope and source IDs. Only explicit approval in the app enables execution. A new offer is blocked while one is open and for seven days after the latest offer. “Not now” cancels that proposal; pausing the goal cancels pending/running work.

The executor is tool-free: it can produce draft text for review, with no sending, publishing, task mutation or code execution. The API atomically claims each action and stores its result. A claim abandoned for 15 minutes fails and needs fresh approval rather than silently rerunning. Cancellation is polled every five seconds and forwarded to the executor.

Drafts using private notes are saved in the configured vault under a deterministic action ID; only their note ID reaches the API. A retry can recover an existing draft receipt without overwriting the user's changes. Other text drafts are stored with the goal and can be saved to notes from the app.

## Rollout and verification

Apply migration `0059_goals.sql` using the repository migration workflow before starting the new API. Ship the API before enabling Goals in a new mobile build, then update the daemon for checks and approved work. Older mobile builds receive Card Studio preferences with unknown Goals entries hidden; their writes preserve the canonical preferences. The daemon needs the updated shared/runtime packages and an available model; notes require the user's configured vault.

Implementation checks passed on 3 October 2026: 149 shared tests, 414 mobile tests, 23 Goals/Card Studio PostgreSQL integration tests, eight Goals daemon tests, package builds/types, the Android Hermes preview bundle and targeted mobile lint. Native iOS creation, editing, flip retention, approval/cancellation and large-text checks passed using the [isolated preview](../apps/mobile/scripts/goals-preview/README.md).

Android 16 / API 36.1 now passes the same core interaction flow, including explicit saves, retained flip drafts, evidence/context display, approval/cancellation and yearly goal creation. Long titles keep the actions reachable at font scale 2.0. The plain React Native debug client's packager preference opens the fixture; an Expo development-client deep link does not. A fixture-only devtools warning banner had intercepted footer taps and is now suppressed by its specific message.

The [opt-in live model trial](../apps/daemon/scripts/goals-live-trial.md) passed twice with the configured Claude subscription, four calls each. It uses synthetic data and the real API routes to verify automatic task/note discovery, a daily assessment, a concrete proposal, explicit approval, a saved private draft and no duplicate execution. The first run exposed redundant permission requests and source IDs in generated instructions; the corrected prompts keep approval in the app. Model-written drafts still require review for factual claims and usefulness.

The production API and migration are live, and this Mac runs daemon 0.8.0 with the hourly Goals job registered. The connected-account trial created one temporary goal, found the Lucidity project automatically, stored a dated assessment and opened real project, task and habit sources on iOS. Discuss with Lucid returned a complete response after the transport-size fix. The temporary goal is archived, tracking is disabled, and no real draft was approved or executed.

See [the release receipt](goals-release-2026-10-03.md) for mobile update versions, deployment identifiers and package verification. Private iCloud note navigation still needs a connected physical-device check; the computer has no selected notes vault yet. Daemon 0.8.0 is available on npm; the package platform matrix and public-registry verification are recorded in the receipt. Durable offline edit recovery, clearer explanations of missed checks and tuning the usefulness of nudges remain follow-up work.
