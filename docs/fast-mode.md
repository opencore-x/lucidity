# Fast AI: what you can say

Fast AI is the command side of the Lucid button: say one instruction and the app carries it out, with Undo. This page lists what it understands today, where each kind of instruction is read, and the traps that cost time while building it. Read it before adding a phrase, so nothing here gets rediscovered.

Tapping the lightning button opens the pill and starts the microphone automatically, including
when reopening it. No second tap is needed. The pill shows “Getting ready…” during microphone
setup, then “Listening…” when speech is actually being captured. A permission or model error is
shown in the pill so it can be corrected and retried. If recognition ends before hearing any words, the open interaction resumes listening automatically. Fast AI has no separate Chat icon, whether the handoff trial is enabled or disabled; long-press the navigation button for direct Chat.

Most instructions never leave the phone. `packages/shared/src/commandLocal.ts` reads them (`resolveLocalCommand`, `addedTaskWords`, `taskEdit`) and `apps/mobile/hooks/useActCommands.ts` carries them out with the same React Query mutations the app's buttons use. Only what the phone can't read with certainty goes to Jev through `POST /api/commands` (`packages/decisions/src/command.ts`), which costs a call and one to two seconds. Design notes and timings for the Jev side are in `docs/jev-decisions.md`.

Every instruction is recorded in `command_events` for accounts with a `smart_capture` grant, and read back with the MCP tool `get_command_events` or `pnpm fastmode:log --since 6h`. The daemon's Fast AI review reads the same rows. The examples below that carry a date came from that log; see "Reading the log" at the end.

The [automatic handoff trial](fast-agent-trial.md) starts each new button interaction in Fast AI. When Jev returns `lucid`, the request continues with the computer's Chat agent and the pill names that agent. Follow-ups stay in Chat until the pill closes. Long-press the navigation button to enter Chat directly. Enable or disable **Automatic handoff trial** in Voice settings; development builds start with it enabled, release builds require opting in.

## Going places

Read on the phone, in 1 to 3 ms.

| Said | Does |
| --- | --- |
| "open projects", "take me to my milestones please", "go home", "get to the inbox" | Goes to that screen |
| "open voice settings", "settings voice", "open organization settings", "open API" (the API key screen) | A screen inside another, by its name or with its parent's |
| "open Lucidity", "open the Q3 launch milestone", "open nucleus soft" | A project or milestone by name, misheard names repaired first |
| "open Neucleosoft procurement", "standups for OpenCore" | A place that belongs to an organization |
| "open the first task", "the second one", "open the last project" | Counted on the screen, top to bottom |
| "go back", "back to the previous screen" | Out of the task sheet a level first, then back a screen |

Going somewhere closes an open task sheet first. The sheet covers every screen, so on 2026-09-26 "Dashboard" changed the screen behind it and looked like nothing had happened.

## Searching tasks by a word

"show me the task that has SST in it", "show the tasks that have Vande Bharat in them". Read on the phone (`taskSearchWords`): it opens Tasks with the words in the search bar, and nothing is picked, opened or changed. "open the second one" then counts the results, as on any list. The words are searched as heard, without name repair, so "SST" and "SSD" stay different.

Only "show (me) the task(s) that has/have ... in it/them". Words that describe a task ("comments", "a due date", "the most subtasks", "high priority") and more than six words go to Jev, as does "show me the SST task", which may mean one particular task. With more after the search ("... and mark it done") the whole sentence goes to Jev, since the phone has picked no task for "it". The results are the Tasks screen's own: top-level tasks only, matched on title, description, number and comments.

## Adding

"add buy milk tomorrow to the shopping list", "remind me to water the plants at six", "create a task called review the PR". The phone reads the date and project the way the composer does, and on a project or milestone screen the task lands there. "add a new task" asks "What should the task say?" and the next words are the answer. Anything unsure (several tasks at once, "new york trip") goes to Jev.

## The task that's open

With a task open in its sheet, "it", "this" and "the task" mean that task. All of these run on the phone, can be undone, and read the task from the cache rather than the sheet's copy (which is the task as it was when opened).

