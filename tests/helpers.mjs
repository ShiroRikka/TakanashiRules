/**
 * Shared helpers for offline tests: temp directories, git fixtures with
 * deterministic commit dates, and valid sample rules / tombstones.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateRepo } from '../scripts/generate.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULT_README = [
  '# TakanashiRules',
  '',
  '手写说明：请勿修改下方生成区。',
  '',
  '<!-- RULES:START -->',
  '<!-- RULES:END -->',
  '',
  '尾部手写说明。',
  '',
].join('\n');

/** Commit date used for fixture rule files: 2026-01-02T03:04:05Z -> UTC date 2026-01-02. */
export const RULE_COMMIT_DATE = '2026-01-02T03:04:05Z';
/** Fallback date passed to the generator / validator in fixtures. */
export const FIXTURE_FALLBACK_DATE = '2026-01-01';

export function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'takanashi-rules-test-'));
}

export function removeDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

/** Write `{relativePath: string | object}` into `root` (objects are serialized as pretty JSON). */
export function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`, 'utf8');
  }
}

export function writeJson(root, rel, value) {
  writeFiles(root, { [rel]: value });
}

export function runGit(root, args, env = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
  });
}

export function initGitRepo(root) {
  runGit(root, ['init', '-q', '-b', 'main']);
  runGit(root, ['config', 'user.name', 'TakanashiRules Test']);
  runGit(root, ['config', 'user.email', 'test@takanashi.invalid']);
  runGit(root, ['config', 'commit.gpgsign', 'false']);
  runGit(root, ['config', 'core.autocrlf', 'false']);
}

/** Stage everything and commit with fixed author/committer dates. Returns the commit SHA. */
export function commitAll(root, message, date = RULE_COMMIT_DATE) {
  runGit(root, ['add', '-A']);
  runGit(root, ['commit', '-q', '--no-verify', '-m', message], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
  return runGit(root, ['rev-parse', 'HEAD']).trim();
}

export function rule(overrides = {}) {
  return {
    id: 'example-zy',
    name: '示例资源',
    api: 'https://example.com/api.php/provide/vod',
    version: 1,
    ...overrides,
  };
}

export function tombstone(overrides = {}) {
  return {
    id: 'old-zy',
    name: '旧源',
    api: 'https://old.example.com/api.php/provide/vod',
    version: 1,
    deprecatedAt: '2026-01-02',
    ...overrides,
  };
}

/**
 * Create a git-backed fixture repo whose committed state is fully generated
 * and valid (rules commit at RULE_COMMIT_DATE, then a generated files commit).
 *
 * @param {object} [options]
 * @param {Record<string, object>} [options.rules] rule files keyed by id
 * @param {Record<string, object>} [options.deprecated] tombstone files keyed by id
 * @param {string} [options.readme]
 */
export function makeGeneratedRepo({ rules = {}, deprecated = {}, readme = DEFAULT_README } = {}) {
  const dir = makeTempDir();
  const files = { 'README.md': readme };
  for (const [id, value] of Object.entries(rules)) files[`${id}.json`] = value;
  for (const [id, value] of Object.entries(deprecated)) files[`deprecated/${id}.json`] = value;
  writeFiles(dir, files);
  initGitRepo(dir);
  const rulesSha = commitAll(dir, 'add rules', RULE_COMMIT_DATE);
  const result = generateRepo({ root: dir, date: FIXTURE_FALLBACK_DATE });
  const generatedSha = commitAll(dir, 'generate index.json and README tables', '2026-01-02T04:00:00Z');
  return { dir, rulesSha, generatedSha, result };
}
