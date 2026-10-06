import { openClient, sync, create, edit, rows } from '../src/client.mjs';
import { task, taskId } from '../src/fixtures.mjs';
const [root, endpoint, mode] = process.argv.slice(2);
const client = openClient(root); client.endpoint = endpoint;
if (mode === 'save') {
  await sync(client);
  await create(client, 'tasks', task('restart-offline'));
  await edit(client, 'tasks', taskId(0), { title: 'Edited before SIGKILL' });
  process.send({ ready: true });
  setInterval(() => {}, 1000);
} else {
  const all = await rows(client);
  process.send({ count: all.length, created: all.some(row => row.id === 'restart-offline'), edited: all.find(row => row.id === taskId(0)).title, pending: all.filter(row => row._status !== 'synced').length });
  process.exit(0);
}
