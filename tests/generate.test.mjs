import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  FALLBACK_LAST_UPDATE,
  applyReadmeSection,
  buildIndex,
  extractReadmeSection,
  formatJson,
  locateReadmeSection,
  renderRulesSection,
  resolveFallbackDate,
} from '../scripts/lib/core.mjs';
import { generateRepo } from '../scripts/generate.mjs';
import {
  DEFAULT_README,
  FIXTURE_FALLBACK_DATE,
  REPO_ROOT,
  commitAll,
  initGitRepo,
  makeGeneratedRepo,
  makeTempDir,
  removeDir,
  rule,
  tombstone,
  writeFiles,
  writeJson,
} from './helpers.mjs';

const GENERATE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'generate.mjs');

function sampleIndex() {
  return buildIndex({
    rules: [
      { id: 'zeta-zy', name: 'Z源', api: 'https://z.example.com:8443/api.php/provide/vod', version: 3, author: 'Alice', lastUpdate: '2026-02-03' },
      { id: 'alpha-zy', name: 'A源', api: 'https://a.example.com/api.php/provide/vod', lastUpdate: '2026-01-02' },
      { id: 'proxy-zy', name: '代理|源', api: 'https://pz.v88.qzz.io/?url=https://lovedan.net/api.php/provide/vod', lastUpdate: '2026-01-03' },
    ],
    deprecated: [
      { id: 'old-b', name: 'B旧源', deprecatedAt: '2026-01-05' },
      { id: 'old-a', name: 'A旧源', deprecatedAt: '2026-01-04', reason: '源站失效' },
    ],
  });
}

test('buildIndex sorts by id, emits exact field sets and omits missing reason/author', () => {
  const index = sampleIndex();
  assert.deepEqual(Object.keys(index), ['schemaVersion', 'rules', 'deprecated']);
  assert.equal(index.schemaVersion, 1);
  assert.deepEqual(index.rules, [
    { id: 'alpha-zy', name: 'A源', api: 'https://a.example.com/api.php/provide/vod', version: 1, author: '', lastUpdate: '2026-01-02' },
    { id: 'proxy-zy', name: '代理|源', api: 'https://pz.v88.qzz.io/?url=https://lovedan.net/api.php/provide/vod', version: 1, author: '', lastUpdate: '2026-01-03' },
    { id: 'zeta-zy', name: 'Z源', api: 'https://z.example.com:8443/api.php/provide/vod', version: 3, author: 'Alice', lastUpdate: '2026-02-03' },
  ]);
  for (const entry of index.rules) {
    assert.deepEqual(Object.keys(entry), ['id', 'name', 'api', 'version', 'author', 'lastUpdate']);
  }
  assert.deepEqual(index.deprecated, [
    { id: 'old-a', name: 'A旧源', since: '2026-01-04', reason: '源站失效' },
    { id: 'old-b', name: 'B旧源', since: '2026-01-05' },
  ]);
  assert.deepEqual(Object.keys(index.deprecated[1]), ['id', 'name', 'since']);
  assert.equal('reason' in index.deprecated[1], false);
  assert.equal('generatedAt' in index, false);
  for (const forbidden of ['detail', 'tags', 'description', 'icon']) {
    assert.equal(forbidden in index.rules[0], false);
  }
});

test('buildIndex defaults deprecated to [] and requires a valid lastUpdate', () => {
  const index = buildIndex({ rules: [] });
  assert.deepEqual(index, { schemaVersion: 1, rules: [], deprecated: [] });
  assert.throws(
    () => buildIndex({ rules: [{ id: 'a-zy', name: 'A', api: 'https://a.example.com/api', version: 1, author: '' }] }),
    /lastUpdate/,
  );
  assert.throws(
    () => buildIndex({ rules: [{ id: 'a-zy', name: 'A', api: 'https://a.example.com/api', version: 1, author: '', lastUpdate: '2026-02-30' }] }),
    /lastUpdate/,
  );
});

