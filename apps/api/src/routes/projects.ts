import { TASK_SYNC_OPERATION_HEADER } from '@lucidity/shared';
import { Hono } from 'hono';
import projectCaptureRouter from './projectCapture.js';
import { z } from 'zod';
import { db } from '../lib/db.js';
import { eq, and, sql, inArray, projects, tasks } from '@lucidity/db';
import {
  CreateProjectSchema,
  UpdateProjectSchema,
  PROJECT_VISIBILITY_VALUES,
  deriveProjectKey,
  PROJECT_KEY_PATTERN,
  PROJECT_KEY_MAX_LENGTH,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { getCurrentUser } from '../lib/auth.js';
import {
  accessibleProjectIds,
  assertOrgRole,
  assertProjectAccess,
  assertProjectOwner,
  namesRemovedMember,
  orgRoleFor,
  resolveProjectAccessLevels,
} from '../lib/authz.js';

const VisibilitySchema = z.object({
  visibility: z.enum(PROJECT_VISIBILITY_VALUES),
});

const router = new Hono();
router.route('/capture', projectCaptureRouter);

/**
 * Is `key` already spoken for in this namespace — either as some project's
 * current key, or as one it used to answer to?
 *
 * Retired keys count. Once POLA-12 exists anywhere, handing POLA to a second
 * project makes POLA-12 mean two things, and an identifier people quote out
 * loud can't be ambiguous. `exceptProjectId` lets a project keep its own
 * history (re-adopting a key you previously retired is fine).
 */
async function keyTaken(
  key: string,
  namespaceId: string,
  exceptProjectId?: string,
): Promise<boolean> {
  const [taken] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        sql`coalesce(${projects.organizationId}, ${projects.userId}) = ${namespaceId}`,
        sql`(upper(${projects.key}) = ${key} or ${projects.previousKeys} @> ${JSON.stringify([key])}::jsonb)`,
        ...(exceptProjectId ? [sql`${projects.id} <> ${exceptProjectId}`] : []),
      ),
    );
  return !!taken;
}

/**
 * Pick a free key for a project in `namespaceId` (its org, or its owner).
 *
 * Derived from the name rather than asked for, the way Linear derives a team
 * key. Collisions get a trailing digit — PROC, PROC2, PROC3 — because a second
 * "Procurement" shouldn't be a dead end, and a key nobody can remember is worse
 * than one with a number on it.
 *
 * Returns null when the name yields nothing usable (an emoji-only name, say).
 * A keyless project just shows bare task numbers, exactly as before.
 */
async function reserveProjectKey(
  name: string,
  namespaceId: string,
): Promise<string | null> {
  const base = deriveProjectKey(name);
  if (!base) return null;

  for (let n = 1; n < 100; n++) {
    const candidate =
      n === 1 ? base : `${base.slice(0, PROJECT_KEY_MAX_LENGTH - String(n).length)}${n}`;
    if (!PROJECT_KEY_PATTERN.test(candidate)) continue;
    if (!(await keyTaken(candidate, namespaceId))) return candidate;
  }
  return null;
}

router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const ids = await accessibleProjectIds(user.id, 'read');
  if (ids.length === 0) return c.json([]);
  const allProjects = await db
    .select()
    .from(projects)
    .where(inArray(projects.id, ids));
  const levels = await resolveProjectAccessLevels(user.id, allProjects);
  return c.json(allProjects.map((p) => ({ ...p, userAccess: levels.get(p.id) })));
});

router.get('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  await assertProjectAccess(user.id, id, 'read');

  const project = await db.select().from(projects).where(eq(projects.id, id));

  if (!project.length) return c.json({ error: 'Project not found' }, 404);

  const levels = await resolveProjectAccessLevels(user.id, project);
  return c.json({ ...project[0], userAccess: levels.get(id) });
});

router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const body = await c.req.json();
  const parsed = CreateProjectSchema.safeParse(body);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Creating inside an org requires belonging to it. Guests are excluded: they
  // work on projects they've been added to, they don't start new ones.
  if (parsed.data.organizationId) {
    await assertOrgRole(user.id, parsed.data.organizationId, 'member');
  }

  const id = c.req.header(TASK_SYNC_OPERATION_HEADER) ? z.uuidv7().parse(body.id) : uuidv7();

  // The namespace that owns it decides where the key must be unique.
  const key = await reserveProjectKey(
    parsed.data.name,
    parsed.data.organizationId ?? user.id,
  );

  const [newProject] = await db
    .insert(projects)
    .values({ ...parsed.data, id, userId: user.id, key })
    .returning();

  // The creator is always the owner.
  return c.json({ ...newProject, userAccess: 'owner' }, 201);
});

