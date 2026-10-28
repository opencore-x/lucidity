# Task sheet and MCP parity

The 26 October 2026 audit compared the iOS task sheet (`apps/mobile/components/TaskSheet/GlobalTaskSheet.tsx`), Android sheet (`TaskSheetContent.android.tsx`), recurrence sections, Smart Capture controls and goal-link hook with the task API and MCP catalog. Assignees were stored and shown by the app but absent from MCP. Several clear operations and secondary actions were missing too.

| Task-sheet field or action | MCP access |
| --- | --- |
| Title, description, status, priority | `create_task`, `update_task`, `get_task`; description can be cleared with `null` |
| Project, milestone | `list_projects`, `list_milestones`, task create/update; `null` clears either field, including moving to Inbox |
| Assignee picker | `list_task_assignees`; create/update by `assignee_id` or exact `assignee_handle`; `null` unassigns |
| Tasks assigned to a person | `list_tasks` with `assignee_id` or `assignee_handle`, retaining API access checks and pagination |
| Parent, subtasks and manual order | `list_tasks(parent_task_id=...)`, `create_task(parent_task_id=...)`, `update_task(parent_task_id=...)`, `reorder_tasks`; `null` detaches a parent |
| Due date | Task create/update; `due_date: null` clears it |
| Repetition, anchor and timezone | Task create/update with `recurring_frequency`, `recurrence_anchor`, `recurrence_time_zone`; `null` stops repetition |
| One-time and recurring reminders | Task create/update with `reminder_at` and `recurring_reminder`; either accepts `null` |
| Occurrence history, complete, skip, undo, change one occurrence | `list_task_occurrences`, `update_task_occurrence`, `complete_task`; preserve the selected occurrence ID on retries |
| Personal goal links | `list_goals`, `get_goal`, `list_task_goals`, `set_task_goal`; writes use an explicit desired link state and current goal revision |
| Smart suggestions and duplicate reference | `get_task_suggestions`, `review_task_suggestions` (apply, dismiss, undo, acknowledge); read the referenced duplicate with `get_task` |
| Comments, exact replies and deletion | `list_comments`, `create_comment(reply_to_id=...)`, `delete_comment` |
| Activity | `list_task_activity`, with pagination |
| Delete and undo deletion | `delete_task`, `list_task_trash`, `restore_task` |
| Task number, former identifiers, creator, assignee identity, timestamps, date precision, subtask counts, recurrence state, capture provenance and elapsed time | `get_task` includes the complete API task object and comment objects beside its readable summary |

Close, expand, navigate to a parent, open a profile and open the Code handoff are client navigation controls. MCP supplies the underlying records; repository execution still uses the existing Code routing path. Timer state is readable task metadata, but timer controls are not present in either audited sheet. This audit does not add a new coding or time-tracking workflow.

API-owned identifiers, timestamps, provenance, revision counters and computed counts are read-only metadata, not editable task properties. Full API objects are retained in `get_task` so adding metadata no longer silently drops it from the model's view. Smart Capture suggestions and goal links retain their existing private scope. Task and project authorization still applies to all reads and writes.

The 28 October release checklist audit found that parent filtering and edits already worked, but reading a parent hid its children in the readable response and list pagination had no structured metadata. `get_task` now includes the first 50 direct children when the API reports visible children, with IDs, status and child progress. Set `include_subtasks=false` for just the task and comments. Follow `subtasks.hasMore` using `list_tasks(parent_task_id=..., offset=subtasks.nextOffset)`, then continue with each returned `nextOffset` until `hasMore=false`. Call `get_task` on a child for its full description, comments and next level; the first page is not the whole descendant tree.

`list_tasks` returns readable parent links and subtask progress plus a structured page (`tasks`, `total`, `hasMore`, `nextOffset`), also included as JSON text for clients that only consume text. Compact rows omit descriptions and comments. Parent and root-only filters cannot be combined. Creating a child requires the parent's project ID (omit it only for an Inbox parent); the API rejects cross-project parents and cycles. Update, completion, trash and restore use each child's ordinary task ID and retain existing API authorization. No new hierarchy endpoint or database migration is needed.

The transport regression exercises populated fields, explicit null clears, assignee lookup, metadata preservation, comment reply IDs and each newly exposed action. API integration tests cover assignee/subtask filters, pagination, roster access and task updates during a shared invocation. When adding a task-sheet control, update this mapping and exercise its MCP payload and returned data in the same change.
