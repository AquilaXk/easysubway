import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  compileGithubPathPattern,
  parseWorkflowTriggerPaths,
  validateDataCiPathsCoverage,
} from './data-ci-paths-coverage.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

const EXPECTED_CONSOLIDATED_ROOT_PATTERNS = [
  '.github/**',
  'contracts/**',
  'release/**',
  'tools/**',
];

function syntheticWorkflow(pullRequestPaths, pushPaths = pullRequestPaths) {
  const prBlock = pullRequestPaths.map((p) => `      - "${p}"`).join('\n');
  const pushBlock = pushPaths.map((p) => `      - "${p}"`).join('\n');
  return [
    'name: Data CI',
    'on:',
    '  workflow_dispatch:',
    '  pull_request:',
    '    paths:',
    prBlock,
    '  push:',
    '    branches: [main]',
    '    paths:',
    pushBlock,
    'jobs:',
    '  contracts:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo ok',
    '',
  ].join('\n');
}

test('compileGithubPathPattern matches GitHub Actions path globs and rejects unsafe syntax', () => {
  const toolsRoot = compileGithubPathPattern('tools/**');
  assert.equal(toolsRoot.test('tools/ci/a.mjs'), true);
  assert.equal(toolsRoot.test('tools/a.mjs'), true);
  assert.equal(toolsRoot.test('tools-extra/a.mjs'), false);
  assert.equal(toolsRoot.test('other/tools/a.mjs'), false);

  const nestedDoubleStar = compileGithubPathPattern('contracts/**/schema.json');
  assert.equal(nestedDoubleStar.test('contracts/schema.json'), true);
  assert.equal(nestedDoubleStar.test('contracts/a/b/schema.json'), true);
  assert.equal(nestedDoubleStar.test('contracts/a/other.json'), false);

  const singleStar = compileGithubPathPattern('backend/tools/verify-egovframe-local-maven-mirror.*');
  assert.equal(singleStar.test('backend/tools/verify-egovframe-local-maven-mirror.mjs'), true);
  assert.equal(singleStar.test('backend/tools/verify-egovframe-local-maven-mirror.test.mjs'), true);
  assert.equal(singleStar.test('backend/tools/verify-egovframe-local-maven-mirror.mjs/sub'), false);

  assert.throws(() => compileGithubPathPattern('!tools/**'), /unsupported or unsafe/);
  assert.throws(() => compileGithubPathPattern('/tools/**'), /unsupported or unsafe/);
  assert.throws(() => compileGithubPathPattern('tools/../secret'), /unsupported or unsafe/);
  assert.throws(() => compileGithubPathPattern('tools/{a,b}'), /unsupported or unsafe/);
  assert.throws(() => compileGithubPathPattern(''), /invalid path filter pattern/);
});

test('parseWorkflowTriggerPaths ignores comments and rejects malformed entries', () => {
  const workflow = [
    'name: Data CI',
    'on:',
    '  # comment inside on',
    '  pull_request:',
    '    paths:',
    '      - ".github/**"',
    '      # commented out path',
    '      - "tools/**"',
    '  push:',
    '    branches: [main]',
    '    paths:',
    '      - \'.github/**\'',
    '      - tools/**',
    'jobs:',
    '  contracts: {}',
  ].join('\n');

  const parsed = parseWorkflowTriggerPaths(workflow);
  assert.deepEqual(parsed.pullRequestPaths, ['.github/**', 'tools/**']);
  assert.deepEqual(parsed.pushPaths, ['.github/**', 'tools/**']);

  assert.throws(
    () => parseWorkflowTriggerPaths('name: Broken\njobs:\n  a: {}\n'),
    /missing top-level on:/,
  );
  assert.throws(
    () =>
      parseWorkflowTriggerPaths(
        'on:\n  pull_request:\n    paths:\n      invalid-entry\njobs:\n  a: {}\n',
      ),
    /malformed pull_request\.paths entry/,
  );
});

test('validateDataCiPathsCoverage fails closed on pull_request/push parity drift and duplicate patterns', () => {
  const workflowSource = syntheticWorkflow(
    ['.github/**', 'tools/**'],
    ['.github/**', 'tools/**', 'tools/**'],
  );
  const result = validateDataCiPathsCoverage({
    workflowSource,
    manifest: { tests: [{ path: 'tools/ci/sample.test.mjs', classes: ['required-pr'] }] },
    trackedEntries: ['.github/workflows/data-ci.yml', 'tools/ci/sample.test.mjs'],
    sources: { 'tools/ci/sample.test.mjs': 'import test from "node:test";\n' },
  });
  assert.equal(result.ok, false);
  const codes = new Set(result.issues.map((issue) => issue.code));
  assert.equal(codes.has('DATA_CI_PATHS_PARITY_MISMATCH'), true);
  assert.equal(codes.has('DATA_CI_DUPLICATE_PATH_PATTERN'), true);
});

