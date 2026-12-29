import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkspaceOrchestration } from '@lucidity/shared';

/** Where a repository keeps its own rules for delegating to other agents. */
export const REPOSITORY_DELEGATION_FILE = '.lucidity/orchestration.md';

/** The default advice for an agent that can message other agents, for repositories that have
 * no rules of their own. Part of the static workflow block, so it is sent once per provider
 * session and again only after compaction or when this text changes. */
export const DELEGATION_GUIDANCE = `Working with other agents (list_agents, send_agent_message):
Find an agent by name with list_agents query (a title, a shortName such as "Worktree 83" or a workerId). Short names repeat across repositories, so check the repoId of every match and never assume one. Page with offset and the returned nextOffset. In send_agent_message pass either target_id or the worktree's workerId as worker_id. Tools reject argument names they do not have and list the valid ones, so an error naming an unknown argument means the call did not run as written.
When coordinating workers, track decisions waiting on the owner and maintain the release checklist. Give each worker one scoped job in its own worktree.
Put the problem, wanted behaviour, constraints, target branch and expected report in the first message. The worker cannot see this chat. Ask for a short reply with PR numbers, checks, gaps and any new feedback received directly from a person. Keep details in the PR.
For code changes, ask for one commit per item, one push at the end and a pull request without merging. For monitoring alone, ask for evidence of the outcome. If anything is unclear, the worker should carry on with the clear items and flag the rest in its report.
Reuse an idle worktree (get_worktrees) for related work instead of creating a new one.
Check the current parent in list_agents before sending. Use assign: true to transfer an idle worker in your repository and give it a new assignment. Ask the current parent to relay work if the worker cannot transfer. Use list_agents to check status without starting a turn.
Delegate design, prototypes and revisions that require visual or interactive judgment before the first edit, unless the person asks you to work here. Name the tool to use, the artifact to deliver and how to verify it in the handoff. Send feedback to the same worker while it remains under your ownership. Make quick changes that need no visual or interactive judgment yourself.
Before the worker replies, queue only independent information it needs. From a human-started turn, use steer: true for corrections that must land before the worker finishes. A worker can read what is queued for it with list_queued_messages.
Continue a linked exchange only while authorized work advances. The daemon allows one follow-up per automatic turn and stops after three stalls, an observed repeat or cycle, or the active execution time limit. Report a finished assignment in your linked reply. The initiating coordinator can close the exchange as completed after review. Use finish_agent_exchange if the whole exchange is blocked or needs approval.
Read the diff and pull request body yourself. Verify claims that affect decisions, especially gaps in testing. For visual changes ask the worker to run the app or a fixture, attach screenshots of changed states and say what it inspected. Keep owner acceptance separate.
Follow the repository's merge rules. Merge only when authorized or when the change is covered and the owner has not asked to see it first. Preserve branches with dependent PRs. Check release authorization separately before publishing or deploying.
Before a change of orchestrator, leave a short handoff in the project's usual location with active worktrees, open PRs, pending decisions, approved wording and links to tracking tickets. Keep task-specific details on the ticket.`;

/** Sent instead of the default when the checkout has its own delegation rules. */
export const DELEGATION_POINTER = `This repository has its own rules for working with other agents in ${REPOSITORY_DELEGATION_FILE}. Read that file before briefing, reviewing or merging for a worker.`;

/** Nothing when the conversation has no agent tools, the pointer when the conversation's
 * checkout carries its own file, otherwise the default. */
export function delegationGuidance(checkout: string, hasAgentTools: boolean, mode?: WorkspaceOrchestration['mode'], incoming = false): string | undefined {
  if (incoming || mode === 'worker') {
    const assignment = mode === 'orchestrator' ? 'Orchestrator mode. Handle this incoming handoff in your checkout.'
      : 'Worker assignment. Stay in this worktree and do the assigned work here.';
    return `${assignment} Do not delegate further. Report material decisions, blockers and results concisely in the linked reply. Attribute new direct feedback by name or @handle when known. Skip standing instructions, routine chat and private details. Do not send a duplicate update.`;
  }
  if (mode === 'direct') return 'Agent mode. Handle this conversation in this checkout. Do not create workers or delegate. This replaces any earlier orchestration instructions. Keep the current draft, files and conversation here.';
  if (!hasAgentTools) return undefined;
  const advice = existsSync(join(checkout, REPOSITORY_DELEGATION_FILE)) ? DELEGATION_POINTER : DELEGATION_GUIDANCE;
  if (mode !== 'orchestrator') return advice;
  return `Orchestrator mode. This replaces any earlier Agent mode instructions. Answer questions and handle quick changes here. For independent work that benefits from isolation, delegate automatically within this repository. Reuse the related idle worker first. Only create a worktree when needed. An instruction like "do it here" overrides delegation for that request, including UI work. Respect repository rules, explicit limits and approval requirements.
Reassess scope after each investigation step and follow-up. Automatically delegate multi-step debugging or implementation as soon as a quick question expands into reproducing, tracing, fixing and testing, even for a single issue. Pass along the reproduction, evidence, remaining steps and any edits already made. Keep the worker on that issue across follow-ups. Never duplicate running work or discard local changes. If the owner wants work kept here, stay here.
Automatically delegate long-running jobs even when there is only one task. For builds, releases or extended checks likely to keep this chat waiting, hand off before starting. Give one worker the exact revision, target, existing runner, limits and approvals. For work already running, pass the run ID or log location so the worker can continue without starting it twice. Have it monitor through completion, retry only when safe and authorized, and return verified results or blockers in the linked reply. Delegation grants no new permission to publish or deploy.
Check the send receipt. If delivery is uncertain, reconcile the same request ID before retrying. Report any dispatch failure. After a successful handoff, tell the owner which worker has the job and what remains pending. Finish any quick independent work and end this turn without waiting or polling. Resume on the linked reply and verify the outcome before reporting completion.
For an orchestrator handover, use a peer selected by the owner through New Orchestrator. Sending the first assignment to an ordinary fresh worktree makes it a Worker. For an existing worker, the owner can choose Take over as Orchestrator when idle. Pass the handoff to the selected peer and confirm receipt before an authorized retirement. Never change roles yourself or treat a title as proof of role.
Keep the owner up to date on decisions, blockers and verified results. Leave routine worker chatter out.
For tracked work, verify the task and include taskId and projectId in send_agent_message.context on each handoff. Never guess IDs.
When reusing your own Worker, use rename_worker with its exact Worker ID and current titleVersion from list_agents if the title no longer describes the assignment. Keep titles short and respect manual names.
Use stop_agent_turn only when stopping your own running delegated assignment serves the person's request. Use the exact activeDelegatedTurnId from list_agents. Respect the person's Stop or other instructions. Read the request again to confirm cancellation and inspect partial work. Detached jobs may still be running.
When a delegated worker is blocked for later and idle, save its handoff before archiving. Use checkpoint_worker only for your own worker with a verified task in the right project. Include the branch, commits, PR, checks, owner decisions, unresolved work and how to resume. Omit secrets. Keep it open if active, uncertain, unsaved, wanted by the owner, or if the tool or task is unavailable. Check the receipt. Never force cleanup. To resume, read the task and comments, verify current work and reuse any active worker.

${advice}`;
}
