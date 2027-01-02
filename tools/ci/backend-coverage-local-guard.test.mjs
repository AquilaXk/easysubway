import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkBackendCoverageBaselineSync,
  checkBackendCriticalCoverageLocal,
  isBackendTestSource,
  isCriticalBackendSource,
  runCli,
} from './backend-coverage-local-guard.mjs';
import { parseCanonicalJson } from './backend-coverage-gate.mjs';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const REPORT_PATH = 'backend/build/reports/jacoco/test/jacocoTestReport.xml';
const HEALTH_STATUS = 'backend/src/main/java/com/easysubway/health/domain/HealthStatus.java';
const REALTIME_PROVIDER = 'backend/src/main/java/com/easysubway/realtime/application/RealtimeProvider.java';

function buildReport(sourceFileName, { missedLines, coveredLines, branchMissed = 0, branchCovered = 0 }) {
  const lines = [];
  let lineNumber = 1;
  for (let index = 0; index < missedLines; index += 1) {
    lines.push(`<line nr="${lineNumber}" mi="1" ci="0" mb="${index === 0 ? branchMissed : 0}" cb="${index === 0 ? branchCovered : 0}"/>`);
    lineNumber += 1;
  }
  for (let index = 0; index < coveredLines; index += 1) {
    lines.push(`<line nr="${lineNumber}" mi="0" ci="1" mb="0" cb="0"/>`);
    lineNumber += 1;
  }
  const lineCounter = `<counter type="LINE" missed="${missedLines}" covered="${coveredLines}"/>`;
  const branchCounter = branchMissed + branchCovered > 0
    ? `<counter type="BRANCH" missed="${branchMissed}" covered="${branchCovered}"/>`
    : '';
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd">',
    '<report name="fixture">',
    '<package name="com/easysubway/health/domain">',
    `<sourcefile name="${sourceFileName}">`,
    ...lines,
    lineCounter,
    branchCounter,
    '</sourcefile>',
    lineCounter,
    branchCounter,
    '</package>',
    lineCounter,
    branchCounter,
    '</report>',
    '',
  ].join('');
}

function buildBaselineMatchingReport(mutate = (source) => source) {
  const baseline = JSON.parse(
    readFileSync(path.join(repositoryRoot, 'backend/quality/jacoco-coverage-baseline.json'), 'utf8'),
  );
  const packages = new Map();
  const lineTotals = { missed: 0, covered: 0 };
  const branchTotals = { missed: 0, covered: 0 };
  for (const rawSource of baseline.sources) {
    if (rawSource.reportPresence !== 'PRESENT') continue;
    const source = mutate(rawSource);
    const packageName = source.packageName.replaceAll('.', '/');
    if (!packages.has(packageName)) packages.set(packageName, []);
    packages.get(packageName).push(source);
    lineTotals.missed += source.line.missed;
    lineTotals.covered += source.line.covered;
    branchTotals.missed += source.branch.missed;
    branchTotals.covered += source.branch.covered;
  }
  const lines = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<!DOCTYPE report PUBLIC "-//JACOCO//DTD Report 1.1//EN" "report.dtd">',
    '<report name="fixture">',
  ];
  for (const [packageName, sources] of packages) {
    lines.push(`<package name="${packageName}">`);
    const packageLine = { missed: 0, covered: 0 };
    const packageBranch = { missed: 0, covered: 0 };
    for (const source of sources) {
      const missed = source.line.missed;
      const covered = source.line.covered;
      packageLine.missed += missed;
      packageLine.covered += covered;
      packageBranch.missed += source.branch.missed;
      packageBranch.covered += source.branch.covered;
      lines.push(`<sourcefile name="${source.sourceFileName}">`);
      let nr = 1;
      let branchRemaining = source.branch.missed > 0 || source.branch.covered > 0;
      for (let index = 0; index < missed; index += 1) {
        const mb = branchRemaining ? source.branch.missed : 0;
        const cb = branchRemaining ? source.branch.covered : 0;
        branchRemaining = false;
        lines.push(`<line nr="${nr}" mi="1" ci="0" mb="${mb}" cb="${cb}"/>`);
        nr += 1;
      }
      for (let index = 0; index < covered; index += 1) {
        const mb = branchRemaining ? source.branch.missed : 0;
        const cb = branchRemaining ? source.branch.covered : 0;
        branchRemaining = false;
        lines.push(`<line nr="${nr}" mi="0" ci="1" mb="${mb}" cb="${cb}"/>`);
        nr += 1;
      }
      if (missed + covered > 0) lines.push(`<counter type="LINE" missed="${missed}" covered="${covered}"/>`);
      if (source.branch.missed + source.branch.covered > 0) {
        lines.push(`<counter type="BRANCH" missed="${source.branch.missed}" covered="${source.branch.covered}"/>`);
      }
      lines.push('</sourcefile>');
    }
    if (packageLine.missed + packageLine.covered > 0) {
      lines.push(`<counter type="LINE" missed="${packageLine.missed}" covered="${packageLine.covered}"/>`);
    }
    if (packageBranch.missed + packageBranch.covered > 0) {
      lines.push(`<counter type="BRANCH" missed="${packageBranch.missed}" covered="${packageBranch.covered}"/>`);
    }
    lines.push('</package>');
  }
  if (lineTotals.missed + lineTotals.covered > 0) {
    lines.push(`<counter type="LINE" missed="${lineTotals.missed}" covered="${lineTotals.covered}"/>`);
  }
  if (branchTotals.missed + branchTotals.covered > 0) {
    lines.push(`<counter type="BRANCH" missed="${branchTotals.missed}" covered="${branchTotals.covered}"/>`);
  }
  lines.push('</report>', '');
  return lines.join('\n');
}

function createFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'backend-coverage-local-guard-'));
  mkdirSync(path.join(dir, 'backend/quality'), { recursive: true });
  mkdirSync(path.join(dir, 'backend/build/reports/jacoco/test'), { recursive: true });
  mkdirSync(path.join(dir, 'backend/src/main/java/com/easysubway/health/domain'), { recursive: true });
  mkdirSync(path.join(dir, 'backend/src/main/java/com/easysubway/realtime/application'), { recursive: true });
  copyFileSync(
    path.join(repositoryRoot, 'backend/quality/jacoco-coverage-policy.json'),
    path.join(dir, 'backend/quality/jacoco-coverage-policy.json'),
  );
  copyFileSync(
    path.join(repositoryRoot, 'backend/quality/jacoco-coverage-baseline.json'),
    path.join(dir, 'backend/quality/jacoco-coverage-baseline.json'),
  );
  writeFileSync(path.join(dir, HEALTH_STATUS), 'package com.easysubway.health.domain;\npublic enum HealthStatus { UP }\n');
  writeFileSync(path.join(dir, REALTIME_PROVIDER), 'package com.easysubway.realtime.application;\npublic interface RealtimeProvider {}\n');
  writeFileSync(path.join(dir, REPORT_PATH), buildReport('HealthStatus.java', { missedLines: 1, coveredLines: 4 }));
  return dir;
}

test('critical backend source classification follows policy scope rules', () => {
  const policy = parseCanonicalJson(
    readFileSync(new URL('../../backend/quality/jacoco-coverage-policy.json', import.meta.url)),
    'policy',
  );
  assert.equal(isCriticalBackendSource(HEALTH_STATUS, policy), true);
  assert.equal(isCriticalBackendSource(REALTIME_PROVIDER, policy), true);
  assert.equal(isCriticalBackendSource('backend/src/main/java/com/easysubway/EasySubwayBackendApplication.java', policy), false);
  assert.equal(isCriticalBackendSource('backend/src/test/java/com/easysubway/health/domain/HealthStatusTest.java', policy), false);
  assert.equal(isBackendTestSource('backend/src/test/java/com/easysubway/health/domain/HealthStatusTest.java'), true);
  assert.equal(isBackendTestSource(HEALTH_STATUS), false);
});

