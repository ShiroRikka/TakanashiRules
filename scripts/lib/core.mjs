/**
 * TakanashiRules core: pure rule / tombstone validators plus deterministic
 * builders for `index.json` and the generated README table region.
 *
 * Design constraints:
 * - Zero external dependencies, no network access.
 * - Validation never rewrites contributor input; it only accepts or rejects.
 * - Generation is a pure function of the rule files, tombstones and the
 *   supplied `lastUpdate` dates.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SCHEMA_VERSION = 1;
export const README_START_MARKER = '<!-- RULES:START -->';
export const README_END_MARKER = '<!-- RULES:END -->';
/** Deterministic fallback used for rule files that have no git history yet. */
export const FALLBACK_LAST_UPDATE = '1970-01-01';

export const RULE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const RULE_ID_MAX_LENGTH = 40;
export const RULE_NAME_MAX_CODE_POINTS = 30;
export const AUTHOR_MAX_CODE_POINTS = 40;
export const TOMBSTONE_REASON_MAX_CODE_POINTS = 80;

export const RULE_FIELDS = Object.freeze(['id', 'name', 'api', 'version', 'author']);
export const TOMBSTONE_FIELDS = Object.freeze(['id', 'name', 'api', 'version', 'deprecatedAt', 'reason']);

/** Root-level JSON files that belong to the tooling rather than to the rule set. */
export const IGNORED_ROOT_JSON = Object.freeze(['index.json', 'package.json', 'package-lock.json']);

const CONTROL_CHARACTER = /\p{Cc}/u;
const EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const CONSECUTIVE_WHITESPACE = /\s{2,}/u;
const EDGE_HYPHEN_OR_MIDDOT = /^[-·]|[-·]$/u;
const URL_WHITESPACE_OR_CONTROL = /[\s\p{Cc}]/u;
const UTC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function codePointLength(value) {
  return Array.from(value).length;
}

