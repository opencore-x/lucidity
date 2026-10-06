import {
  ProjectCreationPlanSchema,
  ProjectPlanningContextSchema,
  ProjectPlanningResultSchema,
  literalProjectPlan,
  projectInputNeedsPlanning,
  type ProjectCreationPlan,
  type ProjectPlanningContext,
  type ProjectPlanningResult,
} from '@lucidity/shared';

export type ProjectCapture = {
  id: string;
  planId: string;
  text: string;
  organizationId: string | null;
  capturedAt: string;
  timeZone: string;
  state: 'queued' | 'planning' | 'saving' | 'needs_input' | 'failed' | 'done';
  context?: ProjectPlanningContext;
  plan?: ProjectCreationPlan;
  note?: string;
  projectName?: string;
  /** Persisted before any attempt; absent on older HTTP captures. */
  saveMode?: 'local';
};
export type ProjectCaptureSnapshot = {
  requests: readonly ProjectCapture[];
  hydrated: boolean;
  error?: string;
};
export interface ProjectCaptureStorage {
  load(): Promise<ProjectCapture[]>;
  save(requests: readonly ProjectCapture[]): Promise<void>;
}
export class RetryProjectCapture extends Error {}

/** Pending input is durable, separate from the projects cache, and never a project row.
 * Plan IDs survive reconnects. The API operation ID survives every save retry. */
