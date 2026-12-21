#!/usr/bin/env node

/**
 * Git-diff-based Affected Test Runner for EasySubway monorepo.
 *
 * Discovers and executes only the test files affected by changes between
 * the current working tree and a target Git ref (default: origin/main).
 *
 * Usage:
 *   node tools/ci/run-affected-tests.mjs [--base <gitRef>] [--dry-run] [--verbose]
 */

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GOVERNANCE_INVENTORY_PATH,
  POST_LAUNCH_GATE_PATH,
  collectReleaseBoundPaths,
} from '../release/sync-post-launch-refresh-bindings.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const GIT_BIN = process.env.GIT_BIN || 'git';

export function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    base: 'origin/main',
    dryRun: false,
    verbose: false,
    testArgs: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base') {
      options.base = argv[++i];
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      options.testArgs.push(arg);
    }
  }

  return options;
}

const GIT_SINGLE_CHAR_ESCAPES = new Map([
  ['\\', 0x5c],
  ['"', 0x22],
  ['a', 0x07],
  ['b', 0x08],
  ['f', 0x0c],
  ['n', 0x0a],
  ['r', 0x0d],
  ['t', 0x09],
  ['v', 0x0b],
]);

function unquoteGitPath(rawPath) {
  const trimmed = rawPath.replace(/\r$/, '');
  if (!(trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return trimmed;
  }
  const inner = trimmed.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < inner.length; i += 1) {
    const codePoint = inner.codePointAt(i);
    const ch = String.fromCodePoint(codePoint);
    if (ch !== '\\' || i + 1 >= inner.length) {
      for (const byte of Buffer.from(ch, 'utf8')) {
        bytes.push(byte);
      }
      if (codePoint > 0xffff) i += 1;
      continue;
    }
    const next = inner[i + 1];
    if (
      i + 3 < inner.length &&
      next >= '0' && next <= '3' &&
      inner[i + 2] >= '0' && inner[i + 2] <= '7' &&
      inner[i + 3] >= '0' && inner[i + 3] <= '7'
    ) {
      bytes.push(parseInt(inner.slice(i + 1, i + 4), 8));
      i += 3;
      continue;
    }
    const escapedByte = GIT_SINGLE_CHAR_ESCAPES.get(next);
    if (escapedByte !== undefined) {
      bytes.push(escapedByte);
      i += 1;
      continue;
    }
    for (const byte of Buffer.from(next, 'utf8')) {
      bytes.push(byte);
    }
    i += 1;
  }
  return Buffer.from(bytes).toString('utf8');
}

function splitPorcelainRenamePayload(payload) {
  let inQuotes = false;
  for (let i = 0; i < payload.length; i += 1) {
    const ch = payload[i];
    if (inQuotes && ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && payload.startsWith(' -> ', i)) {
      return [payload.slice(0, i), payload.slice(i + 4)];
    }
  }
  return null;
}

export function parsePorcelainStatusLine(line) {
  if (!line) return [];
  const cleaned = line.replace(/\r$/, '');
  if (!cleaned.trim()) return [];
  const statusCode = cleaned.slice(0, 2);
  const payload = cleaned.slice(3);
  if (!payload.trim()) return [];
  if (statusCode.includes('R') || statusCode.includes('C')) {
    const pair = splitPorcelainRenamePayload(payload);
    if (pair) {
      return pair
        .map((entry) => path.posix.normalize(unquoteGitPath(entry).replaceAll('\\', '/')))
        .filter(Boolean);
    }
  }
  return [path.posix.normalize(unquoteGitPath(payload).replaceAll('\\', '/'))];
}