| Said | Does |
| --- | --- |
| "make it due Friday", "push it to next monday", "remove the due date" | Due date |
| "move it to Lucidity", "put this in the inbox" | Project |
| "mark it done", "reopen it", "open it again", "start working on it" | Done, reopened, in progress |
| "mark it blocked", "put it on hold", "unblock it" | Blocked, deferred, pending |
| "delete this task" | Moves to Trash; Undo restores it |
| "close the task", "close it down" | Closes the sheet |
| "add a comment saying the plumber comes at 5", "comment: looks good" | Comment, in the words said |
| "add a subtask call the hotel", "add subtasks pack, book flights and call the hotel" | One subtask, or one per item when "subtasks" is plural |
| "rename it to Book the Vande Bharat", "change the title to ...", "call it ..." | Title |
| "add a description take the 6 AM train" | Writes one, or adds to the end of the one there |
| "change the description to ...", "add ... to the description", "clear the description" | Replaces, appends, clears |
| "make it high priority", "mark it urgent", "priority 3", "it's low priority" | Priority |
| "make it repeat weekly", "this should repeat yearly", "make it a monthly task", "stop repeating it" | Repeat |
| "remind me tomorrow at 9", "remind me in 30 minutes" | One-time reminder |
| "remind me the day before at 10pm", "remind me two days before at 22:00" | Reminder rule for every occurrence of a repeating task |
| "remove the reminder" | Clears both one-time and repeating reminders; Undo restores both |
| "add it to the Q3 launch milestone", "move it to Q3 launch", "take it out of the milestone" | Milestone |
| "read the description", "read the comments", "read it to me", "what does it say" | Reads it out, cut near 600 characters |

Priority has no named levels anywhere else in the app, so the words land on the task sheet's 100 to 1000 slider, where lower comes first: urgent, top or critical is 100, high or important 200, normal 500, low 800, lowest 1000. "priority 3" is 300, since 1 to 10 are the slider's steps. A bare number needs the word "priority", because "make it 5" could be a time.

The same rules as the sheet apply and are said out loud rather than passed to Jev: repeating needs a due date, a milestone must be in the task's own project, and a reminder can't be in the past. A reminder given a day but no time is set for 9 AM, 2 PM for "afternoon", 6 PM for "evening" and 8 PM for "tonight".

With a dated birthday task open, say “Make it repeat yearly, then remind me the day before at 10pm.” The steps execute in order against the open task. With no task open, Fast AI asks which recent task to use. Relative reminders need an explicit clock time, use the repeating task’s fixed timezone, and replace a one-time override. The confirmation names the timezone. “The day before at 10” asks for AM/PM rather than guessing. An older phone is told to update before receiving a recurring-reminder command.

Leaving the words out asks for them, and the next words answer: "add a comment" asks "What should the comment say?", "rename it" asks "What should it be called?", "add a reminder" asks "When should I remind you?", "add a due date" asks "When is it due?".

## With no task open

The edits above said without naming a task ("add a comment saying ...", "mark it blocked") need a task to land on, and with none open they don't go to Jev. Due date, project, done, reopen, start and delete are the exception: those still go to Jev, which reads "it" as the task the last instruction touched. That includes "open again" said after the task's sheet has been closed. Before this rule, "Add a comment that" and "Add a description Segovia one day Bharat train" each made a junk task on 2026-09-25. Fast AI instead offers the tasks it just acted on as a "Which task?" choice; tap one or say "the first one". With none, it asks for the task to be opened first. "Read the description of the first task" counts the task on screen, and "close the task" answers "No task is open."

## Projects

Read on the phone, by name or as "this project" on a project's own screen ("archive it" there too).

| Said | Does |
| --- | --- |
| "rename the project vacation in goa to Goa trip", "rename this project to Goa 2026" | Renames it, with Undo |
| "archive vacation in goa", "archive this project" | Archives it, with Undo |
| "delete the project vacation in goa", "delete this project" | Asks first |

Deleting a project deletes every task in it on the server, with no undo, so Fast AI asks the same question the project sheet does ("Delete "Vacation in goa" and all 2 of its tasks? That can't be undone.") and offers archiving beside it. "yes" or "delete" picks the delete, "archive it" the archive, and a position works as for any choice. "delete a project" asks which one; a name that matches none says so. An archived project is hidden from the phone's list, so it can't be named until it is unarchived. "Delete the project vacation in Goa" came back unclear from Jev on 2026-09-25, before any of this existed.

## Asking what is due

The phone reads these shapes itself (`listQuestion`) and asks the API for the rows with `list` set on `POST /api/commands`, which skips Jev: no model call, nothing counted against the daily cap. The reply and the count are written by the same code (`answerList` in `apps/api/src/routes/commands.ts`) whoever read the question. The account still needs Fast AI turned on, as for anything else sent to the API.

