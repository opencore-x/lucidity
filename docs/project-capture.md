# Project request capture

The Projects composer accepts a short literal name or an instruction such as
“Create vacation in opencore, with packing tasks for Goa. We leave December 1st.”
Instructions must never enter the optimistic projects cache as a project name.

- Capture first writes an account/API-scoped SQLite request. A storage failure keeps
  the composer text and reports the failure; it never claims the request was saved.
- Short names go directly to a confirmed API save. Instructions use an isolated
  interpretation turn through the existing paired-computer transport. The computer
  must advertise `project-plan`, `ask`, and `turn-queue`; older computers leave the
  request pending with an update message. This checkout does not add a hosted AI
  interpreter. Model/internal service names are absent from this capture UI.
- The UI shows processing/saving spinners only while work is active, and a retained
  request with a waiting message when offline. Retries resume on reconnect, app
  foreground, and a 15-second foreground timer. The app must be open to sync.
- Interpretation receives eligible organizations, the selected organization, and
  the original capture date/time zone. It cannot inherit chat memory, conversation
  resume, workspace tools or MCP. Unknown organizations and ambiguous requests ask
  for an edit. Trip dates remain in the description unless task deadlines were
  explicitly requested. An unchanged instruction returned as the name is rejected.
- The validated plan is persisted before `/api/projects/capture` is called. That
  route creates the project and task hierarchy in one SQL statement, with normal
  organization authorization. The stable operation ID is the project primary key;
  repeated requests return that project without inserting tasks again.
- During a save, removal is unavailable until the outcome is reconciled. A pending
  interpretation can be removed without any later result creating a project.
  Signing out disposes the queue and prevents subsequent writes from its callbacks.

## Release and verification

Release the API route and updated computer runtime before the mobile update.
The new route needs no database migration. Existing plain project creation clients
continue to use their existing API. The malformed historical project is not
rewritten by this code change.

Automated coverage includes instruction routing, retained offline requests across
restart, lost-response retries, edits/clarifications, disk failure, cancellation,
account disposal, transport replay, and suppression of structured output in chat.
Executor tests cover disabled integrations; harness tests cover isolated context.
PostgreSQL integration tests apply real migrations in an isolated database and
verify task hierarchy/date conversion, concurrent retries, organization access,
and rollback of the project when a task insertion fails.

The user-approved live interpreter check passed on 24 September 2026 against
commit `ec813cd5`, using the original vacation request and capture date/time zone.
It returned `Vacation` in the supplied OpenCore organization, 9 root tasks and
38 subtasks, and December 1, 2026 as the departure date in the description.
The result passed the shared schema; all task deadlines were null. The check used
the configured Claude subscription with tools disabled and made no project/task
API calls. This verifies one real interpretation, not every possible model result.

Device acceptance checks still needed before release: native composer focus and
spinner rendering on iOS/Android, airplane-mode capture followed by reconnect,
and force-quit recovery. Interpretation is probabilistic; the automated fixtures
verify the flow and validation, not model quality.
