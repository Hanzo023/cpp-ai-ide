import type { ChangelogEntry } from '../shared/changelog';

export interface ParseGitChangelogOptions {
  version?: string;
}

export interface LoadGitChangelogOptions extends ParseGitChangelogOptions {
  cwd?: string;
  limit?: number;
  changelogFile?: string;
  execGit?: () => string;
}

export interface GitHubCommitPayload {
  sha?: string;
  parents?: unknown[];
  commit?: {
    message?: string;
    author?: { date?: string };
    committer?: { date?: string };
  };
}

export interface FetchGitHubChangelogOptions extends ParseGitChangelogOptions {
  cwd?: string;
  repo?: string;
  limit?: number;
  token?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function parseGitCommitsToChangelogEntries(
  rawLog: string,
  options?: ParseGitChangelogOptions
): ChangelogEntry[];

export function parseGitHubCommitsToChangelogEntries(
  commits: GitHubCommitPayload[],
  options?: ParseGitChangelogOptions
): ChangelogEntry[];

export function fetchGitHubChangelogEntries(
  options?: FetchGitHubChangelogOptions
): Promise<ChangelogEntry[]>;

export function loadGitChangelogEntries(
  options?: LoadGitChangelogOptions
): ChangelogEntry[];
