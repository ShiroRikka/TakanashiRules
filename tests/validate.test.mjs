import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  normalizeApiForDedupe,
  validateDeprecatedObject,
  validateRepo,
  validateRuleObject,
} from '../scripts/validate.mjs';
import { generateRepo } from '../scripts/generate.mjs';
import {
  DEFAULT_README,
  FIXTURE_FALLBACK_DATE,
  REPO_ROOT,
  makeGeneratedRepo,
  makeTempDir,
  removeDir,
  rule,
  tombstone,
  writeFiles,
  writeJson,
} from './helpers.mjs';

const VALIDATE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'validate.mjs');

function messages(result) {
  return result.errors.join(' | ');
}

// ---------------------------------------------------------------------------
// Rule object (single file) validation
// ---------------------------------------------------------------------------

test('accepts a minimal valid rule and defaults version to 1', () => {
  const result = validateRuleObject(
    { id: 'example-zy', name: '示例资源', api: 'https://example.com/api.php/provide/vod' },
    { fileName: 'example-zy.json' },
  );
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.value, { id: 'example-zy', name: '示例资源', api: 'https://example.com/api.php/provide/vod', version: 1 });
  assert.equal('author' in result.value, false);
});

test('accepts optional version and author', () => {
  const result = validateRuleObject(
    { id: 'a1', name: 'A源·演示', api: 'http://caiji.example.com/api.php/provide/vod', version: 7, author: 'Alice' },
    { fileName: 'a1.json' },
  );
  assert.deepEqual(result.errors, []);
  assert.equal(result.value.version, 7);
  assert.equal(result.value.author, 'Alice');
});

test('rejects unknown fields, legacy {cache_time, api_site} configs, arrays and primitives', () => {
  const withExtra = validateRuleObject({ ...rule(), detail: 'x' }, { fileName: 'example-zy.json' });
  assert.match(messages(withExtra), /unknown field "detail"/);
  const withSeveral = validateRuleObject({ ...rule(), cache_time: 1, api_site: {}, tags: [] }, { fileName: 'example-zy.json' });
  assert.match(messages(withSeveral), /unknown field "cache_time"/);
  assert.match(messages(withSeveral), /unknown field "api_site"/);
  assert.match(messages(withSeveral), /unknown field "tags"/);

  const legacy = validateRuleObject(
    { cache_time: 3600, api_site: { a: { name: 'A', api: 'https://a.example.com/api' } } },
    { fileName: 'example-zy.json' },
  );
  assert.match(messages(legacy), /unknown field "cache_time"/);
  assert.match(messages(legacy), /missing required field "id"/);
  assert.match(messages(legacy), /missing required field "name"/);
  assert.match(messages(legacy), /missing required field "api"/);

  for (const bad of [[rule()], null, 'rule', 42, true]) {
    const result = validateRuleObject(bad, { fileName: 'example-zy.json' });
    assert.equal(result.value, null);
    assert.match(messages(result), /single JSON object/);
  }
});

test('rejects missing required fields', () => {
  const withoutId = validateRuleObject({ name: '示例资源', api: 'https://example.com/api' });
  assert.match(messages(withoutId), /missing required field "id"/);
  const withoutName = validateRuleObject({ id: 'example-zy', api: 'https://example.com/api' });
  assert.match(messages(withoutName), /missing required field "name"/);
  const withoutApi = validateRuleObject({ id: 'example-zy', name: '示例资源' });
  assert.match(messages(withoutApi), /missing required field "api"/);
});

