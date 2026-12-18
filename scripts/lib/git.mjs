/**
 * Thin, read-only git helpers used by `scripts/generate.mjs` and
 * `scripts/validate.mjs`. Everything here is local: no network access.
 */

import { execFileSync } from 'node:child_process';
import { utcDateFromIso } from './core.mjs';

/** Run git in `root`. Never throws; returns `{ok, stdout, stderr}` with stdout kept verbatim. */
export function runGit(root, args) {
  try {
    const stdout = execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, stdout, stderr: '' };
  } catch (error) {
    return {
      ok: false,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message ?? error),
    };
  }
}

export function isGitWorkTree(root) {
  const result = runGit(root, ['rev-parse', '--is-inside-work-tree']);
  return result.ok && result.stdout.trim() === 'true';
}

/** Resolve `ref` to a full commit SHA, or `null` when it is not a commit in this repository. */
export function verifyCommit(root, ref) {
  if (typeof ref !== 'string' || ref.trim() === '') return null;
  const resolved = runGit(root, ['rev-parse', '--verify', '--quiet', ref]);
  if (!resolved.ok) return null;
  const sha = resolved.stdout.trim();
  if (!/^[0-9a-f]{40,64}$/.test(sha)) return null;
  const type = runGit(root, ['cat-file', '-t', sha]);
  return type.ok && type.stdout.trim() === 'commit' ? sha : null;
}

/**
 * Resolve the base commit a change set is compared against.
 *
 * Precedence:
 * 1. `baseRef === null`  -> explicitly disabled (self-consistency checks only).
 * 2. explicit `baseRef`  -> must resolve to a commit, otherwise an error.
 * 3. `env.GITHUB_BASE_SHA` (PR CI) -> must resolve to a commit, otherwise an error.
 * 4. `HEAD^` (first parent, i.e. previous commit).
 * 5. Single initial commit / no commits -> no base (everything counts as new).
 */
export function resolveBaseCommit(root, { baseRef, env = {} } = {}) {
  if (baseRef === null) return { sha: null, error: null };
  if (!isGitWorkTree(root)) {
    if (typeof baseRef === 'string' && baseRef !== '') {
      return { sha: null, error: `base ref "${baseRef}" was requested but "${root}" is not a git work tree` };
    }
    return { sha: null, error: null };
  }
  if (typeof baseRef === 'string' && baseRef !== '') {
    const sha = verifyCommit(root, baseRef);
    return sha ? { sha, error: null } : { sha: null, error: `base ref "${baseRef}" is not a commit in this repository` };
  }
  const envSha = env.GITHUB_BASE_SHA;
  if (envSha !== undefined && envSha !== '') {
    const sha = verifyCommit(root, envSha);
    return sha
      ? { sha, error: null }
      : { sha: null, error: `GITHUB_BASE_SHA="${envSha}" is not a commit in this repository (CI must checkout with fetch-depth: 0)` };
  }
  const parent = verifyCommit(root, 'HEAD^');
  if (parent) return { sha: parent, error: null };
  return { sha: null, error: null };
}

/** Most recent git commit date (committer date, UTC YYYY-MM-DD) of a repo-relative file, or null. */
export function getFileLastCommitDate(root, relPath) {
  const result = runGit(root, ['log', '-1', '--format=%cI', '--', relPath]);
  if (!result.ok) return null;
  return utcDateFromIso(result.stdout.trim());
}

/** Read a file as it existed at `sha`. Returns `{exists, text}`. */
export function readBaseFile(root, sha, relPath) {
  const result = runGit(root, ['show', `${sha}:${relPath}`]);
  return result.ok ? { exists: true, text: result.stdout } : { exists: false, text: '' };
}

/** Ids of tombstones (`deprecated/<id>.json`) present in the base commit. */
export function listBaseDeprecatedIds(root, sha) {
  const ids = new Set();
  const result = runGit(root, ['ls-tree', '-r', '--name-only', sha, '--', 'deprecated']);
  if (!result.ok) return ids;
  for (const line of result.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('deprecated/')) continue;
    const rest = trimmed.slice('deprecated/'.length);
    if (!rest.includes('/') && rest.endsWith('.json')) ids.add(rest.slice(0, -'.json'.length));
  }
  return ids;
}
