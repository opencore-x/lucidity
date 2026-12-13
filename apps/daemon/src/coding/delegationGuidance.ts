import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Where a repository keeps its own rules for delegating to other agents. */
export const REPOSITORY_DELEGATION_FILE = '.lucidity/orchestration.md';

/** The default advice for an agent that can message other agents, for repositories that have
 * no rules of their own. Part of the static workflow block, so it is sent once per provider
 * session and again only after compaction or when this text changes. */
export const DELEGATION_GUIDANCE = `Working with other Lucidity agents (list_agents, send_agent_message):
Find an agent by name with list_agents query (a title, a shortName such as "Worktree 83" or a workerId). Short names repeat across repositories, so check the repoId of every match and never assume one. Page with offset and the returned nextOffset. In send_agent_message pass either target_id or the worktree's workerId as worker_id. Tools reject argument names they do not have and list the valid ones, so an error naming an unknown argument means the call did not run as written.
Put everything the worker needs in the first message: the problem, the wanted behaviour, constraints and what to report back. It cannot see this chat.
Say how to deliver: one commit per item, push once at the end, open a pull request, do not merge it. Say that if the worker is unsure what to change it carries on with the clear items and names the unclear ones in its report instead of stopping on a question.
Reuse an idle worktree (get_worktrees) for related work instead of creating a new one.
Make one-shot changes that need no visual judgement yourself. Send work the owner will react to on screen, such as UI, to a worker from the first message: it rarely stays one round, and the worker should own that loop while you relay the owner's notes, review and merge.
A follow-up waits behind the worker's running turn, so send one only for something that does not depend on earlier messages. Pass steer: true only for a change that must land before the worker finishes. A worker can read what is queued for it with list_queued_messages.
An exchange between two agents is limited to three rounds. A new brief starts a new exchange.
Reviewing: read the diff and the pull request body yourself. Treat "checks pass" as the worker's own report and look hardest at what it says it did not run. For visual changes ask for screenshots of the changed states.
Merging: merge only when the owner has said to, or when the change is covered and the owner has not asked to see it first. Follow the repository's own merge rules.`;

/** Sent instead of the default when the checkout has its own delegation rules. */
export const DELEGATION_POINTER = `This repository has its own rules for working with other Lucidity agents in ${REPOSITORY_DELEGATION_FILE}. Read that file before briefing, reviewing or merging for a worker.`;

/** Nothing when the conversation has no agent tools, the pointer when the conversation's
 * checkout carries its own file, otherwise the default. */
export function delegationGuidance(checkout: string, hasAgentTools: boolean): string | undefined {
  if (!hasAgentTools) return undefined;
  return existsSync(join(checkout, REPOSITORY_DELEGATION_FILE)) ? DELEGATION_POINTER : DELEGATION_GUIDANCE;
}
