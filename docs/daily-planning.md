# Daily planning

Work for Lucidity #8, begun 27 September 2026. The saved HTML exploration is in
`.claude/design/day-planning/`; it is a reference for composition, not app styling.
See [native UI references](design-references/lucidity-ui.md).

## Agreed direction

- Open on a quiet greeting and a bold “What matters today?” before the task list.
- Use option 2's composition with option 1's full-width microphone action and a
  secondary typing action. Adapt to Lucidity's DM Sans, semantic colours and Expo
  UI controls, including native glass on iOS.
- Speak freely, review suggested existing-task links and new Inbox tasks, choose
  a main focus, then save. Recording starts with the first microphone tap.
- A plan is personal and dated. Planning a task changes neither its deadline nor
  its project, assignee or team priority. Today and the Deck stay accessible.
- Return to the saved plan later that day. Offer unfinished work from the previous
  plan, without automatically moving it. Preserve previous plans.
- Calendar views, external calendar sync and time blocking remain deferred.

## Implementation and commit boundaries

1. Persist private plans and stable task/occurrence links. Save new Inbox tasks
   atomically with the plan; reject conflicting edits and make retries safe.
   Test authorization, deadlines, recurrence, deletion and concurrent saves on
   isolated local PostgreSQL.
2. Add bounded speech/text interpretation using the existing decision service.
   Resolve project task numbers and accessible tasks; ambiguous matches require
   review. Interpretation makes no task changes. Preserve words on failure.
3. Add native welcome, capture, review and saved-plan screens using current
   navigation, typography, controls and voice input. Preserve drafts, support
   typing/manual selection, and keep due-date Today available.
4. Verify types, lint, focused functional tests and native layouts. Save useful
   synthetic screenshots with platform and state metadata.

## Rollout

The phone currently reads the hosted API and gets JavaScript from this workspace's
Metro on 8098. New server routes require deployment before the connected mobile
flow can use them. Do not silently redirect the app to an incomplete local API or
test destructive database operations against the shared Neon database.

Implementation status: in progress. Existing task #8 is still pending; calendar
and time-boxing parts of that ticket are outside this increment.
