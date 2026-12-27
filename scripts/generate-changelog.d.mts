import type { ChangelogEntry } from '../shared/changelog';

export interface ParseGitChangelogOptions {
  version?: string;
}

export interface LoadGitChangelogOptions extends ParseGitChangelogOptions {
  cwd?: string;
  limit?: number;
  execGit?: () => string;
}

export function parseGitCommitsToChangelogEntries(
  rawLog: string,
  options?: ParseGitChangelogOptions
): ChangelogEntry[];

export function loadGitChangelogEntries(
  options?: LoadGitChangelogOptions
): ChangelogEntry[];