test('renderRulesSection renders the rules table, host-only column and optional deprecated table', () => {
  const index = sampleIndex();
  const section = renderRulesSection(index);
  assert.ok(section.includes('| 规则标识 | 名称 | 作者 | 版本 | 最近更新 | API 主机 |'));
  assert.ok(section.includes('| --- | --- | --- | --- | --- | --- |'));
  assert.ok(section.includes('| [`alpha-zy`](./alpha-zy.json) | A源 | — | 1 | 2026-01-02 | a.example.com |'));
  assert.ok(section.includes('| [`proxy-zy`](./proxy-zy.json) | 代理\\|源 | — | 1 | 2026-01-03 | pz.v88.qzz.io |'));
  assert.ok(section.includes('| [`zeta-zy`](./zeta-zy.json) | Z源 | Alice | 3 | 2026-02-03 | z.example.com:8443 |'));
  // only the host is shown, never the path / query / scheme
  assert.equal(section.includes('api.php/provide/vod'), false);
  assert.equal(section.includes('https://'), false);
  assert.equal(section.includes('lovedan.net'), false);
  // deprecated table
  assert.ok(section.includes('### 已下架规则'));
  assert.ok(section.includes('| 规则标识 | 名称 | 下架日期 | 原因 |'));
  assert.ok(section.includes('| [`old-a`](./deprecated/old-a.json) | A旧源 | 2026-01-04 | 源站失效 |'));
  assert.ok(section.includes('| [`old-b`](./deprecated/old-b.json) | B旧源 | 2026-01-05 | — |'));
  assert.ok(section.endsWith('\n'));

  // deprecated table is omitted entirely when there are no tombstones
  const withoutDeprecated = renderRulesSection(buildIndex({ rules: [{ id: 'alpha-zy', name: 'A源', api: 'https://a.example.com/api', lastUpdate: '2026-01-02' }] }));
  assert.equal(withoutDeprecated.includes('已下架'), false);
  assert.equal(withoutDeprecated.includes('下架日期'), false);
  assert.ok(withoutDeprecated.endsWith('\n'));

  // rules rows are sorted by id regardless of input order
  const reversed = renderRulesSection({ schemaVersion: 1, deprecated: [], rules: [...index.rules].reverse() });
  assert.ok(reversed.indexOf('alpha-zy') < reversed.indexOf('proxy-zy'));
  assert.ok(reversed.indexOf('proxy-zy') < reversed.indexOf('zeta-zy'));
});

test('README marker replacement is idempotent, keeps hand-written text and rejects missing/misordered markers', () => {
  const inner = renderRulesSection(sampleIndex());
  const updated = applyReadmeSection(DEFAULT_README, inner);
  assert.ok(updated.includes(`<!-- RULES:START -->\n${inner}<!-- RULES:END -->`));
  assert.ok(updated.startsWith('# TakanashiRules\n\n手写说明：请勿修改下方生成区。\n'));
  assert.ok(updated.endsWith('尾部手写说明。\n'));
  assert.equal(extractReadmeSection(updated), inner);
  assert.equal(applyReadmeSection(updated, inner), updated);

  assert.equal(locateReadmeSection('# no markers\n').ok, false);
  assert.equal(locateReadmeSection('<!-- RULES:START -->\n<!-- RULES:END -->\n<!-- RULES:END -->').ok, false);
  assert.throws(() => applyReadmeSection('# no markers\n', inner), /README\.md/);
  assert.throws(() => applyReadmeSection('<!-- RULES:END -->\n<!-- RULES:START -->\n', inner), /out of order/);
});

test('formatJson is deterministic pretty JSON with LF and trailing newline', () => {
  const text = formatJson({ b: 1, a: [2, 3] });
  assert.equal(text, '{\n  "b": 1,\n  "a": [\n    2,\n    3\n  ]\n}\n');
  assert.equal(text.includes('\r'), false);
});

test('resolveFallbackDate: --date beats SOURCE_DATE beats SOURCE_DATE_EPOCH beats 1970-01-01', () => {
  assert.equal(resolveFallbackDate(), FALLBACK_LAST_UPDATE);
  assert.equal(resolveFallbackDate({ env: {} }), FALLBACK_LAST_UPDATE);
  assert.equal(resolveFallbackDate({ date: '2026-12-19', env: { SOURCE_DATE: '2020-01-01' } }), '2026-12-19');
  assert.equal(resolveFallbackDate({ env: { SOURCE_DATE: '2020-01-02', SOURCE_DATE_EPOCH: '100' } }), '2020-01-02');
  assert.equal(resolveFallbackDate({ env: { SOURCE_DATE_EPOCH: '0' } }), '1970-01-01');
  assert.equal(resolveFallbackDate({ env: { SOURCE_DATE_EPOCH: '1770000000' } }), new Date(1770000000 * 1000).toISOString().slice(0, 10));
  assert.throws(() => resolveFallbackDate({ date: '2026-13-40' }), /invalid fallback date/);
  assert.throws(() => resolveFallbackDate({ date: '2026-02-30' }), /invalid fallback date/);
  assert.throws(() => resolveFallbackDate({ env: { SOURCE_DATE: 'nope' } }), /SOURCE_DATE/);
  assert.throws(() => resolveFallbackDate({ env: { SOURCE_DATE_EPOCH: 'abc' } }), /SOURCE_DATE_EPOCH/);
});

