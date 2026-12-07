// Sample tasks only, so Details and Send work without an account.
const statuses: Record<string, string> = {};
const task = (id: string) => ({
  id,
  title: 'Sample task',
  status: statuses[id] ?? 'pending',
  description: 'A sample description long enough to wrap onto a second line in the details view.',
});
export const tasksApi = {
  get: async (id: string) => task(id),
  complete: async (id: string, status: string) => { statuses[id] = status; return task(id); },
  update: async (id: string, change: { status: string }) => { statuses[id] = change.status; return task(id); },
};
export const commentsApi = {
  list: async () => [{ id: 'comment', content: 'Sample comment from an earlier review.' }],
  create: async () => ({}),
};
