import { openClient, insert } from './client.mjs';
const [name, account, id, project] = process.argv.slice(2);
const c = await openClient(name, account);
await c.db.execute('PRAGMA synchronous=FULL');
await insert(c.db, 'tasks', {
  id,
  owner_id: account,
  project_id: project,
  title: 'Saved before SIGKILL',
  status: 'pending',
  priority: 500,
});
process.send('durable');
setInterval(() => {}, 1000);
