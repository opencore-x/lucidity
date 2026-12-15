export interface FileContent {
  path: string;
  text: string;
  version: string;
}
export interface FileIndex {
  paths: string[];
  directories?: string[];
  truncated: boolean;
}
export interface Change {
  path: string;
  status: string;
  previousPath?: string;
}
export interface Changes {
  branch: string;
  head: string;
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  files: Change[];
  committed?: { base: string; files: Change[] };
  committedError?: string;
}
export interface FileDiff {
  committed?: boolean;
  path: string;
  before: string;
  after: string;
  base: string;
}
export type SaveResult =
  | { ok: true; file: FileContent }
  | { ok: false; disk: FileContent | null };