test('local guard passes when no critical backend source changed', () => {
  const dir = createFixture();
  try {
    const result = checkBackendCriticalCoverageLocal({
      repositoryRoot: dir,
      changedFiles: ['backend/src/main/java/com/easysubway/EasySubwayBackendApplication.java'],
    });
    assert.equal(result.ok, true);
    assert.match(result.summary, /no changed critical backend Java sources/);
    assert.equal(runCli([], { repositoryRoot: dir }), 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local guard fails closed on missing or stale JaCoCo report', () => {
  const dir = createFixture();
  try {
    rmSync(path.join(dir, REPORT_PATH));
    const missing = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /local JaCoCo report is missing/);
    assert.match(missing.detail, /jacocoTestReport/);

    writeFileSync(path.join(dir, REPORT_PATH), buildReport('HealthStatus.java', { missedLines: 1, coveredLines: 4 }));
    const oldTime = new Date(Date.now() - 60_000);
    utimesSync(path.join(dir, REPORT_PATH), oldTime, oldTime);
    const stale = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(stale.ok, false);
    assert.match(stale.detail, /older than changed critical backend source/);
    assert.match(stale.detail, /HealthStatus\.java/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local guard detects line and branch ratchet regressions against the reviewed baseline', () => {
  const dir = createFixture();
  try {
    const fresh = new Date(Date.now() + 60_000);
    const passing = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(passing.ok, true);
    assert.match(passing.summary, /checked 1 changed critical backend source/);

    writeFileSync(path.join(dir, REPORT_PATH), buildReport('HealthStatus.java', { missedLines: 2, coveredLines: 4 }));
    utimesSync(path.join(dir, REPORT_PATH), fresh, fresh);
    const missedIncrease = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(missedIncrease.ok, false);
    assert.match(missedIncrease.detail, /line missed 2 > baseline 1/);

    writeFileSync(path.join(dir, REPORT_PATH), buildReport('HealthStatus.java', { missedLines: 1, coveredLines: 3 }));
    utimesSync(path.join(dir, REPORT_PATH), fresh, fresh);
    const ratioDrop = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(ratioDrop.ok, false);
    assert.match(ratioDrop.detail, /line ratio 7500 bp < baseline 8000 bp/);

    writeFileSync(path.join(dir, REPORT_PATH), buildReport('HealthStatus.java', { missedLines: 1, coveredLines: 4, branchMissed: 1, branchCovered: 0 }));
    utimesSync(path.join(dir, REPORT_PATH), fresh, fresh);
    const branchRegression = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [HEALTH_STATUS] });
    assert.equal(branchRegression.ok, false);
    assert.match(branchRegression.detail, /branch coverage became newly measurable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('backend test changes validate every reviewed baseline source against local coverage', () => {
  const dir = createFixture();
  const testPath = 'backend/src/test/java/com/easysubway/health/domain/HealthStatusTest.java';
  try {
    mkdirSync(path.dirname(path.join(dir, testPath)), { recursive: true });
    writeFileSync(path.join(dir, testPath), 'package com.easysubway.health.domain;\nclass HealthStatusTest {}\n');
    const past = new Date(Date.now() - 60_000);
    utimesSync(path.join(dir, testPath), past, past);
    const reportPath = path.join(dir, REPORT_PATH);
    writeFileSync(reportPath, buildBaselineMatchingReport());
    const fresh = new Date(Date.now() + 60_000);
    utimesSync(reportPath, fresh, fresh);

    const baseline = JSON.parse(
      readFileSync(path.join(dir, 'backend/quality/jacoco-coverage-baseline.json'), 'utf8'),
    );
    const presentSourceCount = baseline.sources.filter((source) => source.reportPresence === 'PRESENT').length;
    const passing = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [testPath] });
    assert.equal(passing.ok, true);
    assert.match(
      passing.summary,
      new RegExp(`checked ${presentSourceCount} baseline critical backend source\\(s\\) after backend test changes`),
    );

    writeFileSync(reportPath, buildBaselineMatchingReport((source) => source.sourceFileName === 'HealthStatus.java'
      ? {
        ...source,
        line: {
          ...source.line,
          missed: source.line.missed + 1,
          covered: Math.max(0, source.line.covered - 1),
          total: source.line.total - (source.line.covered > 0 ? 1 : 0),
        },
      }
      : source));
    utimesSync(reportPath, fresh, fresh);
    const regression = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [testPath] });
    assert.equal(regression.ok, false);
    assert.match(regression.detail, /HealthStatus\.java: line missed 2 > baseline 1/);

    rmSync(reportPath);
    const missing = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [testPath] });
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /changed backend test source\(s\): backend\/src\/test\/java/);
    assert.match(missing.detail, /local JaCoCo report is missing/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('local guard flags unregistered critical sources and baseline SHA-256 drift fail-closed', () => {
  const dir = createFixture();
  try {
    rmSync(path.join(dir, REPORT_PATH));
    const newSource = 'backend/src/main/java/com/easysubway/journey/bundle/NewUnregisteredSource.java';
    const unregistered = checkBackendCriticalCoverageLocal({ repositoryRoot: dir, changedFiles: [newSource] });
    assert.equal(unregistered.ok, false);
    assert.match(unregistered.detail, /unregistered critical source\(s\) absent from backend\/quality\/jacoco-coverage-baseline\.json/);
    assert.match(unregistered.detail, /NewUnregisteredSource\.java/);

    assert.equal(checkBackendCoverageBaselineSync({ repositoryRoot }).ok, true);

    mkdirSync(path.join(dir, 'tools/ci'), { recursive: true });
    writeFileSync(
      path.join(dir, 'tools/ci/backend-coverage-gate.mjs'),
      `const BASELINE_SHA256 = '${'0'.repeat(64)}';\n`,
    );
    const drifted = checkBackendCoverageBaselineSync({ repositoryRoot: dir });
    assert.equal(drifted.ok, false);
    assert.match(drifted.detail, /BASELINE_SHA256 .* does not match/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
