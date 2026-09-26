# Recurring tasks and reminders

Status: proposal, 26 September 2026. This records the recommended direction for
Lucidity #23, not an implemented or approved database migration. Notification
delivery is tracked under #460; subtask recurrence under #24. Calendar work (#32)
is deferred by the owner.

## Problem and current behavior

The owner's example is a birthday every 25 September, with a reminder at 22:00
on the previous calendar day in Asia/Kolkata. Completing one year's task should
have a visible result and should not stop reminders for future years.

The current implementation at `0a1f9885` does the following:

- `apps/api/src/routes/tasks.ts`, `PATCH /:id/complete`: updates the same recurring
  task row to `pending`, replaces its due date, and clears `completedAt`. The task
  UUID, project, task number, and comments stay the same. No completed occurrence
  is retained. All descendants are also reset to pending with the parent's date.
- `calculateNextDueDate` chooses the next matching date after the server's today,
  rather than after the occurrence being completed. For example, completing a
  yearly task due 25 September 2027 on 26 September 2026 leaves it due in 2027.
- The completion route does not advance `reminderAt`.
- `apps/mobile/hooks/useTasks.ts`, `useToggleTask`: optimistically marks the task
  complete, then bases reminder handling on the cached task instead of the API
  response. In the ordinary completion flow it cancels the phone's reminder,
  even though the server has reset the recurring task to pending.
- `apps/mobile/lib/notifications.ts` schedules one local notification at an
  absolute timestamp. It does not schedule an annual notification series.

