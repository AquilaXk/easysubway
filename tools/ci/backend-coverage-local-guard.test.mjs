import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkBackendCriticalCoverageLocal,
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
