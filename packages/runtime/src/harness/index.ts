import {
  buildBriefingPrompt,
  buildAttentionBoardPrompt,
  parseBoards,
} from '../prompts/briefing.js';
import { buildChatSystemPrompt, buildChatToolsNote } from '../prompts/chat.js';
import { RECALL_GUIDANCE, withCurrentContext } from '../prompts/recall.js';
import { buildDayPlanningPrompt, parseDayPlanningResult } from '../prompts/dayPlanning.js';
import { buildProjectPlanningPrompt, parseProjectPlanningResult } from '../prompts/projectCapture.js';
import type { AgentExecutor } from '../executor/types.js';
import type {
  AskInput,
  BriefingInput,
  JournalQuery,
  JournalSource,
  LucidHarness,
} from './types.js';

export type {
  AskInput,
  BriefingInput,
  HarnessReply,
  JournalQuery,
  JournalResult,
  JournalSource,
  LucidHarness,
} from './types.js';

export interface LucidHarnessDeps {
  /** Default model engine for batch work; chat can select another provider. */
  executor: AgentExecutor;
  chatExecutor?: AgentExecutor;
  voiceExecutor?: AgentExecutor;
  planningExecutor?: AgentExecutor;
  planningEffort?: string | null;
  briefingExecutor?: AgentExecutor;
  /** Persona/system text (SOUL.md or the packaged default). */
  persona: string;
  /** Optional run-log/DB source for journal reads (transport supplies it). */
  journalSource?: JournalSource;
  /**
   * Scoped MCP tool wiring for the chat/ask path (the "Lucidity agent" tier). When
   * present, `ask`/`askStream` pass it to the executor and the system prompt tells
   * Lucid it can act; when absent, the prompt says it has no tools. Never enables
   * raw file/shell — the executor still denies those (scoped MCP only).
   */
  mcp?: { configPath: string; allowedTools?: string[] };
  /** Which capability groups `mcp` exposes, for an accurate tools statement. */
  capabilities?: { tasks: boolean; memory: boolean; automations?: boolean };
  /**
   * Raw shell + file access for the interactive chat (task #330 "Puny God"). When set,
   * `ask`/`askStream` run in `cwd` under this `permissionMode` — dropping the executor's
   * conversational deny-list so Lucid gets Bash/Write/Edit — and the tools note says so.
   * Absent = the caged default. Only the chat methods honour it; `briefing`/`attentionBoard`
   * never pass it, so the unattended cron jobs stay tool-less.
   */
  agent?: { permissionMode: 'auto' | 'bypassPermissions'; cwd: string };
}

/**
 * Build the one callable surface the transports invoke (#249). Each method
 * assembles an EXISTING prompt builder and runs it through the AgentExecutor, so
 * the daemon and the hosted server never duplicate prompt logic — they share
 * this. `ask`/`briefing` are model-backed; `journal` is a pass-through read.
 */