test('id validation: pattern, 40-char limit and file name equality', () => {
  // trailing hyphen is allowed by the published pattern (^[a-z0-9][a-z0-9-]*$)
  assert.deepEqual(validateRuleObject(rule({ id: 'example-zy-' }), { fileName: 'example-zy-.json' }).errors, []);
  const invalidIds = ['Example-zy', 'example_zy', 'example.zy', '-example', 'example zy', '', 'a'.repeat(41), '规则'];
  for (const id of invalidIds) {
    const result = validateRuleObject(rule({ id }), { fileName: `${id}.json` });
    assert.ok(result.errors.some((error) => error.includes('"id"')), `expected id error for ${JSON.stringify(id)}: ${messages(result)}`);
  }
  for (const id of ['a', '0a', '360-ziyuan', 'a'.repeat(40)]) {
    const result = validateRuleObject(rule({ id }), { fileName: `${id}.json` });
    assert.deepEqual(result.errors, [], `${id}: ${messages(result)}`);
  }
  const mismatch = validateRuleObject(rule({ id: 'example-zy' }), { fileName: 'other-zy.json' });
  assert.match(messages(mismatch), /file name "other-zy\.json" must be exactly "example-zy\.json"/);
  // case-sensitive file name comparison
  const caseMismatch = validateRuleObject(rule({ id: 'example-zy' }), { fileName: 'Example-zy.json' });
  assert.match(messages(caseMismatch), /file name/);
});

test('name validation: code points, whitespace, control chars, emoji and edge punctuation', () => {
  const validNames = ['爱奇艺', '360 资源', 'iKun资源', 'U酷影视', '百度云zy', '电影·天堂', 'A B', '内部·分隔', 'a'.repeat(30), '源'.repeat(30)];
  for (const name of validNames) {
    const { errors } = validateRuleObject(rule({ name }), { fileName: 'example-zy.json' });
    assert.deepEqual(errors, [], `expected ${JSON.stringify(name)} to be valid: ${errors.join('; ')}`);
  }
  const invalidNames = [
    ['', /1\.\.30/],
    ['源'.repeat(31), /1\.\.30/],
    ['🎬 爱奇艺', /emoji/],
    ['爱奇艺🎬', /emoji/],
    ['🎬-爱奇艺-', /emoji/],
    [' 爱奇艺', /leading or trailing whitespace/],
    ['爱奇艺 ', /leading or trailing whitespace/],
    ['\u3000爱奇艺', /leading or trailing whitespace/],
    ['爱奇艺  资源', /consecutive whitespace/],
    ['-爱奇艺', /start or end with/],
    ['爱奇艺-', /start or end with/],
    ['·爱奇艺', /start or end with/],
    ['爱奇艺·', /start or end with/],
    ['爱奇\u0007艺', /control characters/],
    ['爱奇\n艺', /control characters/],
  ];
  for (const [name, pattern] of invalidNames) {
    const { errors } = validateRuleObject(rule({ name }), { fileName: 'example-zy.json' });
    assert.ok(errors.some((error) => pattern.test(error)), `expected ${JSON.stringify(name)} to fail ${pattern}: ${errors.join('; ')}`);
  }
});

