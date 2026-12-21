import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getChangedFiles,
  findAffectedTests,
  hasNodeTestSurfaceChange,
  parseArgs,
  parsePorcelainStatusLine,
} from './run-affected-tests.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

test('getChangedFiles returns an array of tracked changes without throwing', () => {
  const changed = getChangedFiles('HEAD');
  assert.ok(Array.isArray(changed));
});

test('parseArgs parses valid flags correctly', () => {
  const options = parseArgs(['--base', 'feature-branch', '--dry-run', '--verbose']);
  assert.equal(options.base, 'feature-branch');
  assert.equal(options.dryRun, true);
  assert.equal(options.verbose, true);
});

test('findAffectedTests directly includes modified test files', () => {
  const changed = ['tools/ci/data-test-discovery.test.mjs'];
  const affected = findAffectedTests(changed);
  assert.ok(affected.includes('tools/ci/data-test-discovery.test.mjs'));
});

test('findAffectedTests matches direct .mjs source file to .test.mjs', () => {
  const changed = ['tools/ci/data-test-discovery.mjs'];
  const affected = findAffectedTests(changed);
  assert.ok(affected.includes('tools/ci/data-test-discovery.test.mjs'));
});

test('findAffectedTests triggers contract and schema tests when contracts/ files change', () => {
  const changed = ['contracts/datapack/compatibility-matrix.json'];
  const affected = findAffectedTests(changed);
  assert.ok(affected.some((t) => t.includes('contract') || t.includes('schema') || t.includes('compatibility')));
});

test('findAffectedTests works with custom repoRoot', () => {
  const changed = ['tools/ci/run-affected-tests.test.mjs'];
  const affected = findAffectedTests(changed, REPO_ROOT);
  assert.ok(affected.includes('tools/ci/run-affected-tests.test.mjs'));
});

test('findAffectedTests returns empty array when changedFiles is empty', () => {
  const affected = findAffectedTests([]);
  assert.deepEqual(affected, []);
});

test('parsePorcelainStatusLine extracts destination path for renames and handles normal entries', () => {
  assert.deepEqual(parsePorcelainStatusLine(' M tools/ci/precheck.mjs'), ['tools/ci/precheck.mjs']);
  assert.deepEqual(parsePorcelainStatusLine(' M tools/ci/precheck.mjs\r'), ['tools/ci/precheck.mjs']);
  assert.deepEqual(
    parsePorcelainStatusLine('R  tools/ci/old-name.mjs -> tools/ci/new-name.mjs'),
    ['tools/ci/old-name.mjs', 'tools/ci/new-name.mjs'],
  );
  assert.deepEqual(
    parsePorcelainStatusLine('R  "tools/ci/a -> b.mjs" -> "tools/ci/c.mjs"'),
    ['tools/ci/a -> b.mjs', 'tools/ci/c.mjs'],
  );
  assert.deepEqual(parsePorcelainStatusLine('?? "tools/ci/quoted name.mjs"'), ['tools/ci/quoted name.mjs']);
  assert.deepEqual(
    parsePorcelainStatusLine('?? "docs/\\355\\225\\234\\352\\270\\200.md"'),
    ['docs/한글.md'],
  );
  assert.deepEqual(parsePorcelainStatusLine(''), []);
});

test('findAffectedTests reads each candidate test file at most once across multiple changed files', () => {
  const readCounts = new Map();
  const countingReadFile = (filePath, encoding) => {
    readCounts.set(filePath, (readCounts.get(filePath) ?? 0) + 1);
    return readFileSync(filePath, encoding);
  };
  const changed = [
    'tools/ci/check-boundaries.mjs',
    'tools/ci/check-contracts.mjs',
    'tools/ci/precheck.mjs',
    'tools/ci/run-affected-tests.mjs',
    'tools/lib/hash.mjs',
    'tools/lib/is-main-module.mjs',
    'tools/repo/worktree-helper.mjs',
    'tools/repo/sync-component-mirrors.mjs',
  ];

  const affected = findAffectedTests(changed, REPO_ROOT, { readFile: countingReadFile });
  assert.ok(affected.includes('tools/ci/check-boundaries.test.mjs'));
  assert.ok(affected.includes('tools/ci/run-affected-tests.test.mjs'));
  assert.ok(readCounts.size > 0);
  for (const [filePath, count] of readCounts.entries()) {
    assert.equal(count, 1, `expected single read for ${filePath}, got ${count}`);
  }
});

test('findAffectedTests includes backend/tools test files when backend/tools sources change', () => {
  const affected = findAffectedTests(['backend/tools/verify-egovframe-local-maven-mirror.mjs'], REPO_ROOT);
  assert.ok(affected.includes('backend/tools/verify-egovframe-local-maven-mirror.test.mjs'));
});

test('hasNodeTestSurfaceChange distinguishes non-Node changes from Node-tested surfaces', () => {
  assert.equal(hasNodeTestSurfaceChange(['apps/mobile/lib/sample_widget.dart', 'backend/src/main/java/Sample.java']), false);
  assert.equal(hasNodeTestSurfaceChange(['tools/ci/precheck.mjs']), true);
  assert.equal(hasNodeTestSurfaceChange(['contracts/api/journey-v3.openapi.yaml']), true);
  assert.equal(hasNodeTestSurfaceChange(['.github/workflows/ci.yml']), true);
  assert.equal(hasNodeTestSurfaceChange(['package.json']), true);
});

test('findAffectedTests avoids substring basename false positives', () => {
  const fakeRead = (filePath) => {
    if (filePath.endsWith('tools/ci/check-boundaries.test.mjs')) {
      return 'import { x } from "./other-hash.mjs";\n';
    }
    if (filePath.endsWith('tools/ci/precheck.test.mjs')) {
      return 'import { sha256 } from "../lib/hash.mjs";\n';
    }
    return '';
  };
  const affected = findAffectedTests(['tools/lib/hash.mjs'], REPO_ROOT, { readFile: fakeRead });
  assert.equal(affected.includes('tools/ci/check-boundaries.test.mjs'), false);
  assert.equal(affected.includes('tools/ci/precheck.test.mjs'), true);
});

test('findAffectedTests includes production readiness evidence test when release-bound files change', () => {
  for (const boundPath of [
    '.github/workflows/datapack-release.yml',
    'apps/mobile/pubspec.yaml',
    'tools/datapack/lib/manifest-validation.mjs',
  ]) {
    const affected = findAffectedTests([boundPath], REPO_ROOT);
    assert.ok(
      affected.includes('tools/ops/validate-production-readiness-evidence.test.mjs'),
      `expected validate-production-readiness-evidence.test.mjs for ${boundPath}, got: ${JSON.stringify(affected)}`,
    );
  }
});