export function normalizeEol(text) {
  return String(text).replace(/\r\n?/g, '\n');
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function isValidUtcDate(value) {
  if (typeof value !== 'string' || !UTC_DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Convert an ISO-8601 timestamp (e.g. `git log --format=%cI`) to a UTC `YYYY-MM-DD` date. */
export function utcDateFromIso(iso) {
  if (typeof iso !== 'string' || iso.trim() === '') return null;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Resolve the fallback date used for rule files that are not committed yet.
 * Precedence: explicit `--date`, SOURCE_DATE (YYYY-MM-DD), SOURCE_DATE_EPOCH
 * (seconds since epoch, UTC), then FALLBACK_LAST_UPDATE (1970-01-01).
 */
export function resolveFallbackDate({ date, env = {} } = {}) {
  if (date !== undefined && date !== null && date !== '') {
    if (!isValidUtcDate(date)) throw new Error(`invalid fallback date "${date}" (expected UTC YYYY-MM-DD)`);
    return date;
  }
  const sourceDate = env.SOURCE_DATE;
  if (sourceDate !== undefined && sourceDate !== '') {
    if (!isValidUtcDate(sourceDate)) throw new Error(`invalid SOURCE_DATE "${sourceDate}" (expected UTC YYYY-MM-DD)`);
    return sourceDate;
  }
  const epoch = env.SOURCE_DATE_EPOCH;
  if (epoch !== undefined && epoch !== '') {
    if (!/^\d+$/.test(epoch)) throw new Error(`invalid SOURCE_DATE_EPOCH "${epoch}" (expected integer seconds)`);
    const time = Number(epoch) * 1000;
    if (!Number.isFinite(time)) throw new Error(`invalid SOURCE_DATE_EPOCH "${epoch}"`);
    const parsed = new Date(time);
    if (Number.isNaN(parsed.getTime())) throw new Error(`invalid SOURCE_DATE_EPOCH "${epoch}"`);
    return parsed.toISOString().slice(0, 10);
  }
  return FALLBACK_LAST_UPDATE;
}

export function isMainModule(metaUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const entryUrl = pathToFileURL(fs.realpathSync(entry)).href;
    if (process.platform === 'win32') return metaUrl.toLowerCase() === entryUrl.toLowerCase();
    return metaUrl === entryUrl;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// File listing
// ---------------------------------------------------------------------------

export function isRuleFileName(name) {
  return name.endsWith('.json') && !IGNORED_ROOT_JSON.includes(name);
}

/** Sorted list of root-level rule file names (`<id>.json`). */
export function listRootRuleFiles(root) {
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isRuleFileName(entry.name))
    .map((entry) => entry.name)
    .sort(compareCodeUnits);
}

/** Sorted list of tombstone file names (`<id>.json`) inside `deprecated/`. */
export function listDeprecatedRuleFiles(root) {
  const dir = path.join(root, 'deprecated');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name)
    .sort(compareCodeUnits);
}

function compareCodeUnits(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Field validators (each returns a list of human-readable error messages)
// ---------------------------------------------------------------------------

export function validateRuleId(id) {
  if (typeof id !== 'string') return ['"id" must be a string'];
  const errors = [];
  if (!RULE_ID_PATTERN.test(id)) errors.push('"id" must match ^[a-z0-9][a-z0-9-]*$ (lowercase letters, digits and hyphens; must start with a letter or digit)');
  if (id.length > RULE_ID_MAX_LENGTH) errors.push(`"id" must be at most ${RULE_ID_MAX_LENGTH} characters`);
  return errors;
}

export function validateRuleName(name) {
  if (typeof name !== 'string') return ['"name" must be a string'];
  const errors = [];
  const length = codePointLength(name);
  if (length < 1 || length > RULE_NAME_MAX_CODE_POINTS) {
    errors.push(`"name" must be 1..${RULE_NAME_MAX_CODE_POINTS} Unicode code points (got ${length})`);
  }
  if (CONTROL_CHARACTER.test(name)) errors.push('"name" must not contain control characters');
  if (EXTENDED_PICTOGRAPHIC.test(name)) errors.push('"name" must not contain emoji / pictographic characters');
  if (name !== name.trim()) errors.push('"name" must not have leading or trailing whitespace');
  if (CONSECUTIVE_WHITESPACE.test(name)) errors.push('"name" must not contain consecutive whitespace');
  if (EDGE_HYPHEN_OR_MIDDOT.test(name)) errors.push('"name" must not start or end with "-" or "·"');
  return errors;
}

export function validateRuleApi(api) {
  if (typeof api !== 'string') return ['"api" must be a string'];
  if (api.length === 0) return ['"api" must not be empty'];
  if (URL_WHITESPACE_OR_CONTROL.test(api)) return ['"api" must not contain whitespace or control characters'];
  const errors = [];
  if (!api.startsWith('http://') && !api.startsWith('https://')) {
    errors.push('"api" must start with lowercase "http://" or "https://"');
  }
  let url;
  try {
    url = new URL(api);
  } catch {
    errors.push('"api" must be a valid URL');
    return errors;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') errors.push('"api" must use the http or https scheme');
  if (url.hostname === '') errors.push('"api" must have a non-empty host');
  const authorityStart = api.indexOf('://');
  const authority = (authorityStart === -1 ? api : api.slice(authorityStart + 3)).split(/[/?#\\]/, 1)[0];
  if (authority.includes('@') || url.username !== '' || url.password !== '') {
    errors.push('"api" must not include userinfo ("user:pass@")');
  }
  return errors;
}

/** `version` is optional in rule files (defaults to 1) but must be an integer >= 1 when present. */
export function validateRuleVersion(version) {
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) {
    return ['"version" must be an integer >= 1'];
  }
  return [];
}

export function validateRuleAuthor(author) {
  if (typeof author !== 'string') return ['"author" must be a string'];
  const errors = [];
  const length = codePointLength(author);
  if (length < 1 || length > AUTHOR_MAX_CODE_POINTS) {
    errors.push(`"author" must be 1..${AUTHOR_MAX_CODE_POINTS} Unicode code points when present (got ${length})`);
  }
  if (CONTROL_CHARACTER.test(author)) errors.push('"author" must not contain control characters');
  if (author.trim().length === 0) errors.push('"author" must not be empty or whitespace-only; omit "author" instead');
  else if (author !== author.trim()) errors.push('"author" must not have leading or trailing whitespace');
  return errors;
}

export function validateTombstoneReason(reason) {
  if (typeof reason !== 'string') return ['"reason" must be a string when present'];
  const errors = [];
  const length = codePointLength(reason);
  if (length < 1 || length > TOMBSTONE_REASON_MAX_CODE_POINTS) {
    errors.push(`"reason" must be 1..${TOMBSTONE_REASON_MAX_CODE_POINTS} Unicode code points when present (got ${length})`);
  }
  if (CONTROL_CHARACTER.test(reason)) errors.push('"reason" must not contain control characters');
  if (reason.trim().length === 0) errors.push('"reason" must not be empty or whitespace-only; omit "reason" instead');
  else if (reason !== reason.trim()) errors.push('"reason" must not have leading or trailing whitespace');
  return errors;
}

export function validateDeprecatedAt(value) {
  if (!isValidUtcDate(value)) {
    return ['"deprecatedAt" must be a valid UTC date in YYYY-MM-DD format'];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Rule file: root `<id>.json` -> {id, name, api, version?, author?}
// ---------------------------------------------------------------------------

export function validateRuleObject(input, { fileName } = {}) {
  if (!isPlainObject(input)) {
    return { errors: ['rule file must contain a single JSON object (arrays, null and primitives are not allowed)'], value: null };
  }
  const errors = [];
  for (const key of Object.keys(input)) {
    if (!RULE_FIELDS.includes(key)) errors.push(`unknown field "${key}" (allowed fields: ${RULE_FIELDS.join(', ')})`);
  }
  for (const key of ['id', 'name', 'api']) {
    if (!hasOwn(input, key)) errors.push(`missing required field "${key}"`);
  }
  if (hasOwn(input, 'id')) errors.push(...validateRuleId(input.id));
  if (hasOwn(input, 'name')) errors.push(...validateRuleName(input.name));
  if (hasOwn(input, 'api')) errors.push(...validateRuleApi(input.api));
  if (hasOwn(input, 'version')) errors.push(...validateRuleVersion(input.version));
  if (hasOwn(input, 'author')) errors.push(...validateRuleAuthor(input.author));
  if (fileName !== undefined && typeof input.id === 'string' && fileName !== `${input.id}.json`) {
    errors.push(`file name "${fileName}" must be exactly "${input.id}.json" (file name must equal "<id>.json")`);
  }
  if (errors.length > 0) return { errors, value: null };
  const value = {
    id: input.id,
    name: input.name,
    api: input.api,
    version: hasOwn(input, 'version') ? input.version : 1,
  };
  if (hasOwn(input, 'author')) value.author = input.author;
  return { errors: [], value };
}

// ---------------------------------------------------------------------------
// Tombstone: deprecated/<id>.json -> {id, name, api, version, deprecatedAt, reason?}
// ---------------------------------------------------------------------------

export function validateDeprecatedObject(input, { fileName } = {}) {
  if (!isPlainObject(input)) {
    return { errors: ['deprecated rule file must contain a single JSON object (arrays, null and primitives are not allowed)'], value: null };
  }
  const errors = [];
  for (const key of Object.keys(input)) {
    if (!TOMBSTONE_FIELDS.includes(key)) errors.push(`unknown field "${key}" (allowed fields: ${TOMBSTONE_FIELDS.join(', ')})`);
  }
  for (const key of ['id', 'name', 'api', 'version', 'deprecatedAt']) {
    if (!hasOwn(input, key)) errors.push(`missing required field "${key}"`);
  }
  if (hasOwn(input, 'id')) errors.push(...validateRuleId(input.id));
  if (hasOwn(input, 'name')) errors.push(...validateRuleName(input.name));
  if (hasOwn(input, 'api')) errors.push(...validateRuleApi(input.api));
  if (hasOwn(input, 'version')) errors.push(...validateRuleVersion(input.version));
  if (hasOwn(input, 'deprecatedAt')) errors.push(...validateDeprecatedAt(input.deprecatedAt));
  if (hasOwn(input, 'reason')) errors.push(...validateTombstoneReason(input.reason));
  if (fileName !== undefined && typeof input.id === 'string' && fileName !== `${input.id}.json`) {
    errors.push(`file name "${fileName}" must be exactly "${input.id}.json" (file name must equal "<id>.json")`);
  }
  if (errors.length > 0) return { errors, value: null };
  const value = {
    id: input.id,
    name: input.name,
    api: input.api,
    version: input.version,
    deprecatedAt: input.deprecatedAt,
  };
  if (hasOwn(input, 'reason')) value.reason = input.reason;
  return { errors: [], value };
}

// ---------------------------------------------------------------------------
// API normalization (used only for cross-rule duplicate detection)
// ---------------------------------------------------------------------------

/**
 * Normalize an API URL for duplicate detection: lowercase scheme and host,
 * strip trailing "/" from the path, keep path and query intact.
 */
export function normalizeApiForDedupe(api) {
  const url = new URL(api);
  const pathname = url.pathname.replace(/\/+$/, '');
  return `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${pathname}${url.search}`;
}

/** Host portion of the API URL (includes a non-default port, e.g. `example.com:8443`). */
export function apiHost(api) {
  try {
    return new URL(api).host;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Repository reading
// ---------------------------------------------------------------------------

function readJsonFile(root, relPath, errors) {
  const text = fs.readFileSync(path.join(root, relPath), 'utf8');
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (error) {
    errors.push(`${relPath}: invalid JSON: ${error.message}`);
    return undefined;
  }
}

/**
 * Read every root rule file and deprecated tombstone, validating each file
 * on its own (parse, schema, filename == id). Returns validated values with
 * `file` (repo-relative path) and `raw` (parsed JSON) attached.
 */
export function collectRepositoryRules(root) {
  const errors = [];
  const rules = [];
  const deprecated = [];

  for (const file of listRootRuleFiles(root)) {
    const parsed = readJsonFile(root, file, errors);
    if (parsed === undefined) continue;
    const { errors: fieldErrors, value } = validateRuleObject(parsed, { fileName: file });
    if (fieldErrors.length > 0) {
      for (const message of fieldErrors) errors.push(`${file}: ${message}`);
      continue;
    }
    rules.push({ ...value, file, raw: parsed });
  }

  for (const file of listDeprecatedRuleFiles(root)) {
    const rel = `deprecated/${file}`;
    const parsed = readJsonFile(root, rel, errors);
    if (parsed === undefined) continue;
    const { errors: fieldErrors, value } = validateDeprecatedObject(parsed, { fileName: file });
    if (fieldErrors.length > 0) {
      for (const message of fieldErrors) errors.push(`${rel}: ${message}`);
      continue;
    }
    deprecated.push({ ...value, file: rel, raw: parsed });
  }

  return { errors, rules, deprecated };
}

// ---------------------------------------------------------------------------
// Deterministic generation
// ---------------------------------------------------------------------------

function compareIds(a, b) {
  return compareCodeUnits(a.id, b.id);
}

/**
 * Build the `index.json` document.
 *
 * @param {object} input
 * @param {Array<{id,name,api,version?,author?,lastUpdate:string}>} input.rules
 * @param {Array<{id,name,deprecatedAt,reason?}>} [input.deprecated]
 * @returns {{schemaVersion: number, rules: Array, deprecated: Array}}
 */
export function buildIndex({ rules, deprecated = [] }) {
  const indexRules = [...rules].sort(compareIds).map((rule) => {
    if (!isValidUtcDate(rule.lastUpdate)) {
      throw new TypeError(`rule "${rule.id}" is missing a valid UTC "lastUpdate" date (YYYY-MM-DD)`);
    }
    return {
      id: rule.id,
      name: rule.name,
      api: rule.api,
      version: rule.version ?? 1,
      author: rule.author ?? '',
      lastUpdate: rule.lastUpdate,
    };
  });
  const indexDeprecated = [...deprecated].sort(compareIds).map((item) => {
    const entry = {
      id: item.id,
      name: item.name,
      since: item.deprecatedAt,
    };
    if (typeof item.reason === 'string' && item.reason.trim() !== '') entry.reason = item.reason;
    return entry;
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    rules: indexRules,
    deprecated: indexDeprecated,
  };
}

/** Serialize JSON documents deterministically (2-space indent, LF, trailing newline). */
export function formatJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function escapeTableCell(text) {
  return String(text).replace(/\|/g, '\\|');
}

/**
 * Render the generated README region (without the HTML comment markers).
 * Rules table: 规则标识 (linked) | 名称 | 作者 | 版本 | 最近更新 | API 主机.
 * When tombstones exist, an extra 已下架规则 table is appended:
 * 规则标识 (linked) | 名称 | 下架日期 | 原因.
 */
export function renderRulesSection(index) {
  const rules = [...(index.rules ?? [])].sort(compareIds);
  const deprecated = [...(index.deprecated ?? [])].sort(compareIds);
  const lines = [
    '<!-- 本区域由 `scripts/generate.mjs` 自动生成，请勿手工修改。 -->',
    '',
    '| 规则标识 | 名称 | 作者 | 版本 | 最近更新 | API 主机 |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const rule of rules) {
    const author = rule.author ? rule.author : '—';
    lines.push(
      `| [\`${rule.id}\`](./${rule.id}.json) | ${escapeTableCell(rule.name)} | ${escapeTableCell(author)} | ${rule.version} | ${rule.lastUpdate} | ${escapeTableCell(apiHost(rule.api))} |`,
    );
  }
  if (deprecated.length > 0) {
    lines.push('', '### 已下架规则', '', '| 规则标识 | 名称 | 下架日期 | 原因 |', '| --- | --- | --- | --- |');
    for (const item of deprecated) {
      const reason = typeof item.reason === 'string' && item.reason.trim() !== '' ? item.reason : '—';
      lines.push(
        `| [\`${item.id}\`](./deprecated/${item.id}.json) | ${escapeTableCell(item.name)} | ${item.since} | ${escapeTableCell(reason)} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Locate the README generated region. Returns `{ok, start, end}` where `end` is the index of the END marker. */
export function locateReadmeSection(readme) {
  const text = normalizeEol(readme);
  const startCount = text.split(README_START_MARKER).length - 1;
  const endCount = text.split(README_END_MARKER).length - 1;
  if (startCount !== 1 || endCount !== 1) {
    return { ok: false, error: `README.md must contain exactly one "${README_START_MARKER}" marker and one "${README_END_MARKER}" marker` };
  }
  const start = text.indexOf(README_START_MARKER);
  const end = text.indexOf(README_END_MARKER);
  if (end < start) return { ok: false, error: `README.md markers ${README_START_MARKER} / ${README_END_MARKER} are out of order` };
  return { ok: true, start, end };
}

/** Replace everything between the README markers with `inner` (which must end with a newline). */
export function applyReadmeSection(readme, inner) {
  const text = normalizeEol(readme);
  const loc = locateReadmeSection(text);
  if (!loc.ok) throw new Error(loc.error);
  const before = text.slice(0, loc.start + README_START_MARKER.length);
  const after = text.slice(loc.end);
  return `${before}\n${inner}${after}`;
}

/** Return the current generated region content (inner text, without markers). */
export function extractReadmeSection(readme) {
  const text = normalizeEol(readme);
  const loc = locateReadmeSection(text);
  if (!loc.ok) throw new Error(loc.error);
  let inner = text.slice(loc.start + README_START_MARKER.length, loc.end);
  if (inner.startsWith('\n')) inner = inner.slice(1);
  return inner;
}
