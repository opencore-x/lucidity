import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  AutomationJobSchema,
  AutomationRunSchema,
  type AutomationJob,
  type AutomationRun,
} from '@lucidity/shared';

/** Only the daemon writes this store; CLI and phone go through its authenticated gateway. */
export class AutomationStore {
  constructor(readonly directory: string) {
    mkdirSync(join(directory, 'runs'), { recursive: true, mode: 0o700 });
  }
  private write(path: string, value: unknown) {
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(temporary, path);
  }
  jobs(): AutomationJob[] {
    const path = join(this.directory, 'jobs.json');
    if (!existsSync(path)) return [];
    // Corruption must be surfaced, never mistaken for an empty store and overwritten.
    return AutomationJobSchema.array().parse(
      JSON.parse(readFileSync(path, 'utf8')),
    );
  }
  saveJob(job: AutomationJob) {
    const jobs = this.jobs();
    this.write(join(this.directory, 'jobs.json'), [
      ...jobs.filter((row) => row.id !== job.id),
      AutomationJobSchema.parse(job),
    ]);
  }
  run(id: string): AutomationRun {
    if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('Invalid run ID');
    return AutomationRunSchema.parse(
      JSON.parse(
        readFileSync(join(this.directory, 'runs', `${id}.json`), 'utf8'),
      ),
    );
  }
  saveRun(run: AutomationRun) {
    if (!/^[a-zA-Z0-9-]+$/.test(run.id)) throw new Error('Invalid run ID');
    this.write(
      join(this.directory, 'runs', `${run.id}.json`),
      AutomationRunSchema.parse(run),
    );
  }
  runs(): AutomationRun[] {
    return readdirSync(join(this.directory, 'runs'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => this.run(name.slice(0, -5)))
      .sort((a, b) => b.id.localeCompare(a.id));
  }
}