test('validateDataCiPathsCoverage catches recursive directory scan blind spots (B-1b regression guard)', () => {
  // Partial sub-patterns leave tools/ops/other.mjs and .github/CODEOWNERS uncovered while a required-pr
  // test recursively scans "tools" and ".github".
  const workflowSource = syntheticWorkflow(['.github/workflows/**', 'tools/ci/**']);
  const result = validateDataCiPathsCoverage({
    workflowSource,
    manifest: { tests: [{ path: 'tools/ci/scanner.test.mjs', classes: ['required-pr'] }] },
    trackedEntries: [
      '.github/workflows/data-ci.yml',
      '.github/CODEOWNERS',
      'tools/ci/scanner.test.mjs',
      'tools/ops/other.mjs',
    ],
    sources: {
      'tools/ci/scanner.test.mjs': [
        'import { readdirSync } from "node:fs";',
        'const ROOTS = [".github", "tools"];',
        'for (const r of ROOTS) readdirSync(r);',
      ].join('\n'),
    },
  });

  assert.equal(result.ok, false);
  const scanIssues = result.issues.filter((issue) => issue.code === 'DATA_CI_SCAN_ROOT_UNCOVERED');
  assert.deepEqual(
    scanIssues.map((issue) => issue.path),
    ['.github', 'tools'],
  );
});

test('validateDataCiPathsCoverage catches uncovered direct file reads and transitive imports (B-1 regression guard)', () => {
  const workflowSource = syntheticWorkflow(['.github/workflows/**', 'tools/ci/**']);
  const result = validateDataCiPathsCoverage({
    workflowSource,
    manifest: { tests: [{ path: 'tools/ci/reader.test.mjs', classes: ['required-pr'] }] },
    trackedEntries: [
      '.github/workflows/data-ci.yml',
      'tools/ci/reader.test.mjs',
      'tools/lib/helper.mjs',
      '.nvmrc',
    ],
    sources: {
      'tools/ci/reader.test.mjs': [
        'import { readConfig } from "../lib/helper.mjs";',
        'readConfig(".nvmrc");',
      ].join('\n'),
      'tools/lib/helper.mjs': 'export const readConfig = (p) => p;\n',
    },
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.issues.map((issue) => `${issue.code}:${issue.path}`),
    ['DATA_CI_CLOSURE_FILE_UNCOVERED:tools/lib/helper.mjs', 'DATA_CI_LITERAL_FILE_UNCOVERED:.nvmrc'],
  );
});

test('validateDataCiPathsCoverage ignores commented-out file paths', () => {
  const workflowSource = syntheticWorkflow(['.github/**', 'tools/**']);
  const result = validateDataCiPathsCoverage({
    workflowSource,
    manifest: { tests: [{ path: 'tools/ci/comment-only.test.mjs', classes: ['required-pr'] }] },
    trackedEntries: [
      '.github/workflows/data-ci.yml',
      'tools/ci/comment-only.test.mjs',
      'infra/unreferenced.yaml',
    ],
    sources: {
      'tools/ci/comment-only.test.mjs': '// infra/unreferenced.yaml is only mentioned in a comment\n',
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.issues, []);
});

test('live repository .github/workflows/data-ci.yml paths cover all owned tests, imports, direct inputs, and recursive scan roots', () => {
  const workflowSource = readFileSync(resolve(REPO_ROOT, '.github/workflows/data-ci.yml'), 'utf8');
  const manifest = JSON.parse(
    readFileSync(resolve(REPO_ROOT, 'tools/ci/data-test-ownership.json'), 'utf8'),
  );
  const trackedEntries = execFileSync('git', ['ls-files', '-z'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);

  const result = validateDataCiPathsCoverage({
    repoRoot: REPO_ROOT,
    workflowSource,
    manifest,
    trackedEntries,
  });

  assert.equal(result.ok, true, JSON.stringify(result.issues, null, 2));
  assert.deepEqual(result.pullRequestPaths, result.pushPaths);
  assert.equal(result.pullRequestPaths.length, 16);
  for (const rootPattern of EXPECTED_CONSOLIDATED_ROOT_PATTERNS) {
    assert.equal(
      result.pullRequestPaths.includes(rootPattern),
      true,
      `expected consolidated root pattern ${rootPattern}`,
    );
  }
  assert.ok(result.closureCount >= 493, `expected full required-pr closure, got ${result.closureCount}`);
  assert.ok(result.scannedRoots.includes('.github'));
  assert.ok(result.scannedRoots.includes('contracts'));
  assert.ok(result.scannedRoots.includes('release'));
  assert.ok(result.scannedRoots.includes('tools'));
});
