import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { GH_PATH } from '../coding/listPrs.js';

const exec = promisify(execFile);
const MAX_ISSUES = 100;
const MAX_BODY = 2000;
const MAX_COMMENTS = 5;
const MAX_COMMENT = 500;
const MAX_TOTAL = 60_000;

interface GhIssue {
  number: number;
  title: string;
  body?: string;
  url: string;
  updatedAt: string;
  labels?: { name: string }[];
  comments?: { author?: { login?: string }; body?: string }[];
}

/** Shortest useful form of each issue, newest comments only, within what a prompt can hold. */
export function summarizeIssues(issues: GhIssue[]): string {
  const kept: unknown[] = [];
  let size = 0;
  for (const issue of issues) {
    const entry = {
      number: issue.number,
      title: issue.title,
      url: issue.url,
      updatedAt: issue.updatedAt,
      labels: issue.labels?.map((label) => label.name) ?? [],
      body: (issue.body ?? '').slice(0, MAX_BODY),
      comments: (issue.comments ?? []).slice(-MAX_COMMENTS).map((comment) => ({
        author: comment.author?.login,
        body: (comment.body ?? '').slice(0, MAX_COMMENT),
      })),
    };
    size += JSON.stringify(entry).length;
    if (size > MAX_TOTAL) break;
    kept.push(entry);
  }
  return JSON.stringify({ issues: kept, omitted: issues.length - kept.length });
}

/**
 * The daemon reads issues itself, so an automation gets them without its sandbox gaining the
 * network or GitHub credentials. A failure stops the run rather than reading as "no issues".
 */
export async function readGitHubIssues(root: string, signal?: AbortSignal, origin?: string): Promise<string> {
  try {
    const { stdout } = await exec(
      'gh',
      ['issue', 'list', ...(origin ? ['--repo', origin] : []), '--state', 'open', '--limit', String(MAX_ISSUES), '--json', 'number,title,body,url,updatedAt,labels,comments'],
      { cwd: root, env: { ...process.env, PATH: GH_PATH }, maxBuffer: 32 * 1024 * 1024, timeout: 60_000, signal },
    );
    return summarizeIssues(JSON.parse(stdout) as GhIssue[]);
  } catch (error) {
    const stderr = (error as { stderr?: unknown })?.stderr;
    const reason = typeof stderr === 'string' && stderr.trim() ? stderr : error instanceof Error ? error.message : String(error);
    throw new Error(`GitHub issues could not be read: ${(reason.split('\n')[0] ?? '').slice(0, 200)}`);
  }
}
