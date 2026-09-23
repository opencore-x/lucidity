# Android task sheet — September 2026

The Android task sheet previously used a small React Native editor with only title,
description, status, delete, and navigation into existing subtasks. The iOS sheet's
other features had never been ported into that editor.

Expo UI provides native Android components through `@expo/ui/jetpack-compose`.
SwiftUI imports still require a platform implementation. The task sheet now uses
Compose's `Host`, `ModalBottomSheet`, `LazyColumn`, menus, text fields, checkbox,
switch, slider, and date/time dialogs with the installed `@expo/ui` 57.0.7 API.
Markdown uses the existing Android renderer inside `RNHostView`.

The sheet reuses the existing task, project, assignee, milestone, comment, reminder,
and undo hooks. The Android login flow is unchanged.

## Visual proposal — 23 September

The restored controls work, but the current stack of large cards gives status and
empty sections too much space. The owner requested a design closer to the quality
of the iOS task sheet. The [editable Figma study](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=619-7726)
explores a compact native Android layout. This is a proposal, not an implemented
or approved redesign.

- Lead with the task identifier, title, and a small status selector. Put Refresh
  and Delete in the overflow menu; preserve the existing delete and undo behavior.
- Render the description inline. An empty description needs one invitation to
  add it, rather than a titled card containing multiple empty-state labels.
- Use compact subtask rows, a progress count, and a clear add action. Preserve
  completion, nested navigation/back, reorder actions, delete, and undo.
- Group project, assignee, due date, and priority in single-line property rows.
  A visibly labelled disclosure expands milestone, parent, recurrence, and
  reminder controls within the same group. Its supporting text names those
  fields so their availability is clear.
- Put comments after task details, with a count and a compact add-comment entry.
  Preserve the existing authors, Markdown, agent attribution, and delete undo.
- Use the app's DM Sans typeface, neutral surfaces, semantic status colour,
  native menus/dialogs, and at least 48dp action targets. Allow rows and title
  text to grow with accessibility font settings.

The study includes a populated dark view, a light empty view, and an expanded
details scroll state. The expanded state isolates that part of the scrollable
content; description and subtasks remain above it. Content is illustrative.
Earlier Figma work and the current app implementation are unchanged.

Before implementation is complete, check small screens and large text, long
titles and values, the keyboard, comment expansion/composition, loading/error and
read-only states, nested-task navigation, and the full existing feature checklist
below. These interactions have not been validated by the static proposal.

| Capability             | Android behavior                                                                                                                                                  |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Title and description  | Edit and save within the sheet; description renders Markdown. Failed saves keep the editor and its draft.                                                         |
| Status and identifiers | All five statuses, project task number, and previous identifiers.                                                                                                 |
| Placement              | Project, assignee, milestone, and parent menus. Project moves clear references to the old project. Parent choices exclude self, descendants, and completed tasks. |
| Schedule               | Due date, recurrence, priority, reminder date and time. Calendar dates preserve the local day across time zones.                                                  |
| Subtasks               | Progress, completion, creation, navigation/back, delete with undo, and Move up/Move down in the native action menu.                                               |
| Comments               | Markdown, author/profile link, agent attribution, collapse/expand, creation, and deletion of your own comments with undo.                                         |
| Refresh and access     | Refresh fetches task details and related lists. Unknown access remains read-only. Network errors do not count as task removal.                                    |
| Deletion               | Existing deferred delete and undo, including an undo bar inside the native sheet.                                                                                 |

Subtask ordering uses explicit native menu actions on Android; iOS retains its
native drag gesture. Both change the same order through the same API.

## Isolated emulator preview

The preview runs the real Android task sheet and real query/mutation hooks against
an in-memory API. It uses synthetic tasks, projects, and people. It never connects
to Lucidity or Clerk. Reminder scheduling and profile navigation are recorded in
the Metro log instead of leaving the preview.

```sh
cd apps/mobile
EXPO_OVERRIDE_METRO_CONFIG=scripts/android-task-preview/metro.config.cjs \
  pnpm exec expo start --go --localhost --port 8099
adb reverse tcp:8099 tcp:8099
adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8099
```

Use Expo Go for SDK 57. The launcher includes light/dark theme, read-only access,
and a failed-save scenario. A separate Metro port keeps the preview away from the
user's running development app.

## Validation

- Mobile type check and all 247 mobile tests pass, including task removal/loading,
  access, parent cycles, project move cleanup, and date conversion regressions.
- Full Android production JavaScript/Hermes export passes.
- Android's existing platform checker still reports 26 screens/components using
  the SwiftUI compatibility shim and two unmapped icons (`icloud`, `guitar`).
  These are outside the task sheet and remain separate work.
- Android 36.1 emulator with Expo Go 57.0.9: verified Markdown rendering, title and
  description saves, status, comment creation/delete undo, subtask creation,
  completion, nested navigation, reorder/delete undo, root task delete/undo,
  author profile navigation, placement menus, project
  moves, date/time dialogs, recurrence, priority, and clearing a due date.
  Failed saves retain the draft and support retry; read-only tasks hide mutation
  actions and disable field changes. Both light and dark themes were inspected.
- Emulator mutations use the synthetic API above. Production API integration,
  physical-device checks, store submission, and deployment remain separate steps.
