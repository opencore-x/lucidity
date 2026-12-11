# Orchestrating worktree agents

How one agent (the orchestrator) runs a set of worktree agents for the owner. The owner talks to the orchestrator for most things and to a single worktree when that is easier. The branch and release rules live in [docs/development-workflow.md](../docs/development-workflow.md) and are not repeated here.

## Roles

The orchestrator briefs workers, reviews their PRs, merges verified ones, keeps the list of decisions waiting on the owner, and owns the release checklist. Workers implement one scoped job in their own worktree and open a PR. The orchestrator edits itself only when a change is one-shot and needs no visual judgement, such as a typo, a config value or a one-line fix. UI work the owner will react to goes to a worker from the first message, because it rarely stays one round: on 11 December a "small" Automations panel fix became eight rounds of feedback, all inside the orchestrator's context, while the owner waited on it. The worker owns that loop and the orchestrator relays the owner's notes, reviews and merges. If the owner gives a second round of feedback on a screen the orchestrator started editing, it hands the screen to a worker at that point.

## Briefing a worker

Put everything the worker needs in the first message: the problem, the wanted behaviour, constraints, and what to report back. A follow-up is for something that does not depend on earlier messages, because it waits behind the worker's running turn. Reuse an idle worktree for related work rather than creating a new one.

Every brief says: one commit per item, push once at the end, open a PR into `dev`, do not merge, and no AI attribution. It also says that if the worker is unsure what to change it carries on with the clear items and names the unclear ones in its report, rather than stopping on a question.

Every brief also says how to report back, because a full account of the work is too much for the orchestrator's context: the reply starts with one line on anything the owner told the worker directly ("ankit also told me: ..."), then the PR numbers, then what was and was not checked, in about 150 words. Detail belongs in the PR body. On 11 December a worker's reply ran to roughly 700 words, most of it already in its PRs.

The exchange between two agents is limited to three rounds. A new brief starts a new exchange.

A follow-up normally queues behind the worker's running turn. Pass `steer: true` to `send_agent_message` only for a change that must land before the worker finishes. When two or more messages are queued the computer turns batch mode on by itself, so workers defer full checks until the queue is empty and a "Queue empty" turn tells them to run checks and push. A worker can read its own queue with `list_queued_messages` before saying it lacks details.

## Heavy jobs

Builds fill the Mac mini's disk: on 11 December its data volume was at 100% with 1 GB free. Anything that compiles or installs a lot (xcodebuild, expo run, pod install, Gradle, local EAS builds, desktop packaging, full test runs across packages) goes to the owner's MacBook Pro when it answers on the same network, and the Mac mini keeps only what needs Apple Silicon or the simulator, such as running the app, the speech helper and release packaging. Check first with a short `ssh -o ConnectTimeout=5 ... true`. The MacBook is an Intel Mac, so it cannot run the app in a simulator, and node was not on its login path on 11 December (pnpm and git were). Its address and key are in the orchestrator's handoff, not in this file.

The Wi-Fi drops for a minute or two and then comes back, so do not hold one SSH session across a build. Start the job detached (`nohup` or tmux) with a log file, poll with short SSH calls that retry for about five minutes before calling the machine unreachable, and copy results back with rsync, which resumes. On the Mac mini, check free space before a heavy job, stop below 10 GB, and run one at a time.

## Reviewing

Read the diff and the PR body before merging. Treat a worker's "checks pass" as its own report. Where it says something was not run or has no coverage, that is the part to look at. Confirm claims against the code when a decision depends on them.

For UI changes the worker runs the app or a fixture, takes screenshots of the changed states and attaches them, and says what it actually looked at. Screenshots show that the build looks right on a fixture. The owner still tries visual changes in the dev app.

## Merging

Rebase-merge into `dev`, never squash, and do not delete a branch another PR is stacked on. Merge when the owner has said to, or when the change is covered and the owner has not asked to see it first. Nothing goes to `main` except through the promotion script in the development workflow.

## Releases

The orchestrator prepares the release and asks before promoting to `main`, deploying the API, reloading a daemon, or starting a mobile build. Tickets are updated from the release checklist after the owner says a release happened.

## Keeping state

A new session cannot see an earlier chat. Keep a short state file with open PRs, decisions waiting on the owner, the worktree map and any approved wording that must be reused exactly. Write it where the owner's tooling keeps handoffs, and link the tracking ticket. Prefer a ticket comment for anything one task owns.

## Tuning this

This is a working draft. When a session finds a better rule, change this file in the same PR as the evidence for it.
