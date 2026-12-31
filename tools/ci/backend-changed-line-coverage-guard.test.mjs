import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  changedLineNumbers,
  checkBackendChangedLineCoverageLocal,
  parseJacocoLineCoverage,
} from './backend-changed-line-coverage-guard.mjs';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const REPORT_PATH = 'backend/build/reports/jacoco/test/jacocoTestReport.xml';
const PROBE = 'backend/src/main/java/com/easysubway/transit/domain/Probe.java';
const PROBE_PACKAGE = 'com/easysubway/transit/domain';
const PROBE_INITIAL = [
  'package com.easysubway.transit.domain;',
  '',
  'public final class Probe {',
  '}',
  '',
].join('\n');
const PROBE_CHANGED = [
  'package com.easysubway.transit.domain;',
  '',
  'public final class Probe {',
  '\tpublic int decide(int value) {',
  '\t\tif (value > 0) {',
  '\t\t\treturn 1;',
  '\t\t}',
  '\t\treturn -1;',
  '\t}',
  '}',
  '',
].join('\n');

function gitEnv() {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
}

function buildReport(lines) {
  const lineDefs = Object.entries(lines)
    .map(([nr, attrs]) => `<line nr="${nr}" mi="${attrs.mi ?? 0}" ci="${attrs.ci ?? 0}" mb="${attrs.mb ?? 0}" cb="${attrs.cb ?? 0}"/>`)
    .join('');
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd">',
    '<report name="fixture">',
    `<package name="${PROBE_PACKAGE}">`,
    `<sourcefile name="Probe.java">${lineDefs}</sourcefile>`,
    '</package>',
    '</report>',
    '',
  ].join('\n');
}

function writeReport(dir, lines) {
  const reportPath = path.join(dir, REPORT_PATH);
  writeFileSync(reportPath, buildReport(lines));
  const future = new Date(Date.now() + 60_000);
  utimesSync(reportPath, future, future);
}

function createFixture() {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'backend-changed-line-guard-')));
  mkdirSync(path.join(dir, 'backend/quality'), { recursive: true });
  mkdirSync(path.join(dir, path.dirname(PROBE)), { recursive: true });
  mkdirSync(path.join(dir, path.dirname(REPORT_PATH)), { recursive: true });
  copyFileSync(
    path.join(repositoryRoot, 'backend/quality/jacoco-coverage-policy.json'),
    path.join(dir, 'backend/quality/jacoco-coverage-policy.json'),
  );
  git(dir, ['init', '-b', 'main']);
  writeFileSync(path.join(dir, PROBE), PROBE_INITIAL);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-m', 'chore: initial fixture']);
  git(dir, ['checkout', '-b', 'work']);
  writeFileSync(path.join(dir, PROBE), PROBE_CHANGED);
  git(dir, ['add', PROBE]);
  git(dir, ['commit', '-m', 'feat: probe change']);
  return dir;
}

const COVERED_LINES = {
  4: { ci: 1 }, 5: { ci: 1, mb: 0, cb: 2 }, 6: { ci: 1 }, 7: { ci: 1 }, 8: { ci: 1 }, 9: { ci: 1 },
};

test('changed line numbers follow the diff against the base ref', () => {
  const dir = createFixture();
  try {
    assert.deepEqual(changedLineNumbers(dir, 'main', PROBE), [4, 5, 6, 7, 8, 9]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('changed-line guard passes when every changed executable line and branch is covered', () => {
  const dir = createFixture();
  try {
    writeReport(dir, COVERED_LINES);
    const result = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(result.ok, true);
    assert.match(result.summary, /checked 6 changed executable line\(s\) across 1 critical backend source/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('changed-line guard fails on an uncovered changed line and on a missed branch on a changed line', () => {
  const dir = createFixture();
  try {
    writeReport(dir, { ...COVERED_LINES, 8: { mi: 2, ci: 0 } });
    const uncoveredLine = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(uncoveredLine.ok, false);
    assert.match(uncoveredLine.detail, /Probe\.java:8: changed line is not covered/);

    writeReport(dir, { ...COVERED_LINES, 5: { ci: 1, mb: 1, cb: 1 } });
    const missedBranch = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(missedBranch.ok, false);
    assert.match(missedBranch.detail, /Probe\.java:5: changed line has 1 uncovered branch\(es\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('changed-line guard ignores changed lines without executable coverage and fails closed on missing or stale reports', () => {
  const dir = createFixture();
  try {
    writeReport(dir, { 4: { ci: 1 }, 5: { ci: 1, cb: 2 } });
    const commentsOnly = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(commentsOnly.ok, true);
    assert.match(commentsOnly.summary, /checked 2 changed executable line\(s\)/);

    const reportPath = path.join(dir, REPORT_PATH);
    const past = new Date(Date.now() - 60_000);
    utimesSync(reportPath, past, past);
    const stale = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(stale.ok, false);
    assert.match(stale.detail, /older than changed backend source/);

    rmSync(reportPath);
    const missing = checkBackendChangedLineCoverageLocal({ repositoryRoot: dir, baseRef: 'main' });
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /local JaCoCo report is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('changed-line guard skips when no critical backend source changed', () => {
  const dir = createFixture();
  try {
    const result = checkBackendChangedLineCoverageLocal({
      repositoryRoot: dir,
      changedFiles: ['backend/src/test/java/com/easysubway/transit/domain/ProbeTest.java'],
    });
    assert.equal(result.ok, true);
    assert.match(result.summary, /no changed critical backend Java sources/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseJacocoLineCoverage keeps line-level counters', () => {
  const coverage = parseJacocoLineCoverage(buildReport({ 6: { ci: 1, mb: 1, cb: 1 } }));
  assert.deepEqual(coverage.get('com/easysubway/transit/domain/Probe.java').get(6), {
    mi: 0, ci: 1, mb: 1, cb: 1,
  });
});

test('parseJacocoLineCoverage does not let a self-closing sourcefile swallow the next sourcefile', () => {
  const report = buildReport({ 6: { ci: 1 } }).replace(
    '<sourcefile name="Probe.java">',
    '<sourcefile name="Empty.java"/><sourcefile name="Probe.java">',
  );
  const coverage = parseJacocoLineCoverage(report);
  assert.deepEqual(coverage.get('com/easysubway/transit/domain/Empty.java'), new Map());
  assert.deepEqual(coverage.get('com/easysubway/transit/domain/Probe.java').get(6), {
    mi: 0, ci: 1, mb: 0, cb: 0,
  });
});