export class ProjectCaptureQueue {
  private snapshot: ProjectCaptureSnapshot = { requests: [], hydrated: false };
  private listeners = new Set<() => void>();
  private writes = Promise.resolve();
  private hydration?: Promise<void>;
  private flushing?: Promise<void>;
  private stopped = false;
  private controller = new AbortController();
  constructor(
    private readonly deps: {
      storage: ProjectCaptureStorage;
      id: () => string;
      canPlan: () => boolean;
      canSave: () => boolean;
      context: (request: ProjectCapture, signal: AbortSignal) => Promise<ProjectPlanningContext>;
      plan: (request: ProjectCapture, signal: AbortSignal) => Promise<ProjectPlanningResult>;
      create: (request: ProjectCapture, signal: AbortSignal) => Promise<{ name: string }>;
      createLocal?: (request: ProjectCapture, signal: AbortSignal) => Promise<{ name: string }>;
      onCreated: () => void;
    }
  ) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(snapshot: ProjectCaptureSnapshot) {
    this.snapshot = snapshot;
    this.listeners.forEach((listener) => listener());
  }
  hydrate() {
    return (this.hydration ??= this.deps.storage
      .load()
      .then((requests) => {
        if (this.stopped) return;
        for (const request of requests) {
          if (
            !request.id ||
            !request.planId ||
            typeof request.text !== 'string' ||
            !['queued', 'planning', 'saving', 'needs_input', 'failed', 'done'].includes(
              request.state
            )
          )
            throw new Error('Unreadable project request.');
          if (request.plan) ProjectCreationPlanSchema.parse(request.plan);
          if (request.context) ProjectPlanningContextSchema.parse(request.context);
          if (request.saveMode !== undefined && request.saveMode !== 'local')
            throw new Error('Unreadable project save route.');
        }
        this.publish({
          hydrated: true,
          requests: requests.map((request) => ({
            ...request,
            state:
              request.state === 'planning' || request.state === 'saving' ? 'queued' : request.state,
          })),
        });
      })
      .catch(() => {
        this.publish({
          ...this.snapshot,
          error: 'Saved project requests could not be read. Restart the app to try again.',
        });
      }));
  }
  private change(update: (requests: readonly ProjectCapture[]) => readonly ProjectCapture[]) {
    const operation = this.writes.then(async () => {
      if (this.stopped) return;
      const requests = update(this.snapshot.requests);
      try {
        await this.deps.storage.save(requests);
      } catch (error) {
        if (!this.stopped)
          this.publish({
            ...this.snapshot,
            error: 'Could not save your request on this device. Free some space and try again.',
          });
        throw error;
      }
      if (!this.stopped) this.publish({ hydrated: true, requests });
    });
    this.writes = operation.catch(() => {});
    return operation;
  }
  private patch(id: string, value: Partial<ProjectCapture>) {
    return this.change((requests) =>
      requests.map((request) => (request.id === id ? { ...request, ...value } : request))
    );
  }
  async enqueue(text: string, organizationId: string | null, timeZone: string) {
    await this.hydrate();
    if (!this.snapshot.hydrated) throw new Error(this.snapshot.error);
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > 8000)
      throw new Error('Enter a project name or request of up to 8,000 characters.');
    let id = this.deps.id();
    await this.change((requests) => {
      const duplicate = requests.find(
        (request) =>
          request.text === trimmed &&
          request.organizationId === organizationId &&
          request.state !== 'done'
      );
      if (duplicate) {
        id = duplicate.id;
        return requests;
      }
      if (requests.filter((request) => request.state !== 'done').length >= 100)
        throw new Error('Finish or remove some pending project requests first.');
      return [
        ...requests,
        {
          id,
          planId: this.deps.id(),
          text: trimmed,
          organizationId,
          timeZone,
          capturedAt: new Date().toISOString(),
          state: 'queued',
          ...(projectInputNeedsPlanning(trimmed)
            ? {}
            : {
                plan: literalProjectPlan(trimmed, organizationId),
                ...(this.deps.createLocal ? { saveMode: 'local' as const } : {}),
              }),
        },
      ];
    });
    void this.flush();
    return id;
  }
  async retry(id: string, text?: string) {
    await this.change((requests) =>
      requests.map((request) => {
        if (request.id !== id || !['failed', 'needs_input'].includes(request.state)) return request;
        const next = text?.trim() ?? request.text;
        if (!next || next.length > 8000)
          throw new Error('Enter a request of up to 8,000 characters.');
        if (request.saveMode === 'local' && projectInputNeedsPlanning(next))
          throw new Error(
            'Use a plain project name here. Start a new request for project planning.'
          );
        return {
          ...request,
          text: next,
          state: 'queued',
          note: undefined,
          // A failed interpretation is a new model turn, never a repeated terminal receipt.
          planId: request.plan ? request.planId : this.deps.id(),
          ...(text !== undefined
            ? {
                context: undefined,
                plan: projectInputNeedsPlanning(next)
                  ? undefined
                  : literalProjectPlan(next, request.organizationId),
                planId: this.deps.id(),
              }
            : {}),
        };
      })
    );
    void this.flush();
  }
  async remove(id: string) {
    // Once HTTP commit starts its outcome must be reconciled, not hidden by Cancel.
    await this.change((requests) =>
      requests.filter((request) => request.id !== id || request.state === 'saving')
    );
  }
  /** Keep the creation composer open until this attempt finishes or waits for connectivity. */
  async submit(text: string, organizationId: string | null, timeZone: string, previousId?: string) {
    const previous = this.snapshot.requests.find((entry) => entry.id === previousId);
    if (
      previous &&
      !['failed', 'needs_input'].includes(previous.state) &&
      previous.text !== text.trim()
    )
      throw new Error(
        'This project is already being created. Wait for it to finish before changing it.'
      );
    const id = previous?.id ?? (await this.enqueue(text, organizationId, timeZone));
    const existing = this.snapshot.requests.find((entry) => entry.id === id);
    if (existing && ['failed', 'needs_input'].includes(existing.state)) await this.retry(id, text);
    await this.flush();
    if (this.snapshot.error) throw new Error(this.snapshot.error);
    const result = this.snapshot.requests.find((entry) => entry.id === id);
    if (!result || this.stopped) throw new Error('Project creation was cancelled.');
    if (result.state === 'failed' || result.state === 'needs_input')
      throw new Error(result.note || 'Could not create this project. Your text is kept here.');
    return result;
  }
  async flush(): Promise<void> {
    await this.hydrate();
    return (this.flushing ??= this.flushPending().finally(() => {
      this.flushing = undefined;
    }));
  }
  private async flushPending() {
    if (this.stopped || !this.snapshot.hydrated || this.snapshot.error) return;
    const attempted = new Set<string>();
    for (;;) {
      const pending = this.snapshot.requests.find(
        (entry) => entry.state === 'queued' && !attempted.has(entry.id)
      );
      if (!pending) break;
      attempted.add(pending.id);
      if (this.stopped || pending.state !== 'queued') continue;
      if (!this.deps.canSave() || (!pending.plan && !this.deps.canPlan())) continue;
      let request = pending;
      try {
        if (!request.plan) {
          await this.patch(request.id, { state: 'planning', note: undefined });
          if (!request.context) {
            const context = ProjectPlanningContextSchema.parse(
              await this.deps.context(request, this.controller.signal)
            );
            request = { ...request, context };
            await this.patch(request.id, { context });
          }
          if (this.stopped || !this.snapshot.requests.some((entry) => entry.id === request.id))
            continue;
          const result = ProjectPlanningResultSchema.parse(
            await this.deps.plan(request, this.controller.signal)
          );
          if (result.status === 'clarify') {
            await this.patch(request.id, { state: 'needs_input', note: result.question });
            continue;
          }
          if (result.plan.name.toLocaleLowerCase() === request.text.toLocaleLowerCase())
            throw new Error('The request was returned unchanged. Edit it or try again.');
          if (
            result.plan.organizationId &&
            !request.context?.organizations.some((org) => org.id === result.plan.organizationId)
          )
            throw new Error('That organization is unavailable. Edit the request and try again.');
          request = { ...request, plan: result.plan };
          // Persist interpretation BEFORE attempting the only mutation.
          await this.patch(request.id, { plan: result.plan });
        }
        if (this.stopped || !this.snapshot.requests.some((entry) => entry.id === request.id))
          continue;
        await this.patch(request.id, { state: 'saving' });
        if (this.stopped || !this.snapshot.requests.some((entry) => entry.id === request.id))
          continue;
        // Never reroute an older capture: its HTTP commit may already have happened.
        const create = request.saveMode === 'local' ? this.deps.createLocal : this.deps.create;
        if (!create) throw new RetryProjectCapture();
        const project = await create(request, this.controller.signal);
        if (this.stopped) return;
        await this.patch(request.id, {
          state: 'done',
          note: undefined,
          projectName: project.name,
        });
        this.deps.onCreated();
      } catch (error) {
        if (this.stopped) return;
        if (this.snapshot.error) return; // disk failed: retain the last durable state
        await this.patch(request.id, {
          state: error instanceof RetryProjectCapture ? 'queued' : 'failed',
          note:
            error instanceof RetryProjectCapture
              ? undefined
              : error instanceof Error
                ? error.message
                : 'Could not process this request. Try again.',
        });
      }
    }
  }
  dispose() {
    this.stopped = true;
    this.controller.abort();
  }
}
