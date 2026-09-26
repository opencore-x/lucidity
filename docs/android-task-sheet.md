# Android task sheet — September 2026

The Android task sheet previously used a small React Native editor with only title,
description, status, delete, and navigation into existing subtasks. The iOS sheet's
other features had never been ported into that editor.

Expo UI provides native Android components through `@expo/ui/jetpack-compose`.
SwiftUI imports still require a platform implementation. The task sheet now uses
Compose's `Host`, `ModalBottomSheet`, `LazyColumn`, menus, text fields, toggleable
surfaces, slider, and date/time dialogs with the installed `@expo/ui` 57.0.7 API.
Markdown uses the existing Android renderer inside `RNHostView`.

The sheet reuses the existing task, project, assignee, milestone, comment, reminder,
and undo hooks. The Android login flow is unchanged.

## Approved layout — 23 September

The owner approved the [compact Figma study](https://www.figma.com/design/OGXz2VEZ5ty3otbhbK7V7X/Lucidity?node-id=619-7726)
and requested Android implementation. The native sheet now follows this layout,
replacing the large stack of cards while retaining the existing data and mutation
hooks. The implementation is in the shared draft PR; it has not been released.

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
  Posting expands the comments. Preserve the existing authors, Markdown, agent
  attribution, and delete undo.
- Use the app's DM Sans typeface, neutral surfaces, semantic status colour,
  native menus/dialogs, and at least 48dp action targets. Allow rows and title
  text to grow with accessibility font settings. Below 360dp or at 130% text
  size and above, property labels and values stack vertically to avoid splitting
  labels into fragments.

The study includes a populated dark view, a light empty view, and an expanded
details scroll state. The expanded state isolates that part of the scrollable
content; description and subtasks remain above it. Content is illustrative.
Earlier Figma work remains available for comparison. On 26 September the owner
requested the same discussion order on iOS: description, subtasks, placement and
scheduling settings, then comments. iOS keeps its native grouped sections and
separate Delete Task footer; Android already follows this order.

Priority keeps its exact numeric value and expands the existing native slider.
A selected due date opens Change date / Clear due date; clearing it also clears
recurrence. Reminder expands its add/off and native date/time controls. Explicit
subtask overflow buttons preserve reorder and delete actions alongside completion
and nested navigation.

The task sheet has local light/dark surface tokens, leaving other Android screens
unchanged. Optional Markdown typography props give descriptions and comments the
same DM Sans scale; other renderer callers keep their defaults. Icons use the
approved Lucide artwork through native `Icon` controls; see
`apps/mobile/assets/icons/task-sheet/README.md` for source and generation details.

### AI comment marks — 23 September

Both platforms now show the Claude mark or LobeHub Codex logo beside the person
the agent acted for, with “via Claude” / “via Codex” labels and accessible icon
descriptions. Historical comments without a recorded provider show neutral
sparkles and “via AI”; legacy `source: 'claude'` also meant Codex and cannot
identify the provider. Human comments retain their existing avatar/profile links.
Artwork is bundled locally and supports both themes.

The API persists optional `agentProvider` only for comments already attributed
to an agent. The MCP tool accepts `agent_provider`, or resolves known provider
client names for an AI comment. Unknown/multi-provider hosts need the explicit
field. This is caller-reported display metadata, not a verified identity.

The 26 September extension records optional `agentModel` and `agentClient`, supplied
through MCP as `agent_model` and `agent_client`. Both platforms show the model name
when supplied and the host app in parentheses. The logo still comes from the
explicit provider; a model or host name does not guess a logo. Apply migration
`0049_comment_agent_context.sql` before releasing this API extension. Human
comments ignore agent metadata, and content edits cannot rewrite attribution.

The observed Conductor star was traced to an older MCP executable configured in
Codex, from the `automations-5ff504a` preview. That tool schema lacked
`agent_provider`; recent production comments consequently had a null provider.
This is an outdated integration path, not evidence that Conductor needs a logo.
Updating the mobile artwork alone cannot recover missing historical metadata.

Apply migration `0044_comment_agent_provider.sql` **before deploying the API**.
Then release the MCP server and mobile app. Older APIs/mobile clients remain
compatible with the optional field; historical comments are not reclassified.
The migration was exercised only on disposable local PostgreSQL, not production.

Validation: 250 mobile tests, 14 MCP tests, and 8 focused API attribution tests
pass, including real database creation/list/edit and MCP transport with Claude,
Codex and unknown clients. Mobile/API type checks, MCP build, and iOS/Android
production Hermes exports pass. Focused mobile lint has zero errors and three
existing iOS task-sheet warnings. Android preview covers Claude, Codex, unknown
AI and human comments, both themes, accessible marks and author navigation.
iOS runtime visual verification remains pending.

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
the Metro log instead of leaving the preview. It loads the app fonts and includes
an empty task as well as the populated task.

```sh
cd apps/mobile
EXPO_OVERRIDE_METRO_CONFIG=scripts/android-task-preview/metro.config.cjs \
  pnpm exec expo start --go --lan --port 8099
adb shell am start -a android.intent.action.VIEW -d exp://10.0.2.2:8099 -p host.exp.exponent
```

Use Expo Go for SDK 57. The launcher includes light/dark theme, read-only access,
and a failed-save scenario. A separate Metro port keeps the preview away from the
user's running development app.

## Validation

23 September layout follow-up:

- Mobile type check, 247 tests, focused task-sheet/preview/icon-generator lint,
  and the full Android production Hermes export pass. The touched Markdown
  renderer has the same 12 pre-existing ref-cache lint warnings as `HEAD`, with
  zero errors. All 18 local icon assets are nonempty and included in the export.
- Android 36.1 / Expo Go 57: checked dark/populated and light/empty views, inline
  description editing, title save failure/draft retention/retry, status choices,
  subtask completion/creation/reordering/nested navigation, comment creation and
  delete/undo, refresh, assignee/milestone/parent menus, due date save/clear,
  recurrence, numeric priority, reminder add/off and date/time dialogs.
- Read-only tasks retain their data without mutation actions. At 360dp and 150%
  system text size, long titles/subtasks wrap and expanded property rows stack
  their labels/values. The emulator's display and font settings were restored.
- All task mutations above used the isolated synthetic API. Store publication,
  physical-device checks, and production task mutation remain separate steps.

Earlier feature restoration checks:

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