| Said | Asks for |
| --- | --- |
| "which tasks are due today", "how many tasks are due today" | Due today or overdue |
| "what's due tomorrow", "show the tasks due tomorrow" | Due tomorrow |
| "what's due this week", "how many are due this week" | Due in the next seven days |
| "which tasks are overdue", "show my overdue tasks", "how many overdue tasks do I have" | Overdue |
| "what's in my inbox", "how many task do I have in inbox" | Open in the Inbox |

They start with "what", "which" (which needs its noun: "which tasks"), "how many", "show", "list" or "tell me", and end on the set. Anything more ("due this week in Lucidity"), another time ("next week") or another set (done today, recently added, one project) goes to Jev as before. A bare "due this week" sets the open task's date. "What's due today?" and "what is due today" still open the Today screen, since places are read first.

An API without this ignores `list` and asks Jev; its trace comes back and the row is recorded as Jev's.

## Asking Jev

Anything naming a task by its words rather than "it" goes to Jev, which picks from candidates the API gathers (on screen, recently touched, sharing its words, on the days it names): "complete car wash", "delete the task book flight tickets", "open socks", "move the railway task to Friday". Lists too, when the phone doesn't read the shape above: "what's due this week in Lucidity", "what did I add recently". Asked "how many", the answer leads with a count of the whole set and names the first three: "30 tasks open in your Inbox: ..." (live, 2026-09-26). The same question on 2026-09-25 got five names and "15 more", because the list stops at 20.

Every open-task edit above also works on a task named this way, through one `edit` action with a second question for which edit. These came back right from live Jev on 2026-09-26, each in about a second:

| Said | Step |
| --- | --- |
| "add a comment to Kokoro TTS on Android saying try the CoreML export first" | comment, "Try the CoreML export first" |
| "add subtasks to Kokoro TTS on Android: export the model, measure latency and ship it" | three subtasks |
| "rename Kokoro TTS on Android to Kokoro voice on Android" | rename |
| "add a description to Kokoro TTS on Android saying use the executorch build" | description, added to the end |
| "mark Kokoro TTS on Android blocked", "put Kokoro TTS on Android on hold" | blocked, deferred |
| "make Run test on every K-series model for Jaquar high priority" | priority 200 |
| "make the Kokoro TTS on Android task repeat every week" | repeat weekly |
| "remind me about Kokoro TTS on Android tomorrow at 10 am" | reminder, tomorrow at 10 AM |
| "read the description of Kokoro TTS on Android" | read out on the phone |

