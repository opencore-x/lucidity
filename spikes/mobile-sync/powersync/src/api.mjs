import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createLocalJWKSet, jwtVerify } from 'jose';
import pg from 'pg';
const source =
  process.env.PILOT_DATABASE_URL ??
  'postgresql://sync_pilot@127.0.0.1:55085/pilot_powersync';
if (
  !/^postgresql:\/\/[^/]+@(127\.0\.0\.1|localhost|postgres):\d+\/pilot_powersync$/.test(
    source,
  )
)
  throw Error('Only isolated pilot database allowed');
const pool = new pg.Pool({ connectionString: source });
const keys = createLocalJWKSet(
  JSON.parse(await readFile('.runtime/jwks.json', 'utf8')),
);
const fields = {
  projects: new Set(['owner_id', 'title']),
  tasks: new Set([
    'owner_id',
    'project_id',
    'parent_task_id',
    'title',
    'description',
    'status',
    'priority',
    'due_date',
    'recurring_frequency',
    'occurrence_id',
    'notes',
  ]),
};
const reject = (reason) => ({ accepted: false, reason });
async function apply(db, account, op) {
  if (!fields[op.table]) return reject('Unknown table');
  const data = op.data ?? {};
  if (Object.keys(data).some((k) => !fields[op.table].has(k)))
    return reject('Unknown field');
  const prior = (
    await db.query(`SELECT * FROM ${op.table} WHERE id=$1 FOR UPDATE`, [op.id])
  ).rows[0];
  if (!prior && op.op === 'PATCH')
    return reject('Record deleted; recover by copying intent to a new task');
  if (!prior && op.op === 'DELETE') return { accepted: true };
  if (
    !prior &&
    (await db.query('SELECT 1 FROM tombstones WHERE id=$1', [op.id]))
      .rowCount &&
    !op.metadata?.restore
  )
    return reject('Record deleted; use explicit restore');
  const project =
    op.table === 'projects' ? op.id : (data.project_id ?? prior?.project_id);
  if (op.table === 'projects' && !prior && op.op === 'PUT') {
    if (data.owner_id !== account) return reject('Wrong owner');
  } else if (
    !(
      await db.query(
        'SELECT 1 FROM memberships WHERE project_id=$1 AND account_id=$2',
        [project, account],
      )
    ).rowCount
  )
    return reject('Access revoked');
  if ('owner_id' in data && data.owner_id !== (prior?.owner_id ?? account))
    return reject('Owner cannot change');
  if (
    'title' in data &&
    (typeof data.title !== 'string' ||
      !data.title.trim() ||
      data.title.length > 500)
  )
    return reject('Title must contain 1 to 500 characters');
  if (
    'status' in data &&
    !['pending', 'in_progress', 'completed', 'blocked', 'deferred'].includes(
      data.status,
    )
  )
    return reject('Invalid status');
  if (
    'priority' in data &&
    (!Number.isInteger(data.priority) ||
      data.priority < 1 ||
      data.priority > 1000)
  )
    return reject('Priority must be 1 to 1000');
  if (op.op === 'DELETE') {
    if (op.table === 'tasks') {
      await db.query(
        `WITH RECURSIVE tree AS (SELECT id FROM tasks WHERE id=$1 UNION ALL SELECT t.id FROM tasks t JOIN tree p ON t.parent_task_id=p.id) INSERT INTO tombstones SELECT id,'tasks' FROM tree ON CONFLICT DO NOTHING`,
        [op.id],
      );
      await db.query(
        "DELETE FROM tasks WHERE id IN(SELECT id FROM tombstones WHERE table_name='tasks')",
      );
    } else {
      if (
        (await db.query('SELECT 1 FROM tasks WHERE project_id=$1', [op.id]))
          .rowCount
      )
        return reject('Project still contains tasks');
      await db.query('DELETE FROM memberships WHERE project_id=$1', [op.id]);
      await db.query('DELETE FROM projects WHERE id=$1', [op.id]);
      await db.query(
        "INSERT INTO tombstones VALUES($1,'projects') ON CONFLICT DO NOTHING",
        [op.id],
      );
    }
    return { accepted: true };
  }
  if (data.parent_task_id) {
    const parent = (
      await db.query('SELECT project_id FROM tasks WHERE id=$1', [
        data.parent_task_id,
      ])
    ).rows[0];
    if (!parent || parent.project_id !== project)
      return reject('Parent must exist in the same project');
  }
  if (prior?.recurring_frequency && data.status === 'completed') {
    if (op.metadata?.occurrenceId !== prior.occurrence_id)
      return reject('Occurrence has advanced; saved completion retained');
    if (prior.recurring_frequency !== 'daily')
      return reject('Pilot handles daily recurrence only');
    data.status = 'pending';
    data.due_date = new Date(Date.parse(prior.due_date) + 86400000)
      .toISOString()
      .slice(0, 10);
    data.occurrence_id = op.operationId;
  }
  const names = Object.keys(data),
    values = Object.values(data);
  if (prior) {
    if (names.length)
      await db.query(
        `UPDATE ${op.table} SET ${names.map((n, i) => `${n}=$${i + 2}`).join(',')} WHERE id=$1`,
        [op.id, ...values],
      );
  } else {
    if (op.op !== 'PUT') return reject('Invalid operation');
    await db.query(
      `INSERT INTO ${op.table}(id,${names.join(',')}) VALUES($1,${names.map((_, i) => `$${i + 2}`).join(',')})`,
      [op.id, ...values],
    );
    if (op.metadata?.restore)
      await db.query('DELETE FROM tombstones WHERE id=$1', [op.id]);
    if (op.table === 'projects')
      await db.query('INSERT INTO memberships VALUES($1,$2,$3)', [
        `owner-${op.id}`,
        op.id,
        account,
      ]);
  }
  if (op.table === 'tasks' && 'due_date' in data)
    await db.query(
      `WITH RECURSIVE children AS (SELECT id FROM tasks WHERE parent_task_id=$1 UNION ALL SELECT t.id FROM tasks t JOIN children c ON t.parent_task_id=c.id) UPDATE tasks SET due_date=$2 WHERE id IN(SELECT id FROM children)`,
      [op.id, data.due_date],
    );
  return { accepted: true };
}
export const server = createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.url === '/health') return send(200, { ok: true });
  let account;
  try {
    account = (
      await jwtVerify(
        req.headers.authorization?.replace(/^Bearer /, ''),
        keys,
        { audience: 'lucidity-pilot' },
      )
    ).payload.sub;
  } catch {
    return send(401, { error: 'Sign in again; local work is preserved' });
  }
  if (req.method !== 'POST' || req.url !== '/write')
    return send(404, { error: 'Unknown route' });
  let db;
  try {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1024 * 1024) throw Error('Body too large');
    }
    const { operations, version = 1 } = JSON.parse(body);
    if (version !== 1)
      return send(426, {
        error: 'Unsupported client schema; local work retained',
      });
    if (!Array.isArray(operations))
      return send(400, { error: 'Missing operations' });
    db = await pool.connect();
    await db.query('BEGIN');
    const results = [];
    for (const input of operations) {
      const op = structuredClone(input);
      const receipt = (
        await db.query(
          'SELECT result FROM receipts WHERE account_id=$1 AND operation_id=$2',
          [account, op.operationId],
        )
      ).rows[0];
      if (receipt) {
        results.push(receipt.result);
        continue;
      }
      await db.query('SAVEPOINT operation');
      let result;
      try {
        result = await apply(db, account, op);
      } catch (error) {
        if (!String(error.code).startsWith('23')) throw error;
        await db.query('ROLLBACK TO SAVEPOINT operation');
        result = reject(error.message);
      }
      if (!result.accepted) await db.query('ROLLBACK TO SAVEPOINT operation');
      result = { ...result, operationId: op.operationId };
      await db.query('INSERT INTO receipts VALUES($1,$2,$3)', [
        account,
        op.operationId,
        result,
      ]);
      results.push(result);
    }
    await db.query('COMMIT');
    // Fault injection occurs only after effects and receipts are committed.
    if (req.headers['x-pilot-drop-response'] === '1') {
      req.socket.destroy();
      return;
    }
    if (req.headers['x-pilot-delay-response'])
      await new Promise((r) =>
        setTimeout(r, Number(req.headers['x-pilot-delay-response'])),
      );
    send(200, { results });
  } catch (error) {
    if (db) await db.query('ROLLBACK').catch(() => {});
    send(500, { error: error.message });
  } finally {
    db?.release();
  }
});
server.listen(55083, '127.0.0.1', () =>
  console.log('Synthetic PowerSync write API on 55083'),
);
