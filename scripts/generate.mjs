#!/usr/bin/env node
/**
 * Deterministic generator for `index.json` and the README generated region.
 *
 * Usage:
 *   node scripts/generate.mjs [--date YYYY-MM-DD] [--root <dir>]
 *
 * `--date` (or SOURCE_DATE / SOURCE_DATE_EPOCH) is only used as the fallback
 * `lastUpdate` for rule files that are not committed to git yet. Committed
 * rule files always use the UTC date of their most recent git commit.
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
  normalizeEol,
  renderRulesSection,
  resolveFallbackDate,
} from './lib/core.mjs';
import { getFileLastCommitDate, isGitWorkTree } from './lib/git.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export {
  applyReadmeSection,
  buildIndex,
  extractReadmeSection,
  formatJson,
  locateReadmeSection,
  renderRulesSection,
} from './lib/core.mjs';

/**
 * Generate `index.json` and the README generated region from the repository
 * contents. Deterministic: the same rules, tombstones and git history always
 * produce byte-identical output.
 *
 * @param {object} [options]
 * @param {string} [options.root] repository root (defaults to this repo)
 * @param {string} [options.date] fallback lastUpdate date for uncommitted rule files
 * @param {object} [options.env] environment used for SOURCE_DATE fallbacks
 * @param {boolean} [options.write] when false, compute output without writing files
 */
export function generateRepo({ root = REPO_ROOT, date, env = process.env, write = true } = {}) {
  const fallbackDate = resolveFallbackDate({ date, env });
  const { errors, rules, deprecated } = collectRepositoryRules(root);
  if (errors.length > 0) {
    const error = new Error(`refusing to generate from invalid rule files:\n${errors.join('\n')}`);
    error.errors = errors;
    throw error;
  }

  const deprecatedIds = new Set(deprecated.map((item) => item.id));
  for (const rule of rules) {
    if (deprecatedIds.has(rule.id)) {
      throw new Error(`id "${rule.id}" exists both as ${rule.file} and as deprecated/${rule.id}.json; root and deprecated/ must not share an id`);
    }
  }

  const inGit = isGitWorkTree(root);
  const indexRules = rules.map((rule) => {
    const gitDate = inGit ? getFileLastCommitDate(root, rule.file) : null;
    return { ...rule, lastUpdate: gitDate ?? fallbackDate };
  });

  const index = buildIndex({ rules: indexRules, deprecated });
  const indexText = formatJson(index);
  const rulesSection = renderRulesSection(index);

  const readmePath = path.join(root, 'README.md');
  if (!fs.existsSync(readmePath)) throw new Error(`README.md not found in ${root}`);
  const readmeBefore = normalizeEol(fs.readFileSync(readmePath, 'utf8'));
  const readmeAfter = applyReadmeSection(readmeBefore, rulesSection);

  const indexPath = path.join(root, 'index.json');
  const indexBefore = fs.existsSync(indexPath) ? normalizeEol(fs.readFileSync(indexPath, 'utf8')) : null;

  const changed = {
    index: indexBefore !== indexText,
    readme: readmeBefore !== readmeAfter,
  };

  if (write) {
    if (changed.index) fs.writeFileSync(indexPath, indexText, 'utf8');
    if (changed.readme) fs.writeFileSync(readmePath, readmeAfter, 'utf8');
  }

  return { index, indexText, rulesSection, readmeText: readmeAfter, changed };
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
      'Usage: node scripts/generate.mjs [--date YYYY-MM-DD] [--root <dir>]',
      '',
      'Regenerates index.json and the README region between <!-- RULES:START --> and <!-- RULES:END -->.',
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
  const result = generateRepo({ root, date: options.date });
  const updated = [];
  if (result.changed.index) updated.push('index.json');
  if (result.changed.readme) updated.push('README.md');
  console.log(
    `Generated index.json (${result.index.rules.length} rule(s), ${result.index.deprecated.length} deprecated)${updated.length > 0 ? `; updated ${updated.join(', ')}` : '; no changes'}.`,
  );
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`generate failed: ${error.message}`);
    process.exitCode = 1;
  }
}