test('generateRepo produces deterministic index.json and README from git-committed rules', () => {
  const { dir, result } = makeGeneratedRepo({
    rules: {
      'example-zy': rule(),
      'zeta-zy': rule({ id: 'zeta-zy', name: 'Z源', api: 'https://z.example.com/api.php/provide/vod', author: '张三' }),
    },
  });
  try {
    assert.deepEqual(result.changed, { index: true, readme: true });
    assert.deepEqual(result.index.rules.map((entry) => [entry.id, entry.lastUpdate, entry.author]), [
      ['example-zy', '2026-01-02', ''],
      ['zeta-zy', '2026-01-02', '张三'],
    ]);
    assert.equal(result.index.deprecated.length, 0);

    // files on disk match the returned texts byte for byte (LF only)
    const indexOnDisk = fs.readFileSync(path.join(dir, 'index.json'), 'utf8');
    const readmeOnDisk = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    assert.equal(indexOnDisk, result.indexText);
    assert.equal(readmeOnDisk, result.readmeText);
    assert.equal(indexOnDisk.includes('\r'), false);
    assert.equal(readmeOnDisk.includes('\r'), false);
    assert.equal(extractReadmeSection(readmeOnDisk), result.rulesSection);

    // README hand-written parts survive, generated tables are inside the markers
    assert.ok(readmeOnDisk.includes('手写说明：请勿修改下方生成区。'));
    assert.ok(readmeOnDisk.includes('尾部手写说明。'));
    assert.ok(readmeOnDisk.includes('| [`example-zy`](./example-zy.json) | 示例资源 | — | 1 | 2026-01-02 | example.com |'));

    // second run: byte-identical output, nothing changed
    const second = generateRepo({ root: dir, date: FIXTURE_FALLBACK_DATE });
    assert.deepEqual(second.changed, { index: false, readme: false });
    assert.equal(second.indexText, result.indexText);
    assert.equal(second.readmeText, result.readmeText);
    assert.equal(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'), indexOnDisk);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), readmeOnDisk);
  } finally {
    removeDir(dir);
  }
});

test('generateRepo uses the UTC date of the most recent git commit for lastUpdate', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, {
      'README.md': DEFAULT_README,
      'example-zy.json': rule(),
      'second-zy.json': rule({ id: 'second-zy', name: '第二源', api: 'https://second.example.com/api.php/provide/vod' }),
    });
    initGitRepo(dir);
    commitAll(dir, 'add rules', '2026-01-02T23:30:00-05:00'); // UTC 2026-01-03T04:30:00Z
    const first = generateRepo({ root: dir, date: '2026-01-01' });
    assert.equal(first.index.rules[0].lastUpdate, '2026-01-03');
    assert.equal(first.index.rules[1].lastUpdate, '2026-01-03');
    commitAll(dir, 'generated', '2026-02-10T12:00:00Z');

    // touching a single rule in a later commit updates only that rule's date
    writeJson(dir, 'second-zy.json', rule({ id: 'second-zy', name: '第二源', api: 'https://second.example.com/api.php/provide/vod', version: 2 }));
    commitAll(dir, 'bump second rule', '2026-03-04T00:00:01+08:00'); // UTC 2026-03-03T16:00:01Z -> 2026-03-03
    const second = generateRepo({ root: dir, date: '2026-01-01' });
    assert.deepEqual(second.index.rules.map((entry) => [entry.id, entry.lastUpdate]), [
      ['example-zy', '2026-01-03'],
      ['second-zy', '2026-03-03'],
    ]);
  } finally {
    removeDir(dir);
  }
});

test('generateRepo falls back deterministically for uncommitted new rule files', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  try {
    writeJson(dir, 'new-zy.json', rule({ id: 'new-zy', name: '新源', api: 'https://new.example.com/api.php/provide/vod' }));

    const first = generateRepo({ root: dir, date: '2026-03-04' });
    assert.equal(first.index.rules.find((entry) => entry.id === 'new-zy').lastUpdate, '2026-03-04');
    assert.equal(first.index.rules.find((entry) => entry.id === 'example-zy').lastUpdate, '2026-01-02');
    const again = generateRepo({ root: dir, date: '2026-03-04' });
    assert.deepEqual(again.changed, { index: false, readme: false });
    assert.equal(again.indexText, first.indexText);

    // default fallback is the deterministic 1970-01-01
    const defaulted = generateRepo({ root: dir, date: undefined, env: {} });
    assert.equal(defaulted.index.rules.find((entry) => entry.id === 'new-zy').lastUpdate, FALLBACK_LAST_UPDATE);

    // SOURCE_DATE is honoured when --date is absent
    const fromEnv = generateRepo({ root: dir, env: { SOURCE_DATE: '2026-05-06' } });
    assert.equal(fromEnv.index.rules.find((entry) => entry.id === 'new-zy').lastUpdate, '2026-05-06');

    // SOURCE_DATE_EPOCH is honoured as a last resort
    const fromEpoch = generateRepo({ root: dir, env: { SOURCE_DATE_EPOCH: '1770000000' } });
    assert.equal(fromEpoch.index.rules.find((entry) => entry.id === 'new-zy').lastUpdate, new Date(1770000000 * 1000).toISOString().slice(0, 10));
  } finally {
    removeDir(dir);
  }
});