router.patch('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const body = await c.req.json();

  const parsed = UpdateProjectSchema.safeParse(body);

  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  await assertProjectAccess(user.id, id, 'write');

  // Moving a project between namespaces is a handover, not an edit: it changes
  // who administers it and, on the way into an org, who can see it. So it needs
  // owner-level rights on the project AND membership of the destination.
  if (parsed.data.organizationId !== undefined) {
    const [current] = await db
      .select({ organizationId: projects.organizationId, userId: projects.userId })
      .from(projects)
      .where(eq(projects.id, id));
    if (current && current.organizationId !== parsed.data.organizationId) {
      await assertProjectOwner(user.id, id);
      if (parsed.data.organizationId) {
        await assertOrgRole(user.id, parsed.data.organizationId, 'member');
      } else if (!(await orgRoleFor(current.userId, current.organizationId))) {
        // A personal project is its creator's alone, so this would give it back to
        // someone no longer in the organization and lock the organization out.
        return c.json(
          {
            error:
              'The person who created this project is not an active member of the organization, so it cannot be made personal.',
            code: 'CREATOR_NOT_ACTIVE',
          },
          409,
        );
      }
      if (current.organizationId && (await namesRemovedMember(id, current.organizationId))) {
        return c.json(
          {
            error:
              'Someone removed from this organization is still on this project. Take them off it before moving it.',
            code: 'REMOVED_MEMBER_ON_PROJECT',
          },
          409,
        );
      }
    }
  }

  const updateData: Record<string, unknown> = { ...parsed.data };

  // Changing the key retires the old one rather than dropping it. Every
  // identifier already handed out under it stays resolvable, and the retired key
  // stays reserved in the namespace so it can never come to mean a second
  // project. Changing the key is a rename, not a renumber — task numbers are
  // untouched, so POLA-12 and REWI-12 are the same row.
  if (parsed.data.key !== undefined) {
    const [current] = await db
      .select({
        key: projects.key,
        previousKeys: projects.previousKeys,
        organizationId: projects.organizationId,
        userId: projects.userId,
      })
      .from(projects)
      .where(eq(projects.id, id));
    if (!current) return c.json({ error: 'Project not found' }, 404);

    const next = parsed.data.key;
    if (next !== current.key) {
      // Owner-only, for the same reason visibility is: an edit-member changing
      // the key rewrites an identifier everyone else has already written down.
      await assertProjectOwner(user.id, id);
      if (next) {
        const namespaceId = current.organizationId ?? current.userId;
        if (await keyTaken(next, namespaceId, id)) {
          return c.json(
            { error: `${next} is already used by another project here`, code: 'KEY_TAKEN' },
            409,
          );
        }
      }
      if (current.key) {
        const retired = current.previousKeys ?? [];
        updateData.previousKeys = retired.includes(current.key)
          ? retired
          : [...retired, current.key];
      }
    }
  }

  const [updatedProject] = await db
    .update(projects)
    .set(updateData)
    .where(eq(projects.id, id))
    .returning();

  if (!updatedProject) return c.json({ error: 'Project not found' }, 404);

  const levels = await resolveProjectAccessLevels(user.id, [updatedProject]);
  return c.json({ ...updatedProject, userAccess: levels.get(id) });
});

// Visibility is owner-only — a stricter gate than the write access an
// edit-member has, so it lives on its own endpoint rather than UpdateProjectSchema.
router.patch('/:id/visibility', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const body = await c.req.json();

  const parsed = VisibilitySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  await assertProjectOwner(user.id, id);

  const [updated] = await db
    .update(projects)
    .set({ visibility: parsed.data.visibility })
    .where(eq(projects.id, id))
    .returning();

  if (!updated) return c.json({ error: 'Project not found' }, 404);
  // Visibility changes are owner-only, so the caller is always the owner.
  return c.json({ ...updated, userAccess: 'owner' });
});

router.delete('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  // Owner-only, matching /visibility. 'write' would have let any `edit` member
  // permanently destroy the owner's project and every task in it, including
  // tasks they never authored.
  await assertProjectOwner(user.id, id);

  // Deleting the project removes all its tasks regardless of author.
  await db.delete(tasks).where(eq(tasks.projectId, id));

  await db.delete(projects).where(eq(projects.id, id));

  return c.body(null, 204);
});

export default router;
