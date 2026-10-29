import { recallTerms, type RecallQuery, type RecallResult, type RecallDocument } from '@lucidity/shared';
import { document, hit, sourceLocator, checked, type Locator } from './documents.js';

type Entity = Record<string, any> & { id: string };
type Request = <T>(path: string) => Promise<T>;
const segment = encodeURIComponent;
const fields = (row: Entity, names: string[]) => Object.fromEntries(names.filter(n => row[n] !== undefined).map(n => [n, row[n]]));
const taskFields = ['id', 'projectId', 'milestoneId', 'parentTaskId', 'taskNumber', 'title', 'description', 'status', 'assigneeId', 'assignee',
  'dueDate', 'completedAt', 'updatedAt', 'priority', 'subtaskTotal', 'subtaskCompleted'];

/** No cached task authority. Every returned record is hydrated under current API access. */
export class ProjectRecall {
  constructor(private request: Request) {}
  async authorize(projectId: string) {
    const project = await this.request<Entity>(`/api/projects/${segment(projectId)}`);
    if (project.id !== projectId) throw new Error('Project access is unavailable.');
  }

  private async load(locator: Locator): Promise<RecallDocument | undefined> {
    const { kind, projectId, entityId, parentId } = locator;
    if (!projectId || !['project', 'milestone', 'task', 'comment'].includes(kind)) return undefined;
    // An explicit project lookup distinguishes revoked access from an empty task list.
    const project = await this.request<Entity>(`/api/projects/${segment(projectId)}`);
    if (project.id !== projectId) return undefined;
    if (kind === 'project') return entityId === projectId ? document(locator, project.name,
      fields(project, ['id', 'name', 'description', 'organizationId', 'isArchived', 'updatedAt']), project.updatedAt) : undefined;
    if (kind === 'milestone') {
      const row = await this.request<Entity>(`/api/milestones/${segment(entityId)}`);
      return row.projectId === projectId ? document(locator, row.name, fields(row, ['id', 'projectId', 'name', 'description', 'dueDate', 'updatedAt']), row.updatedAt) : undefined;
    }
    const taskId = kind === 'comment' ? parentId : entityId;
    if (!taskId) return undefined;
    const task = await this.request<Entity>(`/api/tasks/${segment(taskId)}`);
    if (task.projectId !== projectId || task.deletedAt) return undefined;
    if (kind === 'task') return document(locator, `${task.title} #${task.taskNumber}`, fields(task, taskFields), task.updatedAt);
    const comments = await this.request<Entity[]>(`/api/tasks/${segment(taskId)}/comments`);
    const row = comments.find(c => c.id === entityId);
    return row ? document(locator, `Comment on ${task.title}`, fields(row, ['id', 'content', 'authorName', 'userId', 'source', 'agentProvider', 'createdAt', 'updatedAt']), row.createdAt) : undefined;
  }

  async read(id: string, revision: string) {
    try { return checked(await this.load(sourceLocator(id)), revision); }
    catch { return checked(undefined, revision); }
  }

  async search(query: RecallQuery): Promise<RecallResult> {
    if (!query.projectId) return { hits: [], coverage: [{ source: 'projects', status: 'unavailable',
      detail: 'Select a stable projectId using list_projects. Project names are not unique.' }] };
    const projectId = query.projectId;
    const terms = recallTerms(query.query);
    const coverage: RecallResult['coverage'] = [];
    try {
      const project = await this.load({ kind: 'project', projectId, entityId: projectId });
      if (!project) throw new Error('Project unavailable');
      const [milestones, page] = await Promise.all([
        this.request<Entity[]>(`/api/milestones?${new URLSearchParams({ project_id: projectId })}`),
        this.request<{ tasks: Entity[]; hasMore: boolean; total: number }>(`/api/tasks?${new URLSearchParams({ project_id: projectId, limit: '100', offset: String(query.offset) })}`),
      ]);
      const score = (row: Entity) => {
        const text = JSON.stringify(fields(row, ['id', 'name', 'title', 'description'])).toLowerCase();
        return terms.reduce((n, term) => n + (text.includes(term) || (row.taskNumber != null && term.match(/(?:^|[-#])(\d+)$/)?.[1] === String(row.taskNumber)) ? 1 : 0), 0);
      };
      const ordered = [...page.tasks].filter(t => t.projectId === projectId && !t.deletedAt)
        .sort((a, b) => score(b) - score(a) || (a.status === 'completed' ? 1 : 0) - (b.status === 'completed' ? 1 : 0) || (a.priority ?? 1000) - (b.priority ?? 1000));
      // Hydrate only this bounded page's selected records, never every task's comments.
      const documents: RecallDocument[] = [project];
      const targets: Locator[] = [];
      const milestoneIds = new Set(ordered.slice(0, query.limit).map(t => t.milestoneId).filter(Boolean));
      const milestone = [...milestones].filter(m => m.projectId === projectId)
        .sort((a, b) => score(b) - score(a) || Number(milestoneIds.has(b.id)) - Number(milestoneIds.has(a.id)))[0];
      if (milestone && query.limit > 1) targets.push({ kind: 'milestone', projectId, entityId: milestone.id });
      for (const task of ordered.slice(0, Math.max(0, Math.floor((query.limit - 1 - targets.length) / 2)))) {
        targets.push({ kind: 'task', projectId, entityId: task.id });
        try {
          const comments = await this.request<Entity[]>(`/api/tasks/${segment(task.id)}/comments`);
          const relevant = [...comments].sort((a, b) => {
            const rank = (c: Entity) => terms.filter(t => String(c.content).toLowerCase().includes(t)).length;
            return rank(b) - rank(a) || String(b.createdAt).localeCompare(String(a.createdAt));
          })[0];
          if (relevant) targets.push({ kind: 'comment', projectId, entityId: relevant.id, parentId: task.id });
        } catch { coverage.push({ source: 'comments', status: 'unavailable', detail: `Comments for task ${task.id} could not be read.` }); }
      }
      for (const locator of targets) {
        try { const doc = await this.load(locator); if (doc) documents.push(doc); }
        catch { coverage.push({ source: locator.kind, status: 'unavailable', detail: 'A selected record became inaccessible while reading.' }); }
      }
      // Access can be revoked during hydration. Do not return the earlier project or task snippets in that case.
      await this.request(`/api/projects/${segment(projectId)}`);
      coverage.push({ source: 'projects', status: 'partial', detail:
        `Live project, selected milestone, and relevant tasks from candidate rows ${query.offset + 1}–${query.offset + page.tasks.length} of ${page.total}. ` +
        'Selected tasks include one relevant dated comment each. Comments are historical claims; live task fields govern current state. Read/list tools provide remaining milestones and comments.' });
      return { hits: documents.slice(0, query.limit).map(d => hit(d, terms)), coverage,
        ...(page.hasMore ? { nextOffset: query.offset + page.tasks.length } : {}) };
    } catch {
      return { hits: [], coverage: [{ source: 'projects', status: 'unavailable', detail: 'The current project could not be read. Check API connectivity and project access; this is not evidence of an empty project.' }] };
    }
  }
}
