#!/usr/bin/env node
/**
 * Offline validator for TakanashiRules. Never touches the network.
 *
 * Usage:
 *   node scripts/validate.mjs [--base <commit>] [--root <dir>] [--date YYYY-MM-DD]
 *
 * Checks:
 *  1. Every root `<id>.json` is one JSON object with only
 *     `id`, `name`, `api`, optional `version`, optional `author`; the file
 *     name equals `<id>.json`.
 *  2. Field rules for `id`, `name`, `api`, `version`, `author`.
 *  3. Every `deprecated/<id>.json` is a valid tombstone
 *     `{id, name, api, version, deprecatedAt, reason?}`.
 *  4. Root and `deprecated/` never share an id.
 *  5. No two root rules share a normalized `api` (scheme/host lowercased,
 *     trailing "/" stripped; path and query preserved).
 *  6. Compared to the base commit (GITHUB_BASE_SHA, `--base`, or `HEAD^`):
 *     a rule whose content changed must have a strictly greater `version`;
 *     `version` may never decrease; a root id must not reuse an id that is
 *     deprecated in the base commit.
 *  7. Committed `index.json` and the README region between
 *     `<!-- RULES:START -->` / `<!-- RULES:END -->` equal the generator output
 *     (hand edits fail CI).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyReadmeSection,
  buildIndex,
  collectRepositoryRules,
  formatJson,
  isMainModule,
  isPlainObject,
  listRootRuleFiles,
  locateReadmeSection,
  normalizeApiForDedupe,
  normalizeEol,
  renderRulesSection,
  resolveFallbackDate,
} from './lib/core.mjs';
import { getFileLastCommitDate, isGitWorkTree, listBaseDeprecatedIds, readBaseFile, resolveBaseCommit } from './lib/git.mjs';

export {
  applyReadmeSection,
  buildIndex,
  extractReadmeSection,
  formatJson,
  locateReadmeSection,
  normalizeApiForDedupe,
  renderRulesSection,
  validateDeprecatedAt,
  validateDeprecatedObject,
  validateRuleApi,
  validateRuleAuthor,
  validateRuleId,
  validateRuleName,
  validateRuleObject,
  validateRuleVersion,
  validateTombstoneReason,
} from './lib/core.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Semantic content of a rule file, excluding `version` (which tracks content changes). */
function canonicalRuleContent(raw) {
  if (!isPlainObject(raw)) return null;
  const pick = (key) => (Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : null);
  return JSON.stringify([pick('id'), pick('name'), pick('api'), pick('author')]);
}

/**
 * Validate the whole repository.
 *
 * @param {object} [options]
 * @param {string} [options.root] repository root (defaults to this repo)
 * @param {string|null} [options.baseRef] explicit base commit/ref; `null` disables base-commit checks
 * @param {object} [options.env] environment (reads GITHUB_BASE_SHA / SOURCE_DATE)
 * @param {string} [options.date] fallback lastUpdate date for rule files without git history
 * @returns {{ok: boolean, errors: string[], counts: {rules: number, deprecated: number}, index: object|null}}
 */