export function createLucidHarness(deps: LucidHarnessDeps): LucidHarness {
  const { executor, persona, journalSource, mcp, capabilities, agent } = deps;

  function askPrompts(input: AskInput) {
    const systemPrompt = buildChatSystemPrompt({
      persona,
      user: { name: input.user.name },
      tools: buildChatToolsNote(
        input.user.name,
        !!mcp,
        capabilities,
        agent ? { cwd: agent.cwd } : undefined,
      ),
    });
    return { systemPrompt: `${systemPrompt}\n\n${RECALL_GUIDANCE}`, userPrompt: withCurrentContext(input.prompt, input), images: input.images };
  }

  function briefingPrompts(input: BriefingInput) {
    return buildBriefingPrompt({
      user: input.user,
      tasks: input.tasks,
      flagged: input.flagged,
      persona,
      now: input.now,
      memory: input.memory,
      notes: input.notes,
    });
  }

  const chatExecutor = deps.chatExecutor ?? executor;
  const briefingExecutor = deps.briefingExecutor ?? executor;

  function streamFn(
    engine = executor,
  ): NonNullable<AgentExecutor['runStream']> {
    if (!engine.runStream) {
      throw new Error(`Executor "${engine.name}" does not support streaming.`);
    }
    return engine.runStream.bind(engine);
  }

  return {
    strictResume: chatExecutor.strictResume,
    async ask(input) {
      if (input.dayPlan) {
        if (!deps.planningExecutor) throw new Error('Daily planning needs a computer update.');
        const result = await deps.planningExecutor.run({
          ...buildDayPlanningPrompt(input.prompt, input.dayPlan),
          requestId: input.requestId, noTools: true,
          effort: deps.planningEffort === null ? undefined : deps.planningEffort ?? 'high',
          provider: input.provider,
          timeoutMs: 120_000, signal: input.signal,
        });
        return { text: JSON.stringify(parseDayPlanningResult(result.text, input.prompt, input.dayPlan)), costUsd: result.costUsd };
      }
      if (input.projectPlan) {
        const result = await chatExecutor.run({
          ...buildProjectPlanningPrompt(input.prompt, input.projectPlan),
          requestId: input.requestId,
          model: input.model,
          effort: input.effort,
          timeoutMs: input.timeoutMs ?? 120_000,
          signal: input.signal,
          noTools: true,
          // No MCP, workspace access, images, or conversation resume. Interpretation
          // cannot mutate anything; the API validates and commits the finished plan.
        });
        return {
          text: JSON.stringify(parseProjectPlanningResult(result.text, input.projectPlan)),
          costUsd: result.costUsd,
        };
      }
      const { systemPrompt, userPrompt, images } = askPrompts(input);
      const result = await (input.spoken ? deps.voiceExecutor ?? chatExecutor : chatExecutor).run({
        systemPrompt,
        userPrompt,
        images,
        requestId: input.requestId,
        onApproval: input.onApproval,
        model: input.model,
        effort: input.effort,
        modelPreferences: input.modelPreferences,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        resume: input.resume,
        provider: input.provider,
        mcp,
        permissionMode: agent?.permissionMode,
        cwd: agent?.cwd,
      });
      return {
        text: result.text,
        sessionId: result.sessionId,
        costUsd: result.costUsd,
      };
    },

    askStream(input) {
      if (input.projectPlan || input.dayPlan) {
        const ask = this.ask.bind(this);
        return (async function* () {
          const reply = await ask(input);
          yield { type: 'delta' as const, text: reply.text };
          yield { type: 'done' as const, text: reply.text, costUsd: reply.costUsd };
        })();
      }
      const run = streamFn(input.spoken ? deps.voiceExecutor ?? chatExecutor : chatExecutor);
      const { systemPrompt, userPrompt, images } = askPrompts(input);
      return run({
        systemPrompt,
        userPrompt,
        images,
        requestId: input.requestId,
        onApproval: input.onApproval,
        model: input.model,
        effort: input.effort,
        modelPreferences: input.modelPreferences,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        resume: input.resume,
        provider: input.provider,
        mcp,
        permissionMode: agent?.permissionMode,
        cwd: agent?.cwd,
      });
    },

    async briefing(input) {
      const { systemPrompt, userPrompt } = briefingPrompts(input);
      const result = await briefingExecutor.run({
        systemPrompt,
        userPrompt,
        model: input.model,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      });
      return {
        text: result.text,
        sessionId: result.sessionId,
        costUsd: result.costUsd,
      };
    },

    briefingStream(input) {
      const run = streamFn(briefingExecutor);
      const { systemPrompt, userPrompt } = briefingPrompts(input);
      return run({
        systemPrompt,
        userPrompt,
        model: input.model,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      });
    },

    async attentionBoard(input) {
      const { systemPrompt, userPrompt } = buildAttentionBoardPrompt({
        user: input.user,
        tasks: input.tasks,
        flagged: input.flagged,
        persona,
        now: input.now,
        memory: input.memory,
        notes: input.notes,
      });
      const result = await executor.run({
        systemPrompt,
        userPrompt,
        model: input.model,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      });
      // The board-only prompt has no delimiter to split on — its whole output is boards.
      return {
        boards: parseBoards(result.text, [
          ...input.tasks,
          ...(input.flagged ?? []),
        ]),
        costUsd: result.costUsd,
      };
    },

    async journal(query: JournalQuery = {}) {
      if (!journalSource) {
        throw new Error('This harness has no journal source configured.');
      }
      return journalSource.read(query);
    },
  };
}