Consequently, yearly repeat currently advances task dates on completion, but
does not provide dependable yearly reminders. A saved reminder timestamp is not
proof of a notification being scheduled on a particular phone. Completion in
another client also needs notification reconciliation (#460).

## Relevant product precedents

These are documented product behaviors, not claims about competitors' internal
database tables or IDs. Sources were checked on 26 September 2026.

| Product | Documented behavior | Useful lesson for Lucidity |
| --- | --- | --- |
| [Todoist](https://www.todoist.com/help/todoist/features/complete-a-task-with-a-recurring-date-dmI6SVqdP) | Completion advances the task in its existing project and records completed occurrences. Stopping forever is a separate action. | Preserve task identity and completion history; make stopping repetition explicit. |
| [Microsoft To Do](https://support.microsoft.com/en-au/todo/troubleshoot-reminder-issues-in-microsoft-to-do-for-android) | Its reminder troubleshooting guide says the preceding task must be completed before the next task in the series is created. | Distinguish completing an occurrence from ending a series. Completion-dependent creation alone is unsuitable for birthdays that must keep reminding even when unchecked. |
| [Google Tasks](https://support.google.com/tasks/answer/12132599?hl=en) | Completed tasks remain under Completed; the next instance appears on its specified date. Editing one task versus the series and stopping repetition are distinct actions. | Model individual occurrences and the series separately. |
| [Evernote](https://help.evernote.com/hc/en-us/articles/1500003792141-Tasks-Overview) | Tasks live in notes, are also accessible centrally, and support recurring due dates and reminders. | Keep the surrounding context when a task repeats. This overview does not establish its completion or ID behavior. |

[Google Keep reminders now use Google Tasks](https://support.google.com/tasks/answer/16540694?hl=en),
so Tasks is the relevant Google recurrence reference. The existing #23 wording
"create new task instance ... like Todoist" should not be read as evidence that
Todoist creates a new independent project task each time.

[Todoist also distinguishes scheduled-date and completion-date recurrence](https://www.todoist.com/help/todoist/features/introduction-to-recurring-dates-YUYVJJAV).
Lucidity should expose that distinction in plain language, with explicit behavior
rather than copying all of Todoist's date-parsing exceptions.

## Recommended model

Keep the existing task as the stable identity and store occurrences beneath it.
The following is a conceptual model, not a final schema:

| Record | Responsibility |
| --- | --- |
| Task / series | Stable task UUID, project number, title, context, recurrence anchor and timezone; whether repetition is active. |
| Occurrence | Its own internal ID, series ID, original scheduled date, any rescheduled date, status, and completion timestamp. Retain historical records. |
| Reminder rule | Relative calendar-day offset, local clock time, and timezone; derive an absolute delivery instant for each occurrence. Support a separate one-time reminder explicitly. |

A task in a project keeps the same `#N`. Each year's occurrence gets a distinct
internal ID, allowing history, undo, and notification links to identify that
specific year. Series comments remain attached to the task; occurrence-specific
activity is attached to the occurrence. Repeating does not duplicate the entire
task or allocate a new project number each year.

There are two recurrence modes:

- **On a schedule:** every 25 September, or every Monday. Occurrences and reminders
  continue independently of completing earlier ones. Unfinished occurrences stay
  distinguishable from completed or explicitly skipped ones; missing a year does
  not silently count as completion or block the next reminder.
- **After completion:** for example, replace a filter 90 days after it was last
  replaced. The next due date is calculated from completion. This can follow the
  fixed-schedule work without blocking the birthday fix.

For the birthday example, store "previous calendar day, 22:00, Asia/Kolkata" as a
rule, rather than an elapsed-hours offset from an arbitrary midnight timestamp.
Keep date-only due dates separate from notification instants. Calendar UI is not
needed for either mode.

## Completion and reminder contract

1. Completing an occurrence records it as done and shows a confirmation such as
   "Completed for 2027 · Next: 25 Sep 2028", with Undo. The history retains 2027.
2. Completing early still completes the explicitly selected occurrence. It cannot
   return the same year or advance an unrelated overdue occurrence. Completing an
   old occurrence must not disturb a later one already in progress.
3. Cancel only that occurrence's pending alerts. Derive reminders for eligible
   future occurrences from the series rule. Creating future fixed-date occurrences
   must not depend on a completion request or the app being opened that day.
4. Provide separate actions for Skip this occurrence, Stop repeating, and edits
   to This occurrence or This and future occurrences. Preserve existing history.
5. Completion requests identify the occurrence and desired state. Repeated taps,
   retries, and two devices cannot advance twice. Use transactional updates and
   uniqueness for series plus occurrence identity; do not use a blind toggle.
6. The notification path must reconcile authoritative occurrence state after
   create/edit/complete/undo, cross-device changes, and account changes. Local
   notifications and any later server delivery must avoid duplicate alerts and
   open the right occurrence. Delivery architecture remains part of #460.

Avoid changing the dates of every descendant on parent completion. #24 should
define reusable checklist items versus independently scheduled subtasks before
the existing blanket reset is replaced.

## Acceptance examples and rollout

| Scenario | Expected result |
| --- | --- |
| Birthday due 25 Sep 2027 | Reminder resolves to 24 Sep 2027 at 22:00 Asia/Kolkata. |
| Complete that occurrence, including early completion | 2027 is retained as done; the next birthday is 25 Sep 2028 with reminder 24 Sep 2028 at 22:00. Task identity and project number stay stable. |
| Leave 2027 unfinished | 2028's occurrence and reminder still happen; 2027 remains distinguishable as unfinished. |
| Complete twice or retry offline | Only the targeted occurrence changes; 2028 is not accidentally completed. |
| Stop repeating | Future occurrences and alerts stop; history remains. |
| Undo completion | Restore only that occurrence and reconcile its future alert; do not replay past alerts or remove subsequent completed history. |

Before implementation, specify leap-day and month-end policies and how travel,
timezone changes, and daylight-saving gaps/overlaps affect local reminder times.
Keep the original recurrence anchor so February clamping does not permanently
turn a 31st-of-the-month task into a 28th-of-the-month task.

Implement #23 with schema/API and completion UI together, then coordinate delivery
and device verification with #460. Cover the examples above with recurrence and
concurrency tests, plus actual notification delivery with the app closed. Migrate
existing tasks without inventing past completion records. Preserve existing
absolute reminders as one-time reminders unless the user explicitly chooses a
repeating rule; review compatibility with old mobile, web, and MCP clients before
changing completion semantics.