test('api validation: scheme, host, userinfo and free-form path/query', () => {
  const validApis = [
    'https://example.com/api.php/provide/vod',
    'http://caiji.dyttzyapi.com/api.php/provide/vod',
    'https://jyzyapi.com/provide/vod/from/jinyingyun/at/json',
    'https://pz.v88.qzz.io/?url=https://lovedan.net/api.php/provide/vod',
    'https://example.com:8443/custom/path?x=1&y=2#frag',
  ];
  for (const api of validApis) {
    assert.deepEqual(validateRuleObject(rule({ api }), { fileName: 'example-zy.json' }).errors, [], api);
  }
  const invalidApis = [
    ['', /empty/],
    ['ftp://example.com/api', /http:\/\/.*https:\/\//],
    ['example.com/api', /http:\/\/.*https:\/\//],
    ['//example.com/api', /http:\/\/.*https:\/\//],
    ['HTTPS://example.com/api', /http:\/\/.*https:\/\//],
    ['https://', /valid URL/],
    ['http://:8080/path', /valid URL/],
    ['https://user:pass@example.com/api.php/provide/vod', /userinfo/],
    ['http://user@example.com/api', /userinfo/],
    ['http://@example.com/api', /userinfo/],
    ['https://example.com/api path', /whitespace/],
    [' https://example.com/api', /whitespace/],
    ['https://example.com/api\n', /whitespace/],
    ['not a url', /whitespace/],
  ];
  for (const [api, pattern] of invalidApis) {
    const { errors } = validateRuleObject(rule({ api }), { fileName: 'example-zy.json' });
    assert.ok(errors.some((error) => pattern.test(error)), `expected ${JSON.stringify(api)} to fail ${pattern}: ${errors.join('; ')}`);
  }
});

test('version validation', () => {
  const invalidVersions = [0, -1, 1.5, '1', true, null, [], {}, Number.MAX_SAFE_INTEGER + 1];
  for (const version of invalidVersions) {
    const { errors } = validateRuleObject({ ...rule(), version }, { fileName: 'example-zy.json' });
    assert.ok(errors.some((error) => error.includes('"version"')), JSON.stringify(version));
  }
  for (const version of [1, 2, 999999]) {
    assert.deepEqual(validateRuleObject({ ...rule(), version }, { fileName: 'example-zy.json' }).errors, [], String(version));
  }
});

test('author validation', () => {
  const invalidAuthors = ['', '   ', 'a'.repeat(41), '爱'.repeat(41), 'Ali\tce', ' Alice', 'Alice ', 'Ali\nce', 42];
  for (const author of invalidAuthors) {
    const { errors } = validateRuleObject({ ...rule(), author }, { fileName: 'example-zy.json' });
    assert.ok(errors.some((error) => error.includes('"author"')), JSON.stringify(author));
  }
  assert.match(messages(validateRuleObject({ ...rule(), author: '' }, { fileName: 'example-zy.json' })), /empty or whitespace-only/);
  const validAuthors = ['Alice', '张三', 'a'.repeat(40), '爱'.repeat(40), 'Some Nickname'];
  for (const author of validAuthors) {
    assert.deepEqual(validateRuleObject({ ...rule(), author }, { fileName: 'example-zy.json' }).errors, [], author);
  }
});

// ---------------------------------------------------------------------------
// Tombstone validation
// ---------------------------------------------------------------------------

test('tombstone validation: accepted shapes', () => {
  const withReason = tombstone({ reason: '源站失效' });
  const valid = validateDeprecatedObject(withReason, { fileName: 'old-zy.json' });
  assert.deepEqual(valid.errors, []);
  assert.deepEqual(valid.value, withReason);

  const minimal = validateDeprecatedObject(tombstone(), { fileName: 'old-zy.json' });
  assert.deepEqual(minimal.errors, []);
  assert.deepEqual(minimal.value, tombstone());
  assert.equal('reason' in minimal.value, false);

  assert.deepEqual(validateDeprecatedObject(tombstone({ reason: '理'.repeat(80) }), { fileName: 'old-zy.json' }).errors, []);
});

test('tombstone validation: rejected shapes', () => {
  const missingDeprecatedAt = tombstone();
  delete missingDeprecatedAt.deprecatedAt;
  const missingVersion = { id: 'old-zy', name: '旧源', api: 'https://old.example.com/api.php/provide/vod', deprecatedAt: '2026-01-02' };

  const cases = [
    [{ ...tombstone(), extra: 1 }, /unknown field "extra"/],
    [{ ...tombstone(), cache_time: 1 }, /unknown field "cache_time"/],
    [tombstone({ deprecatedAt: '2026-02-30' }), /deprecatedAt/],
    [tombstone({ deprecatedAt: '2026-2-3' }), /deprecatedAt/],
    [tombstone({ deprecatedAt: '2026-01-02T00:00:00Z' }), /deprecatedAt/],
    [missingDeprecatedAt, /missing required field "deprecatedAt"/],
    [missingVersion, /missing required field "version"/],
    [tombstone({ reason: '理'.repeat(81) }), /reason/],
    [tombstone({ reason: '' }), /reason/],
    [tombstone({ reason: '   ' }), /reason/],
    [tombstone({ reason: 'a\tb' }), /reason/],
    [tombstone({ reason: 123 }), /reason/],
    [tombstone({ reason: ' 原因 ' }), /reason/],
    [tombstone({ version: 0 }), /"version"/],
    [tombstone({ name: '🎬旧源' }), /emoji/],
    [tombstone({ api: 'https://user:pass@old.example.com/api' }), /userinfo/],
    [tombstone({ id: 'Old-ZY' }), /"id"/],
  ];
  for (const [value, pattern] of cases) {
    const { errors, value: normalized } = validateDeprecatedObject(value, { fileName: 'old-zy.json' });
    assert.equal(normalized, null);
    assert.ok(errors.some((error) => pattern.test(error)), `expected ${pattern}: ${errors.join('; ')}`);
  }
  assert.match(messages(validateDeprecatedObject(tombstone(), { fileName: 'other.json' })), /file name "other\.json" must be exactly "old-zy\.json"/);
});

// ---------------------------------------------------------------------------
// API normalization
// ---------------------------------------------------------------------------

test('normalizeApiForDedupe lowercases scheme/host, strips trailing slashes and keeps path/query', () => {
  assert.equal(normalizeApiForDedupe('HTTPS://Example.COM/Api/?url=X'), normalizeApiForDedupe('https://example.com/Api?url=X'));
  assert.equal(normalizeApiForDedupe('https://example.com/'), normalizeApiForDedupe('https://example.com'));
  assert.equal(normalizeApiForDedupe('https://example.com/api///'), 'https://example.com/api');
  assert.equal(normalizeApiForDedupe('https://example.com:443/api/'), 'https://example.com/api');
  assert.equal(normalizeApiForDedupe('https://example.com/api/#frag'), 'https://example.com/api');
  assert.notEqual(normalizeApiForDedupe('https://example.com/Api'), normalizeApiForDedupe('https://example.com/api'));
  assert.notEqual(normalizeApiForDedupe('https://example.com/api?url=A'), normalizeApiForDedupe('https://example.com/api?url=a'));
  assert.notEqual(
    normalizeApiForDedupe('https://pz.v88.qzz.io/?url=https://lovedan.net/api.php/provide/vod'),
    normalizeApiForDedupe('https://pz.v88.qzz.io/?url=https://api.apibdzy.com/api.php/provide/vod'),
  );
});

// ---------------------------------------------------------------------------
// Repository-level validation (validateRepo)
// ---------------------------------------------------------------------------

test('validateRepo accepts a fully generated repository', () => {
  const { dir } = makeGeneratedRepo({
    rules: {
      'example-zy': rule(),
      'zeta-zy': rule({ id: 'zeta-zy', name: 'Z源', api: 'https://z.example.com/api.php/provide/vod', author: 'Alice' }),
    },
  });
  try {
    const result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.deepEqual(result.errors, []);
    assert.equal(result.ok, true);
    assert.equal(result.counts.rules, 2);
    assert.equal(result.counts.deprecated, 0);
    assert.deepEqual(result.index.rules.map((entry) => entry.id), ['example-zy', 'zeta-zy']);
    // auto base detection falls back to HEAD^ (identical rule files) and also passes
    const automatic = validateRepo({ root: dir });
    assert.equal(automatic.ok, true, automatic.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo rejects file name / id mismatches, malformed JSON, legacy shapes and stray root JSON', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  try {
    // renamed file without updating id
    fs.renameSync(path.join(dir, 'example-zy.json'), path.join(dir, 'renamed-zy.json'));
    let result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => error.startsWith('renamed-zy.json:') && /file name "renamed-zy\.json" must be exactly "example-zy\.json"/.test(error)),
      result.errors.join('\n'),
    );
    fs.renameSync(path.join(dir, 'renamed-zy.json'), path.join(dir, 'example-zy.json'));

    // malformed JSON
    fs.writeFileSync(path.join(dir, 'broken-zy.json'), '{ "id": "broken-zy", ', 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('broken-zy.json: invalid JSON')), result.errors.join('\n'));

    // legacy {cache_time, api_site} object at the repository root
    fs.writeFileSync(path.join(dir, 'broken-zy.json'), JSON.stringify({ cache_time: 3600, api_site: {} }), 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('broken-zy.json:') && /unknown field "cache_time"/.test(error)), result.errors.join('\n'));
    assert.ok(result.errors.some((error) => error.startsWith('broken-zy.json:') && /missing required field "id"/.test(error)), result.errors.join('\n'));

    // an array in a root JSON file
    fs.writeFileSync(path.join(dir, 'broken-zy.json'), JSON.stringify([rule()]), 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('broken-zy.json:') && /single JSON object/.test(error)), result.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo rejects duplicate APIs after normalization (case of host, trailing slash)', () => {
  const { dir } = makeGeneratedRepo({
    rules: {
      'alpha-zy': rule({ id: 'alpha-zy', name: 'A源', api: 'https://api.example.com/api.php/provide/vod/' }),
      'beta-zy': rule({ id: 'beta-zy', name: 'B源', api: 'https://API.Example.COM/api.php/provide/vod' }),
    },
  });
  try {
    const result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => error.startsWith('beta-zy.json:') && /duplicates alpha-zy\.json/.test(error)),
      result.errors.join('\n'),
    );
    assert.equal(result.counts.rules, 2);
  } finally {
    removeDir(dir);
  }
});

