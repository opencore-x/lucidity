import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

interface Project {
  id: string;
  name: string;
  color: string | null;
  description: string | null;
  organizationId: string | null;
  isArchived: boolean | null;
  aiReviewDepth: string;
  createdAt: string;
  updatedAt: string;
}

interface Organization {
  id: string;
  name: string;
  handle: string;
}

/**
 * Qualify an org's project the way the URL does — `opencore/opensociety`.
 *
 * Without this Lucid sees a flat list and can't tell a personal project from a
 * company one, which matters as soon as it's asked to put something somewhere.
 * Personal projects stay bare: most people have no organization at all, and a
 * prefix on every row would be noise.
 */
function formatProject(p: Project, orgs?: Map<string, Organization>): string {
  const archived = p.isArchived ? ' (archived)' : '';
  const color = p.color ? ` ${p.color}` : '';
  const review = p.aiReviewDepth !== 'light' ? ` [review: ${p.aiReviewDepth}]` : '';
  const org = p.organizationId ? orgs?.get(p.organizationId) : undefined;
  const prefix = org ? `${org.handle}/` : '';
  return `${prefix}${p.name}${color}${archived}${review}`;
}

/** Orgs the caller belongs to, by id. Empty for almost everyone. */
async function organizationsById(): Promise<Map<string, Organization>> {
  try {
    const orgs = await apiRequest<Organization[]>('/api/organizations');
    return new Map(orgs.map((o) => [o.id, o]));
  } catch {
    // An older API without organizations shouldn't break listing projects.
    return new Map();
  }
}

export function registerProjectTools(server: McpServer) {
  server.tool(
    'list_projects',
    'List all projects. By default hides archived projects.',
    {
      include_archived: z
        .boolean()
        .optional()
        .describe('Include archived projects (default: false)'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ include_archived }) => {
      const [allProjects, orgs] = await Promise.all([
        apiRequest<Project[]>('/api/projects'),
        organizationsById(),
      ]);

      const filtered = include_archived
        ? allProjects
        : allProjects.filter((p) => !p.isArchived);

      const summary =
        filtered.length === 0
          ? 'No projects found.'
          : filtered
              .map((p) => `- ${formatProject(p, orgs)} [${p.id}]`)
              .join('\n');

      return {
        content: [
          {
            type: 'text' as const,
            text: `Found ${filtered.length} project(s):\n\n${summary}`,
          },
        ],
      };
    },
  );

  server.tool(
    'create_project',
    'Create a new project.',
    {
      name: z.string().describe('Project name'),
      color: z
        .string()
        .optional()
        .describe('Hex color code (e.g. #FF5733)'),
      description: z.string().optional().describe('Project description'),
      organization: z
        .string()
        .optional()
        .describe(
          "Organization handle to create it in (e.g. 'opencore'). Omit for a personal project.",
        ),
      ai_review_depth: z
        .enum(['deep', 'light', 'none'])
        .optional()
        .describe('AI review depth: deep (dev projects), light (default), none (skip)'),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ name, color, description, organization, ai_review_depth }) => {
      const body: Record<string, unknown> = { name };
      if (color) body['color'] = color;
      if (description) body['description'] = description;
      if (ai_review_depth) body['aiReviewDepth'] = ai_review_depth;

      const orgs = await organizationsById();
      if (organization) {
        const wanted = organization.replace(/^@/, '').toLowerCase();
        const match = [...orgs.values()].find((o) => o.handle.toLowerCase() === wanted);
        if (!match) {
          const known = [...orgs.values()].map((o) => o.handle).join(', ') || 'none';
          throw new Error(
            `You are not in an organization with handle '${wanted}'. Yours: ${known}`,
          );
        }
        body['organizationId'] = match.id;
      }

      const project = await apiRequest<Project>('/api/projects', {
        method: 'POST',
        body: JSON.stringify(body),
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Created project: ${formatProject(project, orgs)} [${project.id}]`,
          },
        ],
      };
    },
  );

  server.tool(
    'update_project',
    'Update an existing project.',
    {
      id: z.string().describe('Project ID to update'),
      name: z.string().optional().describe('New project name'),
      color: z.string().optional().describe('New hex color code'),
      description: z.string().optional().describe('New description'),
      is_archived: z.boolean().optional().describe('Archive or unarchive'),
      ai_review_depth: z
        .enum(['deep', 'light', 'none'])
        .optional()
        .describe('AI review depth: deep, light, or none'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ id, name, color, description, is_archived, ai_review_depth }) => {
      const body: Record<string, unknown> = {};
      if (name) body['name'] = name;
      if (color) body['color'] = color;
      if (description !== undefined) body['description'] = description;
      if (is_archived !== undefined) body['isArchived'] = is_archived;
      if (ai_review_depth) body['aiReviewDepth'] = ai_review_depth;

      const project = await apiRequest<Project>(`/api/projects/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Updated project: ${formatProject(project)} [${project.id}]`,
          },
        ],
      };
    },
  );
}
