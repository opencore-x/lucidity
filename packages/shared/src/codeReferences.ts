import { PROJECT_KEY_MAX_LENGTH, PROJECT_KEY_MIN_LENGTH } from './constants.js';

/** A Code workspace's GitHub repository, taken only from a trusted `https://github.com/owner/repo`. */
export type GitHubRepository = { owner: string; repo: string };

export type CodeReference =
  | { kind: 'task'; identifier: string }
  | { kind: 'issue'; owner: string; repo: string; number: number; url: string };

export type CodeReferenceSegment = { text: string; reference?: CodeReference };

const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}';
const REPO = '[A-Za-z0-9._-]{1,100}';

/** The daemon reports `htmlUrl` only for a github.com `origin`. Anything else stays unlinked. */
export function githubRepository(htmlUrl: unknown): GitHubRepository | undefined {
  if (typeof htmlUrl !== 'string' || htmlUrl.length > 300) return;
  const match = new RegExp(`^https://github\\.com/(${OWNER})/(${REPO}?)(?:\\.git)?/?$`).exec(htmlUrl);
  if (!match || match[2] === '.' || match[2] === '..' || !match[2]) return;
  return { owner: match[1]!, repo: match[2] };
}

export function githubIssueUrl({ owner, repo }: GitHubRepository, number: number) {
  return `https://github.com/${owner}/${repo}/issues/${number}`;
}

// Uppercase hyphenated numbers that are standards, encodings or model names rather than tasks.
// The project key pattern allows these, so a reply mentioning UTF-8 or SHA-256 would otherwise light up.
export const NOT_TASK_KEYS = new Set([
  'AES', 'ARM', 'BS', 'CP', 'CVE', 'CWE', 'DDR', 'ECMA', 'ES', 'FIPS', 'GMT', 'GPT', 'HTTP', 'IEC',
  'IEEE', 'IPV', 'ISO', 'LTE', 'MD', 'PCIE', 'RFC', 'RSA', 'SHA', 'SSL', 'TLS', 'UTC', 'UTF', 'WCAG', 'X86',
]);

// Mirrors the API's identifier route (`[A-Z][A-Z0-9]{1,5}-\d+`), as a standalone word. A path,
// filename, branch or version on either side (`docs/LUCI-1`, `LUCI-1.ts`, `LUCI-1/fix`, `LUCI-1-fix`,
// `GPT-5.5`, `CVE-2024-1234`) means it is part of something else. Sentence punctuation followed by a
// space or the end of the text (`LUCI-1. Next`, `(LUCI-1)`) still counts.
const TASK = `(?<![\\w./\\\\#@-])([A-Z][A-Z0-9]{${PROJECT_KEY_MIN_LENGTH - 1},${PROJECT_KEY_MAX_LENGTH - 1}})-([1-9]\\d{0,6})(?![\\w/\\\\]|[-.:]\\w)`;
// `#232` or `owner/repo#232` as a standalone word. An HTML entity (`&#232;`), anchor, path, URL
// fragment or a longer word on either side keeps it plain.
const ISSUE = `(?<![\\w&./\\\\#@:-])(?:(${OWNER})/(${REPO}))?#([1-9]\\d{0,6})(?![\\w/\\\\#]|[-.:;]\\w)`;
const taskPattern = new RegExp(TASK, 'g');
const combinedPattern = new RegExp(`${TASK}|${ISSUE}`, 'g');

export const TASK_IDENTIFIER_PATTERN = /^[A-Z][A-Z0-9]{1,5}-[1-9]\d{0,6}$/;

/** Task identifiers only, for text that is not tied to a repository. */
export function splitTaskReferences(text: string): CodeReferenceSegment[] {
  return split(text, taskPattern);
}

/**
 * Task identifiers and, when the conversation's repository is known, GitHub issue references.
 * A bare `#232` belongs to that repository. `owner/repo#232` names its own repository and is
 * still only linked in a GitHub workspace, so another host's syntax is never sent to GitHub.
 */
export function splitCodeReferences(text: string, repository?: GitHubRepository): CodeReferenceSegment[] {
  return split(text, repository ? combinedPattern : taskPattern, repository);
}

function split(text: string, pattern: RegExp, repository?: GitHubRepository): CodeReferenceSegment[] {
  const segments: CodeReferenceSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const reference = referenceOf(match, repository);
    if (!reference) continue;
    const start = match.index!;
    if (start > last) segments.push({ text: text.slice(last, start) });
    segments.push({ text: match[0], reference });
    last = start + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

function referenceOf(match: RegExpMatchArray, repository?: GitHubRepository): CodeReference | undefined {
  if (match[1]) return NOT_TASK_KEYS.has(match[1]) ? undefined : { kind: 'task', identifier: match[0] };
  if (!repository || !match[5]) return;
  const owner = match[3] ?? repository.owner, repo = match[4] ?? repository.repo;
  if (repo === '.' || repo === '..' || repo.endsWith('.git')) return;
  const number = Number(match[5]);
  return { kind: 'issue', owner, repo, number, url: githubIssueUrl({ owner, repo }, number) };
}