test('validateRepo keeps distinct paths / queries distinct (proxy wrappers and non-standard paths coexist)', () => {
  const { dir } = makeGeneratedRepo({
    rules: {
      'aidan-yingshi': rule({ id: 'aidan-yingshi', name: '艾旦影视', api: 'https://pz.v88.qzz.io/?url=https://lovedan.net/api.php/provide/vod' }),
      'baiduyun-zy': rule({ id: 'baiduyun-zy', name: '百度云zy', api: 'https://pz.v88.qzz.io/?url=https://api.apibdzy.com/api.php/provide/vod' }),
      'jinying-dianbo': rule({ id: 'jinying-dianbo', name: '金鹰点播', api: 'https://jyzyapi.com/provide/vod/from/jinyingyun/at/json' }),
      'dianying-tiantang': rule({ id: 'dianying-tiantang', name: '电影天堂', api: 'http://caiji.dyttzyapi.com/api.php/provide/vod' }),
    },
  });
  try {
    const result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.deepEqual(result.errors, []);
  } finally {
    removeDir(dir);
  }
});

test('content changes require a strictly greater version; version may not decrease', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule({ version: 2 }) } });
  try {
    // unchanged content, version lowered -> fail
    writeJson(dir, 'example-zy.json', rule({ version: 1 }));
    let result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /"version" must not decrease \(base version 2, new version 1\)/.test(error)), result.errors.join('\n'));

    // content changed, version not increased -> fail
    writeJson(dir, 'example-zy.json', rule({ name: '示例资源二', version: 2 }));
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /content changed without increasing "version" \(base version 2, new version 2\)/.test(error)),
      result.errors.join('\n'),
    );

    // content changed + version bumped + generated files refreshed -> pass
    writeJson(dir, 'example-zy.json', rule({ name: '示例资源二', version: 3 }));
    generateRepo({ root: dir, date: FIXTURE_FALLBACK_DATE });
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.deepEqual(result.errors, []);

    // api-only changes also count as content changes (compared to base version 2)
    writeJson(dir, 'example-zy.json', rule({ name: '示例资源二', api: 'https://example.org/api.php/provide/vod', version: 2 }));
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => /content changed without increasing "version" \(base version 2, new version 2\)/.test(error)),
      result.errors.join('\n'),
    );
  } finally {
    removeDir(dir);
  }
});

