import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';
// This independently published package keeps its small API projection local.
interface GoalsSnapshot {
  goals: {
    goal: { id: string; [key: string]: unknown };
    checks: { cadence: string; [key: string]: unknown }[];
  }[];
}

/** Discussion can inspect goals; it cannot approve its own proposed work. */
export function registerGoalTools(server: McpServer) {
  const annotations = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  server.tool(
    'list_goals',
    'List personal goals, their timeframes and latest dated observations. Missing checks do not mean inactivity.',
    {},
    annotations,
    async () => {
      const result = await apiRequest<GoalsSnapshot>('/api/goals');
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(
              result.goals.map(({ goal, checks }) => ({
                goal,
                latestCheck:
                  checks.find((check) => check.cadence === 'daily') ?? null,
              })),
            ),
          },
        ],
      };
    },
  );
  server.tool(
    'get_goal',
    'Read one personal goal with linked sources, evidence, reviews and draft proposals. Work must be approved in the app; a context link is not permission to act.',
    { id: z.string().uuid() },
    annotations,
    async ({ id }) => {
      const result = await apiRequest<GoalsSnapshot>('/api/goals');
      const goal = result.goals.find((detail) => detail.goal.id === id);
      return {
        content: [
          {
            type: 'text' as const,
            text: goal ? JSON.stringify(goal) : 'Goal not found.',
          },
        ],
        isError: !goal,
      };
    },
  );
}
