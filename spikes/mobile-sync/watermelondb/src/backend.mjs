import pg from 'pg';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { columns } from './schema.cjs';
const collections = ['projects', 'tasks', 'completions'];
export class PilotBackend {
  constructor(url = process.env.PILOT_DATABASE_URL || 'postgresql://sync_pilot@127.0.0.1:55085/pilot_watermelon') {
    const target = new URL(url);
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !target.pathname.endsWith('/pilot_watermelon'))
      throw new Error('Only the isolated localhost pilot_watermelon database is allowed');
    this.pool = new pg.Pool({ connectionString: url, options: '-c search_path=watermelon_pilot' });
    this.minimumVersion = 1;
  }
  async init() { await this.pool.query(readFileSync(new URL('./backend.sql', import.meta.url), 'utf8')); }
  async reset() {
    await this.pool.query('TRUNCATE records,members,changes,occurrence_receipts; UPDATE clock SET revision=1');
    this.minimumVersion = 1;
  }
  async transaction(work) {
    const db = await this.pool.connect();
    try {
      await db.query('BEGIN');
      // Lock before reading or allocating revisions, so commit order matches cursor order.
      await db.query('SELECT revision FROM clock WHERE singleton FOR UPDATE');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) { await db.query('ROLLBACK'); throw error; }
    finally { db.release(); }
  }
  error(status, message) { return Object.assign(new Error(message), { status }); }
  async get(db, table, id) { return (await db.query('SELECT * FROM records WHERE collection=$1 AND id=$2', [table, id])).rows[0]; }
  async accessible(db, account, project) { return !!(await db.query('SELECT 1 FROM members WHERE project_id=$1 AND account=$2', [project, account])).rowCount; }
  async event(db, table, id, project, raw, recipients) {
    const revision = Number((await db.query('UPDATE clock SET revision=revision+1 RETURNING revision')).rows[0].revision);
    const accounts = recipients ?? (await db.query('SELECT account FROM members WHERE project_id=$1', [project])).rows.map(row => row.account);
    for (const account of accounts) await db.query('INSERT INTO changes VALUES($1,$2,$3,$4,$5,$6)', [revision, account, table, id, !raw, raw]);
    return revision;
  }
  async put(db, table, raw, project) {
    const revision = await this.event(db, table, raw.id, project, raw);
    await db.query('INSERT INTO records VALUES($1,$2,$3,$4,$5) ON CONFLICT(collection,id) DO UPDATE SET raw=excluded.raw,project_id=excluded.project_id,revision=excluded.revision', [table, raw.id, project, raw, revision]);
  }
  async destroy(db, table, id) {
    const record = await this.get(db, table, id);
    if (!record) return;
    if (table === 'projects' || table === 'tasks') {
      const descendants = (await db.query(table === 'projects' ?
        "SELECT * FROM records WHERE collection='tasks' AND project_id=$1" :
        "SELECT * FROM records WHERE collection='tasks' AND raw->>'parent_id'=$1", [id])).rows;
      for (const child of descendants) await this.destroy(db, 'tasks', child.id);
    }
    await this.event(db, table, id, record.project_id, null);
    await db.query('DELETE FROM records WHERE collection=$1 AND id=$2', [table, id]);
  }
  async permission(project, account, grant) {
    return this.transaction(async db => {
      const records = (await db.query('SELECT * FROM records WHERE project_id=$1', [project])).rows;
      if (grant) await db.query('INSERT INTO members VALUES($1,$2) ON CONFLICT DO NOTHING', [project, account]);
      else await db.query('DELETE FROM members WHERE project_id=$1 AND account=$2', [project, account]);
      for (const row of records) await this.event(db, row.collection, row.id, project, grant ? row.raw : null, [account]);
    });
  }
  async pull(account, { lastPulledAt = 0, schemaVersion, migration }) {
    if (schemaVersion < this.minimumVersion) throw this.error(426, 'Upgrade required; pending local edits retained');
    return this.transaction(async db => {
      const changes = Object.fromEntries(collections.map(table => [table, { created: [], updated: [], deleted: [] }]));
      if (!lastPulledAt || migration) {
        const all = (await db.query('SELECT r.* FROM records r JOIN members m ON r.project_id=m.project_id WHERE m.account=$1', [account])).rows;
        for (const row of all) changes[row.collection].updated.push(row.raw);
      }
      const events = (await db.query('SELECT DISTINCT ON(collection,id) * FROM changes WHERE account=$1 AND revision>$2 ORDER BY collection,id,revision DESC', [account, lastPulledAt || 0])).rows;
      for (const event of events) {
        if (event.deleted) {
          for (const kind of ['created', 'updated']) changes[event.collection][kind] = changes[event.collection][kind].filter(row => row.id !== event.id);
          changes[event.collection].deleted.push(event.id);
        } else if (lastPulledAt && !migration && await this.accessible(db, account, (await this.get(db, event.collection, event.id))?.project_id)) {
          changes[event.collection].updated.push(event.raw);
        }
      }
      const timestamp = Number((await db.query('SELECT revision FROM clock')).rows[0].revision);
      return { changes, timestamp };
    });
  }
  clean(table, value, version) {
    if (!value || !/^[a-zA-Z0-9_.-]+$/.test(value.id)) throw this.error(400, 'Unsafe record ID');
    const fields = [...columns[table], ...(table === 'tasks' && version >= 2 ? [{ name: 'priority', type: 'number' }] : [])];
    const raw = { id: value.id };
    for (const field of fields) {
      const val = value[field.name];
      if (val === null && field.isOptional) raw[field.name] = null;
      else if (typeof val !== field.type) throw this.error(400, `Invalid ${table}.${field.name}`);
      else raw[field.name] = val;
    }
    return raw;
  }
  async push(account, { changes, lastPulledAt, schemaVersion = 1 }) {
    if (schemaVersion < this.minimumVersion) throw this.error(426, 'Upgrade required');
    if (Object.keys(changes).some(table => !collections.includes(table))) throw this.error(400, 'Unknown collection');
    return this.transaction(async db => {
      const rejected = Object.fromEntries(collections.map(table => [table, []]));
      for (const table of collections) {
        const delta = changes[table] || { created: [], updated: [], deleted: [] };
        for (const value of [...delta.created, ...delta.updated]) {
          const raw = this.clean(table, value, schemaVersion);
          const existing = await this.get(db, table, raw.id);
          if (!existing) {
            const deletedAfterPull = await db.query('SELECT 1 FROM changes WHERE collection=$1 AND id=$2 AND deleted AND revision>$3 LIMIT 1', [table, raw.id, lastPulledAt]);
            if (deletedAfterPull.rowCount) throw this.error(409, 'Record deleted after pull; retry synchronization');
          }
          const project = table === 'projects' ? raw.id : table === 'tasks' ? raw.project_id : (await this.get(db, 'tasks', raw.task_id))?.project_id;
          if (table === 'projects' && existing && raw.owner !== existing.raw.owner) { rejected[table].push(raw.id); continue; }
          const creatingProject = table === 'projects' && !existing && raw.owner === account;
          if ((!creatingProject && !await this.accessible(db, account, project)) || (existing && existing.project_id !== project)) {
            rejected[table].push(raw.id); continue;
          }
          if (table === 'tasks' && (!raw.title.trim() || raw.title.length > 500 || !['pending','in_progress','completed','blocked','deferred'].includes(raw.status))) {
            rejected[table].push(raw.id); continue;
          }
          if (existing && Number(existing.revision) > lastPulledAt) throw this.error(409, 'Record changed after pull; retry synchronization');
          if (table === 'tasks') {
            if (raw.recurring && raw.due_at === null) { rejected[table].push(raw.id); continue; }
            if (!await this.get(db, 'projects', project)) { rejected[table].push(raw.id); continue; }
            if (raw.parent_id && (await this.get(db, 'tasks', raw.parent_id))?.project_id !== project) { rejected[table].push(raw.id); continue; }
            if (existing?.raw.recurring && raw.status === 'completed') { rejected[table].push(raw.id); continue; }
          }
          if (creatingProject) await db.query('INSERT INTO members VALUES($1,$2) ON CONFLICT DO NOTHING', [project, account]);
          if (table === 'completions') {
            const task = await this.get(db, 'tasks', raw.task_id);
            if (!task?.raw.recurring || !Number.isInteger(raw.occurrence) || raw.occurrence < 1 || raw.occurrence > task.raw.occurrence) { rejected[table].push(raw.id); continue; }
            const receipt = await db.query('INSERT INTO occurrence_receipts VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING task_id', [raw.task_id, raw.occurrence, raw.id]);
            if (receipt.rowCount && task.raw.occurrence === raw.occurrence) {
              await this.put(db, 'tasks', { ...task.raw, occurrence: raw.occurrence + 1, due_at: task.raw.due_at + 86400000, status: 'pending' }, project);
            }
          }
          await this.put(db, table, { ...existing?.raw, ...raw }, project);
        }
        for (const id of delta.deleted) {
          const record = await this.get(db, table, id);
          if (!record) continue;
          if (!await this.accessible(db, account, record.project_id)) { rejected[table].push(id); continue; }
          if (Number(record.revision) > lastPulledAt) throw this.error(409, 'Deleted record changed after pull');
          await this.destroy(db, table, id);
        }
      }
      return { experimentalRejectedIds: rejected };
    });
  }
  async external(table, raw, project) { return this.transaction(db => this.put(db, table, raw, project)); }
  async listen(port = 55082) {
    this.server = createServer(async (req, res) => {
      try {
        const account = req.headers.authorization?.replace(/^Bearer /, '');
        if (!['owner', 'collaborator', 'outsider'].includes(account)) throw this.error(401, 'Expired synthetic token');
        let body = ''; for await (const chunk of req) body += chunk;
        const args = JSON.parse(body);
        const result = req.url === '/pull' ? await this.pull(account, args) : req.url === '/push' ? await this.push(account, args) : (() => { throw this.error(404, 'Unknown route'); })();
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(result));
      } catch (error) { res.writeHead(error.status || 500); res.end(JSON.stringify({ error: error.message })); }
    });
    await new Promise(resolve => this.server.listen(port, '127.0.0.1', resolve));
    return this.server.address().port;
  }
  async stop() { if (this.server) await new Promise(resolve => this.server.close(resolve)); await this.pool.end(); }
}