test('new rule files may start at version 1 and uncommitted files use the fallback date', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  try {
    writeJson(dir, 'new-zy.json', rule({ id: 'new-zy', name: '新源', api: 'https://new.example.com/api.php/provide/vod' }));
    generateRepo({ root: dir, date: FIXTURE_FALLBACK_DATE });
    const result = validateRepo({ root: dir, baseRef: 'HEAD', date: FIXTURE_FALLBACK_DATE });
    assert.deepEqual(result.errors, []);
    assert.equal(result.counts.rules, 2);
    assert.equal(result.index.rules.find((entry) => entry.id === 'new-zy').lastUpdate, FIXTURE_FALLBACK_DATE);
    // without the same fallback date the committed generated files are considered stale
    const stale = validateRepo({ root: dir, baseRef: 'HEAD', date: '2026-01-09' });
    assert.equal(stale.ok, false);
    assert.ok(stale.errors.some((error) => error.startsWith('index.json:')));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo honours GITHUB_BASE_SHA and fails loudly when the base is missing', () => {
  const { dir, rulesSha } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  try {
    // PR-style: base = the commit that introduced the rules; generated commit is on top with identical rules
    let result = validateRepo({ root: dir, env: { GITHUB_BASE_SHA: rulesSha } });
    assert.deepEqual(result.errors, []);

    // content changed relative to base without bumping version
    writeJson(dir, 'example-zy.json', rule({ name: '示例资源二' }));
    result = validateRepo({ root: dir, env: { GITHUB_BASE_SHA: rulesSha } });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /content changed without increasing "version"/.test(error)), result.errors.join('\n'));

    // unknown base SHA is an error, never a silent skip
    const unknown = 'deadbeef'.repeat(5);
    result = validateRepo({ root: dir, env: { GITHUB_BASE_SHA: unknown } });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes(`GITHUB_BASE_SHA="${unknown}" is not a commit`)), result.errors.join('\n'));

    // explicit --base style bad ref is an error too
    result = validateRepo({ root: dir, baseRef: 'no-such-ref' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /base ref "no-such-ref" is not a commit/.test(error)), result.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo enforces root/deprecated id separation and that deprecated ids are never reused', () => {
  const { dir } = makeGeneratedRepo({
    rules: { 'example-zy': rule() },
    deprecated: { 'old-zy': tombstone({ reason: '源站失效' }) },
  });
  try {
    let result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.deepEqual(result.errors, []);
    assert.equal(result.counts.deprecated, 1);

    // reusing a deprecated id while the tombstone still exists
    writeJson(dir, 'old-zy.json', rule({ id: 'old-zy', name: '旧源新用', api: 'https://new-old.example.com/api.php/provide/vod' }));
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => error.startsWith('old-zy.json:') && /collides with deprecated\/old-zy\.json/.test(error)),
      result.errors.join('\n'),
    );

    // deleting the tombstone in the same change does not make the id reusable
    fs.rmSync(path.join(dir, 'deprecated', 'old-zy.json'));
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((error) => error.startsWith('old-zy.json:') && /reuses an id that is deprecated in the base commit/.test(error)),
      result.errors.join('\n'),
    );
  } finally {
    removeDir(dir);
  }
});