export function validateRepo({ root = REPO_ROOT, baseRef, env = process.env, date } = {}) {
  const errors = [];
  const inGit = isGitWorkTree(root);

  // 1-3. Per-file parse, schema and file-name checks.
  const { errors: fileErrors, rules, deprecated } = collectRepositoryRules(root);
  errors.push(...fileErrors);

  // 4a. Root and deprecated/ must not share an id (checked by file name so it
  // also covers tombstones whose own fields are invalid).
  const deprecatedDir = path.join(root, 'deprecated');
  for (const file of listRootRuleFiles(root)) {
    if (fs.existsSync(path.join(deprecatedDir, file))) {
      errors.push(`${file}: id collides with deprecated/${file}; root and deprecated/ must not share an id`);
    }
  }

  // 4b. Duplicate ids among valid root rules (defensive; file names are unique).
  const ruleFileById = new Map();
  for (const rule of rules) {
    if (ruleFileById.has(rule.id)) {
      errors.push(`${rule.file}: duplicate id "${rule.id}" (already defined by ${ruleFileById.get(rule.id)})`);
    } else {
      ruleFileById.set(rule.id, rule.file);
    }
  }

  // 5. Cross-rule api de-duplication after normalization.
  const apiOwners = new Map();
  for (const rule of rules) {
    let normalized;
    try {
      normalized = normalizeApiForDedupe(rule.api);
    } catch {
      continue;
    }
    const owner = apiOwners.get(normalized);
    if (owner) {
      errors.push(`${rule.file}: "api" duplicates ${owner} after normalization (${normalized})`);
    } else {
      apiOwners.set(normalized, ruleFileById.get(rule.id) ?? rule.file);
    }
  }

  // 6. Base-commit checks: content changes require a version bump, deprecated ids stay retired.
  const base = resolveBaseCommit(root, { baseRef, env });
  if (base.error) errors.push(base.error);
  const baseSha = base.sha;
  if (baseSha) {
    const baseDeprecatedIds = listBaseDeprecatedIds(root, baseSha);
    for (const rule of rules) {
      if (baseDeprecatedIds.has(rule.id)) {
        errors.push(
          `${rule.file}: id "${rule.id}" reuses an id that is deprecated in the base commit (deprecated/${rule.id}.json); deprecated ids must not be reused`,
        );
      }
      const baseFile = readBaseFile(root, baseSha, rule.file);
      if (!baseFile.exists) continue; // new rule: any version >= 1 is acceptable
      let baseRaw = null;
      try {
        baseRaw = JSON.parse(baseFile.text.replace(/^\uFEFF/, ''));
      } catch {
        baseRaw = null;
      }
      const baseVersion = isPlainObject(baseRaw) && Number.isSafeInteger(baseRaw.version) && baseRaw.version >= 1 ? baseRaw.version : 1;
      const headVersion = rule.version;
      const contentUnchanged = canonicalRuleContent(baseRaw) !== null && canonicalRuleContent(baseRaw) === canonicalRuleContent(rule.raw);
      if (!contentUnchanged && headVersion <= baseVersion) {
        errors.push(
          `${rule.file}: content changed without increasing "version" (base version ${baseVersion}, new version ${headVersion}); set "version" to at least ${baseVersion + 1}`,
        );
      } else if (contentUnchanged && headVersion < baseVersion) {
        errors.push(`${rule.file}: "version" must not decrease (base version ${baseVersion}, new version ${headVersion})`);
      }
    }
  }

  // 7. Generated files must match the generator output exactly.
  let index = null;
  if (errors.length === 0) {
    let fallbackDate;
    try {
      fallbackDate = resolveFallbackDate({ date, env });
    } catch (error) {
      errors.push(error.message);
    }
    if (fallbackDate) {
      const indexRules = rules.map((rule) => ({
        ...rule,
        lastUpdate: (inGit && getFileLastCommitDate(root, rule.file)) || fallbackDate,
      }));
      index = buildIndex({ rules: indexRules, deprecated });

      const indexPath = path.join(root, 'index.json');
      if (!fs.existsSync(indexPath)) {
        errors.push('index.json: missing; run `node scripts/generate.mjs` and commit the result');
      } else {
        const committedIndex = normalizeEol(fs.readFileSync(indexPath, 'utf8'));
        if (committedIndex !== formatJson(index)) {
          errors.push('index.json: out of date or hand-edited; run `node scripts/generate.mjs` and commit the result (generated files must not be edited by hand)');
        }
      }

      const readmePath = path.join(root, 'README.md');
      if (!fs.existsSync(readmePath)) {
        errors.push('README.md: missing');
      } else {
        const readmeText = normalizeEol(fs.readFileSync(readmePath, 'utf8'));
        const loc = locateReadmeSection(readmeText);
        if (!loc.ok) {
          errors.push(`README.md: ${loc.error}`);
        } else {
          const expectedReadme = applyReadmeSection(readmeText, renderRulesSection(index));
          if (expectedReadme !== readmeText) {
            errors.push(
              'README.md: generated region between <!-- RULES:START --> and <!-- RULES:END --> is out of date or hand-edited; run `node scripts/generate.mjs` (do not edit the generated tables by hand)',
            );
          }
        }
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    counts: { rules: rules.length, deprecated: deprecated.length },
    index,
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') {
      index += 1;
      options.root = argv[index];
      if (options.root === undefined) throw new Error('--root requires a directory');
    } else if (arg.startsWith('--root=')) {
      options.root = arg.slice('--root='.length);
    } else if (arg === '--base') {
      index += 1;
      options.base = argv[index];
      if (options.base === undefined) throw new Error('--base requires a commit or ref');
    } else if (arg.startsWith('--base=')) {
      options.base = arg.slice('--base='.length);
    } else if (arg === '--date') {
      index += 1;
      options.date = argv[index];
      if (options.date === undefined) throw new Error('--date requires a value (YYYY-MM-DD)');
    } else if (arg.startsWith('--date=')) {
      options.date = arg.slice('--date='.length);
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function printHelp() {
  console.log(
    [
      'Usage: node scripts/validate.mjs [--base <commit>] [--root <dir>] [--date YYYY-MM-DD]',
      '',
      'Offline validation of rule files, tombstones, duplicate APIs, version bumps and generated files.',
      'Base commit precedence: --base, GITHUB_BASE_SHA, HEAD^ (previous commit).',
      '--date  fallback lastUpdate for rule files without git history (fallback: SOURCE_DATE, SOURCE_DATE_EPOCH, 1970-01-01)',
    ].join('\n'),
  );
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  const root = options.root ? path.resolve(options.root) : REPO_ROOT;
  const result = validateRepo({ root, baseRef: options.base, date: options.date });
  if (result.ok) {
    console.log(
      `OK: ${result.counts.rules} rule(s), ${result.counts.deprecated} deprecated tombstone(s); index.json and README.md are up to date.`,
    );
    return;
  }
  console.error(`Validation failed with ${result.errors.length} error(s):`);
  for (const message of result.errors) console.error(`- ${message}`);
  process.exitCode = 1;
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`validate failed: ${error.message}`);
    process.exitCode = 1;
  }
}
