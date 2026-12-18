import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateRepo } from '../scripts/validate.mjs';
import { extractReadmeSection, generateRepo } from '../scripts/generate.mjs';
import { REPO_ROOT } from './helpers.mjs';

test('this repository is self-consistent: rules, tombstones, index.json and README generated region', () => {
  // baseRef: null -> self-consistency only; base-commit checks run separately
  // via `node scripts/validate.mjs` (GITHUB_BASE_SHA / HEAD^).
  const result = validateRepo({ root: REPO_ROOT, baseRef: null });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.ok(result.counts.rules >= 28, `expected at least the 28 initial rules, found ${result.counts.rules}`);

  const index = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'index.json'), 'utf8'));
  assert.deepEqual(Object.keys(index), ['schemaVersion', 'rules', 'deprecated']);
  assert.equal(index.schemaVersion, 1);
  assert.equal(index.rules.length, result.counts.rules);
  assert.equal(index.deprecated.length, result.counts.deprecated);

  const ids = index.rules.map((entry) => entry.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.equal(new Set(ids).size, ids.length);
  for (const entry of index.rules) {
    assert.deepEqual(Object.keys(entry), ['id', 'name', 'api', 'version', 'author', 'lastUpdate']);
    assert.match(entry.lastUpdate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, `${entry.id}.json`)), `${entry.id}.json must exist at the repository root`);
  }
  for (const entry of index.deprecated) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, 'deprecated', `${entry.id}.json`)), `deprecated/${entry.id}.json must exist`);
  }

  // generation is deterministic: a fresh run produces no changes
  const generated = generateRepo({ root: REPO_ROOT, write: false });
  assert.deepEqual(generated.changed, { index: false, readme: false });
  assert.equal(generated.indexText, fs.readFileSync(path.join(REPO_ROOT, 'index.json'), 'utf8'));

  // README generated region equals the rendered section
  const readmeText = fs.readFileSync(path.join(REPO_ROOT, 'README.md'), 'utf8');
  assert.equal(extractReadmeSection(readmeText), generated.rulesSection);
});