test('validateRepo rejects invalid tombstones', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() }, deprecated: { 'old-zy': tombstone() } });
  try {
    writeJson(dir, 'deprecated/old-zy.json', { ...tombstone(), deprecatedAt: '2026-02-30', extra: true });
    const result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('deprecated/old-zy.json:') && /unknown field "extra"/.test(error)), result.errors.join('\n'));
    assert.ok(result.errors.some((error) => error.startsWith('deprecated/old-zy.json:') && /deprecatedAt/.test(error)), result.errors.join('\n'));

    // tombstone file name must match its id
    fs.renameSync(path.join(dir, 'deprecated', 'old-zy.json'), path.join(dir, 'deprecated', 'other-zy.json'));
    const renamed = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(renamed.ok, false);
    assert.ok(renamed.errors.some((error) => error.startsWith('deprecated/other-zy.json:') && /file name/.test(error)), renamed.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo rejects hand-edited index.json, hand-edited README generated region and missing markers', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  const indexPath = path.join(dir, 'index.json');
  const readmePath = path.join(dir, 'README.md');
  try {
    const indexText = fs.readFileSync(indexPath, 'utf8');
    const readmeText = fs.readFileSync(readmePath, 'utf8');

    // semantic hand edit of index.json
    fs.writeFileSync(indexPath, indexText.replace('"version": 1', '"version": 2'), 'utf8');
    let result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('index.json:') && /out of date or hand-edited/.test(error)), result.errors.join('\n'));

    // cosmetic edit (extra newline) is rejected as well: index.json is generated output
    fs.writeFileSync(indexPath, `${indexText}\n`, 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('index.json:') && /out of date or hand-edited/.test(error)), result.errors.join('\n'));
    fs.writeFileSync(indexPath, indexText, 'utf8');

    // hand edit inside the README generated region
    fs.writeFileSync(readmePath, readmeText.replace('| 示例资源 |', '| 手改名称 |'), 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('README.md:') && /generated region/.test(error)), result.errors.join('\n'));

    // hand-written text outside the markers may change freely
    fs.writeFileSync(readmePath, readmeText.replace('尾部手写说明。', '尾部手写说明（已更新）。'), 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.deepEqual(result.errors, []);

    // removing the generated region markers fails
    fs.writeFileSync(readmePath, '# TakanashiRules\n\n没有标记。\n', 'utf8');
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('README.md:') && /RULES:START/.test(error)), result.errors.join('\n'));

    // missing index.json fails
    fs.writeFileSync(readmePath, readmeText, 'utf8');
    fs.rmSync(indexPath);
    result = validateRepo({ root: dir, baseRef: 'HEAD' });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.startsWith('index.json:') && /missing/.test(error)), result.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('validateRepo works in a plain directory without git using fallback dates', () => {
  const dir = makeTempDir();
  try {
    writeFiles(dir, { 'README.md': DEFAULT_README, 'example-zy.json': rule() });
    const generated = generateRepo({ root: dir, date: '2020-02-02' });
    assert.equal(generated.index.rules[0].lastUpdate, '2020-02-02');
    assert.deepEqual(validateRepo({ root: dir, date: '2020-02-02' }).errors, []);
    // a different fallback date no longer matches the committed generated files -> stale
    const stale = validateRepo({ root: dir, date: '2020-02-03' });
    assert.equal(stale.ok, false);
    assert.ok(stale.errors.some((error) => error.startsWith('index.json:')), stale.errors.join('\n'));
  } finally {
    removeDir(dir);
  }
});

test('CLI: node scripts/validate.mjs exits 0 on a valid repo and 1 with messages on failure', () => {
  const { dir } = makeGeneratedRepo({ rules: { 'example-zy': rule() } });
  try {
    let run = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--root', dir, '--base', 'HEAD'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^OK: 1 rule\(s\), 0 deprecated tombstone\(s\)/);

    writeJson(dir, 'example-zy.json', rule({ name: '示例资源二' }));
    run = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--root', dir, '--base', 'HEAD'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Validation failed with 1 error\(s\)/);
    assert.match(run.stderr, /content changed without increasing "version"/);

    fs.writeFileSync(path.join(dir, 'index.json'), '{}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'example-zy.json'), JSON.stringify(rule()), 'utf8');
    run = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--root', dir, '--base', 'HEAD'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /index\.json: out of date or hand-edited/);

    const help = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--help'], { encoding: 'utf8' });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /Usage: node scripts\/validate\.mjs/);
  } finally {
    removeDir(dir);
  }
});