Jev never writes words. For a comment, subtask, title or description, code cuts the sentence at every place the words could start ("saying", a colon, "to", after the task's own name, after the command) and Jev picks one of those cuts. Priority and repeat are read from the words by the same code the phone uses (`priorityIn`, `frequencyIn`), and a reminder's time is one of the dates code already worked out. A milestone must be in the task's own project, which the API checks, since Jev only sees names.

Two rules make up for Jev being unsure where the words already agree. When the sentence names exactly one kind of edit ("remind", "subtasks", "blocked"), that kind stands even if Jev's pick for which edit was low: "remind me about X tomorrow" came back as none at 0.20. And a task named word for word is the one edited when Jev picks no task, as "add subtasks to Kokoro TTS on Android: ..." did at 0.63. A sentence naming two kinds ("add a comment saying this is important") is left to Jev.

The phone reads an edit that names another task ("add a comment to car wash saying ...", "rename car wash to wash the car") as not its own, even with a sheet open, and passes it to Jev. And if Jev ever answers "add a comment ..." with a new task, the phone refuses it.

## Traps that cost time

- "close" read as "complete". "Close the task" completed a task on 2026-09-26, because `COMPLETE_THIS` listed "close". Close now closes the sheet.
- Anything starting "add" read as a new task. `addedTaskWords` is the last reader in the chain, so every edit phrase starting with "add" needs to be caught by `taskEdit` first and listed in `NOT_A_TASK`, or it becomes a task called "Comment that".
- A regex alternation for "it" that lists "this" before "this task" matches "this" and leaves "task" in the comment. `THIS` lists the longer forms first.
- The sheet's title didn't change after a rename from Fast AI while its status did. The title is a concatenated SwiftUI `Text`, which keeps its first string when only a child's text changes; it is keyed on the title now.
- "Which task?" found nothing on the Dashboard: `findTask` reads only lists already cached, and the Dashboard loads none. Recent tasks are loaded like any step's task.
- "remind me to ..." is a new task, not a reminder, and stays that way.
- "add buy socks tomorrow" sent to Jev reads as rescheduling the existing task "Socks" (0.56 to 0.70, with the old prompt as well as the new). The phone reads that phrase itself, so it only matters for adds the phone isn't sure of.
- Jev's gateway answers a quick run of calls with 503 or 429. Space live test calls a few seconds apart.

## Adding a phrase

A new edit touches, in order: the pattern and its test in `commandLocal.ts` and `commandLocal.test.ts`; a step in `ExecutableStep` in `packages/shared/src/commands.ts`; `stepForEdit`, `execute` and `describe` in `useActCommands.ts`; the tone in `toneOf` in `components/act/ActPill.tsx`; `QUESTIONS` and `answerTo` if it can ask for a missing part; `phoneOnlyEdit` if Jev can't do it; and this page. Run `pnpm --filter @lucidity/shared test`, then check it in the simulator.

## Trying it in the simulator

The simulator can't run speech recognition, so type: long-press the Speak button on the pill, type into the "Fast AI" prompt and tap Go. Use your own Metro on a spare port with `-RCT_jsLocation` (see CLAUDE.md), never 8090. Sign in with `apps/mobile/scripts/dev-signin.sh`; in a Conductor worktree run it with `NODE_PATH` pointing at `node_modules/.pnpm/dotenv@*/node_modules`, or it fails without printing anything. An account with no paired computer and no grant is enough for everything the phone does, and records nothing in `command_events`.

## Reading the log

`pnpm fastmode:log --since 6h` (or `30m`, `2d`, an ISO time) prints what was said, grouped by sentence, using the daemon's key from `~/.lucidity/config.json`. The first line is the summary a review starts from: rows, sentences, the share the phone read, Jev's median and slowest turn, and every outcome that wasn't done. `get_command_events` prints the same.

Each sentence is headed with when, the screen, its title, and the task open in its sheet (or "no task open"). Each row under it has a short id, what was heard, who read it and with which rule (`taskEdit:comment`, `addedTaskWords`, `resolveLocalCommand:open`, `answer:comment`, `projectEdit:deleteProject`, `jev`), what it did and to which task or project, the outcome, the time, which earlier row's question it answers ("answers #7fbb21"), and for Jev its answers with confidences ("action=edit@0.80 edit=remind@0.23"). A development build logs every row as `[act:event]` in Metro, so a simulator run shows exactly what would be recorded, even for an account without a grant.

Rows recorded before 2026-09-26 have none of the trace fields. For those, which task was open has to be worked out from the rows before it, which is how the "Close the task" misfire was found.

## The review

The daemon's builtin "Fast AI review" (`apps/daemon/src/jobs/fastModeReview.ts`) checks every two hours and runs a model when 15 sentences have been said since the last review, 3 went wrong, or a nonempty sample has waited 24 hours. Empty samples cost nothing. It reads the Lucidity checkout with read-only tools to make each change exact, and files each proposal as a "Fast AI: ..." task in the Lucidity project with the quoted sentences, the change and its risk. A proposal carries a stable key written into the task ("Review key: `ordinal-mile`"); when the same issue comes up again while that task is open, the new evidence is added to it as a comment instead of a second task. Where it got to is kept in `~/.lucidity/fastmode-review.json`.

Reviews use `updated_since` so an agent reply that finishes after the previous review is still included. Handoff rows share the Fast instruction's `turnId`, link its event with `replyTo`, and distinguish automatic from manual transfers. Their elapsed time starts with the original Fast request. `answered` means a reply arrived, not that the requested work was verified complete. A handoff or clarification is not itself a defect; the review looks for blocked computers, incomplete replies, cancellations, unnecessary transfers, repeated requests and duplicate actions.

It replaced an agent automation that reported every six hours whatever had happened, and whose reports waited to be read: on 2026-09-26 two sat unreviewed while one had found the stale "it" and "second mile" bugs.

The next step, not built yet: the review opens a draft PR that adds each failing sentence as a test in `commandLocal.test.ts` (written the way the existing ones are, "said to Fast AI on 2026-09-25") together with the fix, so a misread sentence becomes a permanent regression test and the owner only approves or rejects.