test('generateRepo includes deprecated tombstones in index.json and appends the deprecated README table', () => {
  const { dir, result } = makeGeneratedRepo({
    rules: { 'example-zy': rule() },
    deprecated: {
      'old-zy': tombstone({ reason: '源站失效' }),
      'older-zy': tombstone({ id: 'older-zy', name: '更旧源', api: 'https://older.example.com/api.php/provide/vod', deprecatedAt: '2026-01-01' }),
    },
  });
  try {
    assert.deepEqual(result.index.rules.map((entry) => entry.id), ['example-zy']);
    assert.deepEqual(result.index.deprecated, [
      { id: 'old-zy', name: '旧源', since: '2026-01-02', reason: '源站失效' },
      { id: 'older-zy', name: '更旧源', since: '2026-01-01' },
    ]);
    assert.deepEqual(Object.keys(result.index.deprecated[1]), ['id', 'name', 'since']);

    const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    assert.ok(readme.includes('### 已下架规则'));
    assert.ok(readme.includes('| [`old-zy`](./deprecated/old-zy.json) | 旧源 | 2026-01-02 | 源站失效 |'));
    assert.ok(readme.includes('| [`older-zy`](./deprecated/older-zy.json) | 更旧源 | 2026-01-01 | — |'));
    // tombstone fields never leak into index rules or README rules table rows
    assert.equal(result.rulesSection.includes('| [`old-zy`](./old-zy.json)'), false);

    const again = generateRepo({ root: dir, date: FIXTURE_FALLBACK_DATE });
    assert.deepEqual(again.changed, { index: false, readme: false });
  } finally {
    removeDir(dir);
  }
});

test('generate works without git (fallback dates) and is idempotent', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, { 'README.md': DEFAULT_README, 'example-zy.json': rule() });
    const first = generateRepo({ root: dir, date: '2020-02-02' });
    assert.equal(first.index.rules[0].lastUpdate, '2020-02-02');
    assert.deepEqual(first.changed, { index: true, readme: true });
    const second = generateRepo({ root: dir, date: '2020-02-02' });
    assert.deepEqual(second.changed, { index: false, readme: false });
    assert.equal(second.indexText, first.indexText);
  } finally {
    removeDir(dir);
  }
});

test('generateRepo refuses invalid rule files and conflicting root/deprecated ids, without writing anything', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, {
      'README.md': DEFAULT_README,
      'bad-zy.json': { ...rule({ id: 'bad-zy' }), detail: 'not allowed' },
    });
    const readmeBefore = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    assert.throws(() => generateRepo({ root: dir, date: '2026-01-01' }), /unknown field "detail"/);
    assert.equal(fs.existsSync(path.join(dir, 'index.json')), false);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), readmeBefore);
  } finally {
    removeDir(dir);
  }

  const conflictDir = makeTempDir();
  try {
    writeFiles(conflictDir, {
      'README.md': DEFAULT_README,
      'dup-zy.json': rule({ id: 'dup-zy' }),
      'deprecated/dup-zy.json': tombstone({ id: 'dup-zy' }),
    });
    assert.throws(() => generateRepo({ root: conflictDir, date: '2026-01-01' }), /must not share an id/);
    assert.equal(fs.existsSync(path.join(conflictDir, 'index.json')), false);
  } finally {
    removeDir(conflictDir);
  }
});

test('generateRepo throws when the README generated region markers are missing', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, { 'README.md': '# TakanashiRules\n\n没有生成区。\n', 'example-zy.json': rule() });
    assert.throws(() => generateRepo({ root: dir, date: '2026-01-01' }), /RULES:START/);
    assert.equal(fs.existsSync(path.join(dir, 'index.json')), false);
  } finally {
    removeDir(dir);
  }
});

test('CLI: node scripts/generate.mjs writes deterministic output and is a no-op on the second run', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, { 'README.md': DEFAULT_README, 'example-zy.json': rule() });
    const first = spawnSync(process.execPath, [GENERATE_SCRIPT, '--root', dir, '--date', '2020-02-02'], { encoding: 'utf8' });
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /Generated index\.json \(1 rule\(s\), 0 deprecated\); updated index\.json, README\.md\./);

    const indexText = fs.readFileSync(path.join(dir, 'index.json'), 'utf8');
    const readmeText = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    const second = spawnSync(process.execPath, [GENERATE_SCRIPT, '--root', dir, '--date', '2020-02-02'], { encoding: 'utf8' });
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /no changes/);
    assert.equal(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'), indexText);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), readmeText);

    const help = spawnSync(process.execPath, [GENERATE_SCRIPT, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node scripts\/generate\.mjs/);
  } finally {
    removeDir(dir);
  }
});
