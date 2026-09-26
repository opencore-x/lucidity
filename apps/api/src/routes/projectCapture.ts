import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { eq, projects, sql } from '@lucidity/db';
import { CreateProjectBundleSchema, deriveProjectKey } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import { getCurrentUser } from '../lib/auth.js';
import { assertOrgRole, assertProjectAccess } from '../lib/authz.js';

const router = new Hono();

router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = CreateProjectBundleSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const { operationId, plan } = parsed.data;
  const existing = async () => {
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, operationId));
    return project;
  };
  const previous = await existing();
  if (previous) {
    // Idempotency is scoped to its creator, even if somebody guesses another ID.
    if (previous.userId !== user.id)
      return c.json({ error: 'Request ID already in use.' }, 409);
    await assertProjectAccess(user.id, previous.id, 'read');
    return c.json(previous);
  }
  if (plan.organizationId)
    await assertOrgRole(user.id, plan.organizationId, 'member');

  let number = 0;
  const rows = plan.tasks.flatMap((task) => {
    const id = uuidv7();
    return [
      { ...task, id, parentId: null, number: ++number },
      ...task.subtasks.map((child) => ({
        ...child,
        id: uuidv7(),
        parentId: id,
        number: null,
      })),
    ];
  });
  const namespace = plan.organizationId ?? user.id;
  const base = deriveProjectKey(plan.name);
  // One SQL statement works on both Neon HTTP and local PostgreSQL. Project and
  // descendants either all commit or none do. The operation ID is the project ID;
  // a lost response can never duplicate the project or append the tasks again.
  await withTaskActor(taskActor(c, user.id), (database) => database.execute(sql`
    WITH candidates AS (
      SELECT n, CASE WHEN n = 1 THEN ${base}::text
        ELSE left(${base}::text, 6 - length(n::text)) || n::text END AS key
      FROM generate_series(1, 99) AS n WHERE ${base}::text IS NOT NULL
    ), chosen AS (
      SELECT key FROM candidates WHERE NOT EXISTS (
        SELECT 1 FROM projects p
        WHERE coalesce(p.organization_id, p.user_id) = ${namespace}::uuid
          AND (upper(p.key) = candidates.key OR p.previous_keys @> jsonb_build_array(candidates.key))
      ) ORDER BY n LIMIT 1
    ), created AS (
      INSERT INTO projects (id, user_id, organization_id, name, description, key, next_task_number)
      VALUES (${operationId}::uuid, ${user.id}::uuid, ${plan.organizationId}::uuid,
        ${plan.name}, ${plan.description}, (SELECT key FROM chosen), ${number + 1})
      ON CONFLICT DO NOTHING RETURNING id
    )
    INSERT INTO tasks (id, user_id, project_id, parent_task_id, title, description, due_date, task_number)
    SELECT t.id::uuid, ${user.id}::uuid, created.id, t."parentId"::uuid, t.title,
      t.description, t."dueDate"::timestamptz AT TIME ZONE 'UTC', t.number
    FROM created CROSS JOIN jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS t(id text, "parentId" text, title text, description text, "dueDate" text, number integer)
  `));
  const saved = await existing();
  if (!saved)
    return c.json(
      { error: 'Project creation is busy. Your request can be retried.' },
      503,
    );
  if (saved.userId !== user.id)
    return c.json({ error: 'Request ID already in use.' }, 409);
  await assertProjectAccess(user.id, saved.id, 'read');
  return c.json(saved, 201);
});

export default router;
