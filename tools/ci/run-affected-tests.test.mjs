import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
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

test('parseArgs fails closed when --base omits its reference value', () => {
  assert.throws(() => parseArgs(['--base']), /--base requires a git reference value/);
  assert.throws(() => parseArgs(['--base', '--dry-run']), /--base requires a git reference value/);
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

function createFixtureRepo(files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'affected-tests-'));
  for (const [relativePath, content] of Object.entries(files)) {
    const fullPath = path.join(root, relativePath);
    mkdirSync(path.dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content);
  }
  return root;
}

test('findAffectedTests returns no Node tests for non-Node only changes', () => {
  const changed = ['apps/mobile/lib/sample_widget.dart', 'backend/src/main/java/Sample.java'];
  assert.equal(hasNodeTestSurfaceChange(changed), false);
  assert.deepEqual(findAffectedTests(changed, REPO_ROOT, { readFile: () => '' }), []);
});

test('findAffectedTests distinguishes identical basenames in different directories', () => {
  const root = createFixtureRepo({
    'tools/a/same-dir.test.mjs': "import { value } from './util.mjs';\n",
    'tools/b/other-dir.test.mjs': "import { value } from './util.mjs';\n",
    'tools/c/relative-import.test.mjs': "import { value } from '../a/util.mjs';\n",
    'tools/d/reference.test.mjs': "const target = 'tools/a/util.mjs';\n",
  });
  try {
    assert.deepEqual(findAffectedTests(['tools/a/util.mjs'], root), [
      'tools/a/same-dir.test.mjs',
      'tools/c/relative-import.test.mjs',
      'tools/d/reference.test.mjs',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('findAffectedTests handles deleted files without running missing tests', () => {
  const root = createFixtureRepo({
    'tools/a/imports-deleted.test.mjs': "import { value } from './deleted.mjs';\n",
    'tools/a/paired.test.mjs': '// paired source test\n',
    'tools/a/kept.test.mjs': "import { value } from './kept.mjs';\n",
  });
  try {
    assert.deepEqual(findAffectedTests(['tools/a/deleted.mjs'], root), ['tools/a/imports-deleted.test.mjs']);
    assert.deepEqual(findAffectedTests(['tools/a/paired.mjs'], root), ['tools/a/paired.test.mjs']);
    assert.deepEqual(findAffectedTests(['tools/a/removed.test.mjs'], root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

test('findAffectedTests expands transitive module imports across multiple hops and cycles', () => {
  const root = createFixtureRepo({
    'tools/lib/leaf.mjs': 'export const LEAF = 1;\n',
    'tools/lib/mid.mjs': "import { LEAF } from './leaf.mjs';\nexport const MID = LEAF + 1;\n",
    'tools/ci/top.mjs': "import { MID } from '../lib/mid.mjs';\nexport const TOP = MID + 1;\n",
    'tools/ci/cycle-a.mjs': "import { B } from './cycle-b.mjs';\nimport { LEAF } from '../lib/leaf.mjs';\nexport const A = B + LEAF;\n",
    'tools/ci/cycle-b.mjs': "import { A } from './cycle-a.mjs';\nexport const B = A;\n",
    'tools/ci/top.test.mjs': "import { TOP } from './top.mjs';\nconsole.log(TOP);\n",
    'tools/ci/consumer.test.mjs': "import { TOP } from './top.mjs';\nimport { B } from './cycle-b.mjs';\nconsole.log(TOP, B);\n",
    'tools/ci/unrelated.test.mjs': 'export const ok = true;\n',
  });
  try {
    const readCounts = new Map();
    const countingReadFile = (filePath, encoding) => {
      readCounts.set(filePath, (readCounts.get(filePath) ?? 0) + 1);
      return readFileSync(filePath, encoding);
    };
    const affected = findAffectedTests(['tools/lib/leaf.mjs'], root, { readFile: countingReadFile });
    assert.deepEqual(affected, [
      'tools/ci/consumer.test.mjs',
      'tools/ci/top.test.mjs',
    ]);
    for (const [filePath, count] of readCounts.entries()) {
      assert.equal(count, 1, `expected single read for ${filePath}, got ${count}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('findAffectedTests includes cli-entrypoints.test.mjs when a top-level tools/datapack script changes', () => {
  const root = createFixtureRepo({
    'tools/datapack/cli-entrypoints.test.mjs': '// directory-scanning entrypoint guard\n',
    'tools/datapack/new-cli-script.mjs': 'if (isMainModule(import.meta.url)) {}\n',
    'tools/datapack/lib/helper.mjs': 'export const helper = 1;\n',
  });
  try {
    assert.deepEqual(
      findAffectedTests(['tools/datapack/new-cli-script.mjs'], root),
      ['tools/datapack/cli-entrypoints.test.mjs'],
    );
    assert.deepEqual(
      findAffectedTests(['tools/datapack/lib/helper.mjs'], root),
      [],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