export function getChangedFiles(base = 'origin/main', repoRoot = REPO_ROOT) {
  const changed = new Set();

  // 1. Uncommitted working tree & staged changes
  try {
    const statusOutput = execFileSync(GIT_BIN, ['-c', 'core.quotepath=false', 'status', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    for (const line of statusOutput.split('\n')) {
      for (const filePath of parsePorcelainStatusLine(line)) {
        changed.add(filePath);
      }
    }
  } catch {
    // If not a git repo or git fails, ignore
  }

  // 2. Committed changes compared to base ref
  try {
    const diffOutput = execFileSync(GIT_BIN, ['-c', 'core.quotepath=false', 'diff', '--name-only', `${base}...HEAD`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    for (const line of diffOutput.split('\n')) {
      const cleaned = line.replace(/\r$/, '');
      if (!cleaned.trim()) continue;
      changed.add(path.posix.normalize(unquoteGitPath(cleaned).replaceAll('\\', '/')));
    }
  } catch {
    // Fall back to direct diff against base
    try {
      const diffOutput2 = execFileSync(GIT_BIN, ['-c', 'core.quotepath=false', 'diff', '--name-only', base], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      for (const line of diffOutput2.split('\n')) {
        const cleaned = line.replace(/\r$/, '');
        if (!cleaned.trim()) continue;
        changed.add(path.posix.normalize(unquoteGitPath(cleaned).replaceAll('\\', '/')));
      }
    } catch {
      // Base ref may not exist locally; keep working tree changes only
    }
  }

  return [...changed].sort((a, b) => a.localeCompare(b));
}

function collectAllTests(dir, results = [], repoRoot = REPO_ROOT) {
  if (!existsSync(dir)) return results;
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) {
      collectAllTests(fullPath, results, repoRoot);
    } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
      const relative = path.relative(repoRoot, fullPath).replaceAll('\\', '/');
      results.push(relative);
    }
  }
  return results;
}

function addDirectTest(changed, repoRoot, affected) {
  if (changed.endsWith('.test.mjs') && existsSync(path.join(repoRoot, changed))) {
    affected.add(changed);
    return true;
  }
  if (changed.endsWith('.mjs') || changed.endsWith('.js')) {
    const directTest = changed.replace(/\.mjs$/, '.test.mjs').replace(/\.js$/, '.test.mjs');
    if (existsSync(path.join(repoRoot, directTest))) {
      affected.add(directTest);
    }
  }
  return false;
}

function addContractTests(changed, allTests, affected) {
  if (!changed.startsWith('contracts/')) return;
  for (const t of allTests) {
    if (t.includes('contract') || t.includes('schema') || t.includes('compatibility')) {
      affected.add(t);
    }
  }
}

const NODE_TEST_SURFACE_PREFIXES = ['tools/', 'backend/tools/', 'contracts/', 'release/', '.github/'];

export function hasNodeTestSurfaceChange(changedFiles) {
  return changedFiles.some((file) =>
    file === 'package.json' ||
    file === 'contracts.lock.json' ||
    NODE_TEST_SURFACE_PREFIXES.some((prefix) => file.startsWith(prefix)),
  );
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function buildPathMatcher(token) {
  return new RegExp(`(?:^|[\\s'"\`(/\\\\])${escapeRegExp(token)}(?=$|[\\s'"\`),;:])`, 'u');
}

function buildImportMatchers(nonDirectChanged) {
  const matchers = [];
  const seen = new Set();
  for (const changed of nonDirectChanged) {
    if (!seen.has(changed)) {
      seen.add(changed);
      matchers.push({ literal: changed, pattern: buildPathMatcher(changed) });
    }
    const base = path.posix.basename(changed);
    const parent = path.posix.basename(path.posix.dirname(changed));
    const token = parent && parent !== '.' ? `${parent}/${base}` : base;
    if (!seen.has(`tok:${token}`)) {
      seen.add(`tok:${token}`);
      matchers.push({ literal: token, pattern: buildPathMatcher(token) });
    }
  }
  return matchers;
}

function importsChangedModule(testFile, content, changedSet) {
  if (!content.includes('./') && !content.includes('../')) return false;
  const testDir = path.posix.dirname(testFile);
  for (const match of content.matchAll(/(['"`])(\.{1,2}\/[^'"`]+)\1/gu)) {
    const target = path.posix.normalize(path.posix.join(testDir, match[2]));
    if (target !== '..' && !target.startsWith('../') && changedSet.has(target)) {
      return true;
    }
  }
  return false;
}

function addImportedTestsSinglePass(nonDirectChanged, allTests, repoRoot, affected, readFile) {
  if (nonDirectChanged.length === 0) return;
  const matchers = buildImportMatchers(nonDirectChanged);
  const changedSet = new Set(nonDirectChanged);
  for (const testFile of allTests) {
    if (affected.has(testFile)) continue;
    let content;
    try {
      content = readFile(path.join(repoRoot, testFile), 'utf8');
    } catch {
      continue;
    }
    if (importsChangedModule(testFile, content, changedSet)) {
      affected.add(testFile);
      continue;
    }
    for (const matcher of matchers) {
      if (!content.includes(matcher.literal)) continue;
      if (matcher.pattern.test(content)) {
        affected.add(testFile);
        break;
      }
    }
  }
}

const RELEASE_GOVERNANCE_TEST_PATH = 'tools/ops/validate-production-readiness-evidence.test.mjs';

function addReleaseGovernanceTests(changedFiles, repoRoot, affected) {
  if (!existsSync(path.join(repoRoot, RELEASE_GOVERNANCE_TEST_PATH))) return;
  const boundFiles = new Set([
    POST_LAUNCH_GATE_PATH,
    GOVERNANCE_INVENTORY_PATH,
  ]);
  const gateFullPath = path.join(repoRoot, POST_LAUNCH_GATE_PATH);
  if (existsSync(gateFullPath)) {
    try {
      for (const boundPath of collectReleaseBoundPaths({ repositoryRoot: repoRoot })) {
        boundFiles.add(boundPath);
      }
    } catch {
      // Fail closed if the gate or governance manifest is unreadable or malformed.
      affected.add(RELEASE_GOVERNANCE_TEST_PATH);
      return;
    }
  }
  if (changedFiles.some((file) => boundFiles.has(file))) {
    affected.add(RELEASE_GOVERNANCE_TEST_PATH);
  }
}

export function findAffectedTests(changedFiles, repoRoot = REPO_ROOT, { readFile = readFileSync } = {}) {
  if (!changedFiles || changedFiles.length === 0) {
    return [];
  }
  const affected = new Set();
  const allTests = [
    ...collectAllTests(path.join(repoRoot, 'tools'), [], repoRoot),
    ...collectAllTests(path.join(repoRoot, 'backend/tools'), [], repoRoot),
  ];
  const nonDirectChanged = [];

  for (const changed of changedFiles) {
    const isDirect = addDirectTest(changed, repoRoot, affected);
    if (isDirect) continue;
    addContractTests(changed, allTests, affected);
    nonDirectChanged.push(changed);
  }
  addReleaseGovernanceTests(changedFiles, repoRoot, affected);
  addImportedTestsSinglePass(nonDirectChanged, allTests, repoRoot, affected, readFile);

  return [...affected].sort((a, b) => a.localeCompare(b));
}

export async function run() {
  const options = parseArgs();
  if (options.help) {
    console.log(`Usage: node tools/ci/run-affected-tests.mjs [options]

Options:
  --base <ref>       Git reference to diff against (default: origin/main)
  --dry-run          List affected tests without executing them
  --verbose, -v      Print extra discovery details
  --help, -h         Show this help message
`);
    return 0;
  }

  const changedFiles = getChangedFiles(options.base);
  if (options.verbose) {
    console.log(`Detected ${changedFiles.length} changed file(s):`);
    for (const f of changedFiles) console.log(`  - ${f}`);
  }

  let tests = findAffectedTests(changedFiles);

  if (tests.length === 0) {
    if (changedFiles.length === 0) {
      console.log(`No local changes detected against ${options.base}. Running CI tests.`);
      tests = collectAllTests(path.join(REPO_ROOT, 'tools/ci'));
    } else if (!hasNodeTestSurfaceChange(changedFiles)) {
      console.log(
        `No Node test surfaces affected by ${changedFiles.length} changed file(s) (non-Node changes only). Skipping Node test run.`,
      );
      return 0;
    } else {
      console.log(`Changes detected in ${changedFiles.length} file(s), but no direct test mappings found. Running CI suite.`);
      tests = collectAllTests(path.join(REPO_ROOT, 'tools/ci'));
    }
  }

  console.log(`Found ${tests.length} affected test file(s):`);
  for (const t of tests) console.log(`  * ${t}`);

  if (options.dryRun) {
    return 0;
  }

  console.log('\nRunning affected tests...\n');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', ...tests, ...options.testArgs], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    child.on('close', (code) => {
      resolve(code ?? 0);
    });
    child.on('error', (err) => {
      console.error('Failed to run tests:', err.message);
      resolve(1);
    });
  });
}

if (process.argv[1] === __filename) {
  process.exitCode = await run();
}
