#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parseBaselineBytes,
  parseCanonicalJson,
  parseJacocoReport,
  validateBaseline,
  validatePolicy,
} from './backend-coverage-gate.mjs';
import { codepointCompare } from '../lib/codepoint-compare.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const POLICY_PATH = 'backend/quality/jacoco-coverage-policy.json';
const BASELINE_PATH = 'backend/quality/jacoco-coverage-baseline.json';
const GATE_SCRIPT_PATH = 'tools/ci/backend-coverage-gate.mjs';
const REPORT_PATH = 'backend/build/reports/jacoco/test/jacocoTestReport.xml';
const SOURCE_PREFIX = 'backend/src/main/java/com/easysubway/';
const TEST_SOURCE_PREFIX = 'backend/src/test/java/';
const REMEDIATION = 'Run the affected backend tests with jacocoTestReport (JAVA_HOME set to Temurin 21) and retry.';
const GIT_EXECUTABLE = '/usr/bin/git';

function runGit(repositoryRoot, args) {
  try {
    return {
      ok: true,
      stdout: execFileSync(GIT_EXECUTABLE, args, {
        cwd: repositoryRoot,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    };
  } catch (error) {
    return {
      ok: false,
      stdout: typeof error.stdout === 'string' ? error.stdout : '',
      stderr: typeof error.stderr === 'string' ? error.stderr : String(error.message ?? ''),
    };
  }
}

function linesOf(output) {
  return output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

function collectChangedFiles(repositoryRoot, baseRef = null) {
  const files = new Set();
  if (baseRef) {
    const explicit = runGit(repositoryRoot, [
      '-c', 'core.quotepath=false', 'diff', '--name-only', `${baseRef}...HEAD`,
    ]);
    if (!explicit.ok) {
      throw new Error(`unable to diff changed files against ${baseRef}: ${explicit.stderr.trim() || 'git diff failed'}`);
    }
    for (const file of linesOf(explicit.stdout)) files.add(file);
    const working = runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD']);
    if (working.ok) for (const file of linesOf(working.stdout)) files.add(file);
  } else {
    const staged = runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'diff', '--cached', '--name-only']);
    const stagedFiles = staged.ok ? linesOf(staged.stdout) : [];
    if (stagedFiles.length > 0) {
      for (const file of stagedFiles) files.add(file);
    } else {
      const head = runGit(repositoryRoot, ['rev-parse', '--verify', 'HEAD']);
      if (head.ok) {
        const working = runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD']);
        if (working.ok) for (const file of linesOf(working.stdout)) files.add(file);
      }
    }
  }
  const untracked = runGit(repositoryRoot, [
    '-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard',
  ]);
  if (untracked.ok) for (const file of linesOf(untracked.stdout)) files.add(file);
  return [...files].sort(codepointCompare);
}

export function isCriticalBackendSource(relPath, policy) {
  const normalized = relPath.replaceAll('\\', '/');
  if (!normalized.startsWith(SOURCE_PREFIX) || !normalized.endsWith('.java')) return false;
  const local = normalized.slice(SOURCE_PREFIX.length);
  return policy.scopeRules.some(({ prefixes }) => prefixes.some((prefix) => local.startsWith(prefix)));
}

export function isBackendTestSource(relPath) {
  const normalized = relPath.replaceAll('\\', '/');
  return normalized.startsWith(TEST_SOURCE_PREFIX) && normalized.endsWith('.java');
}

export function checkBackendCoverageBaselineSync({ repositoryRoot = REPOSITORY_ROOT } = {}) {
  const root = path.resolve(repositoryRoot);
  const baselinePath = path.join(root, BASELINE_PATH);
  const gatePath = path.join(root, GATE_SCRIPT_PATH);
  if (!existsSync(baselinePath) || !existsSync(gatePath)) {
    return {
      ok: false,
      detail: `backend coverage baseline or gate script is missing (${BASELINE_PATH}, ${GATE_SCRIPT_PATH})`,
    };
  }
  const actualSha = createHash('sha256').update(readFileSync(baselinePath)).digest('hex');
  const gateSource = readFileSync(gatePath, 'utf8');
  const match = /^const BASELINE_SHA256 = '([a-f0-9]{64})';$/mu.exec(gateSource);
  if (!match) {
    return { ok: false, detail: `${GATE_SCRIPT_PATH} is missing pinned BASELINE_SHA256 constant` };
  }
  if (match[1] !== actualSha) {
    return {
      ok: false,
      detail: `${GATE_SCRIPT_PATH} BASELINE_SHA256 (${match[1]}) does not match ${BASELINE_PATH} (${actualSha})`,
    };
  }
  return { ok: true, summary: `baseline SHA-256 synced (${actualSha.slice(0, 12)})` };
}

export function checkBackendCriticalCoverageLocal({
  repositoryRoot = REPOSITORY_ROOT,
  changedFiles = null,
  baseRef = null,
} = {}) {
  const root = path.resolve(repositoryRoot);
  const policyPath = path.join(root, POLICY_PATH);
  const baselinePath = path.join(root, BASELINE_PATH);
  if (!existsSync(policyPath) || !existsSync(baselinePath)) {
    return { ok: false, detail: `backend critical coverage policy or baseline is missing (${POLICY_PATH}, ${BASELINE_PATH})` };
  }
  let policy;
  let baseline;
  try {
    policy = parseCanonicalJson(readFileSync(policyPath), 'backend coverage policy');
    validatePolicy(policy);
    baseline = parseBaselineBytes(readFileSync(baselinePath));
    validateBaseline(baseline, policy);
  } catch (error) {
    return { ok: false, detail: `backend critical coverage contract rejected pinned inputs: ${error.message}` };
  }
  const candidates = changedFiles ?? collectChangedFiles(root, baseRef);
  const critical = candidates.filter((file) => isCriticalBackendSource(file, policy));
  const changedTests = candidates.filter(isBackendTestSource);
  if (critical.length === 0 && changedTests.length === 0) {
    return { ok: true, summary: 'no changed critical backend Java sources' };
  }
  const baselineByPath = new Map(baseline.sources.map((source) => [source.path, source]));
  const unregisteredCritical = critical.filter((file) => !baselineByPath.has(file));
  const reportPath = path.join(root, REPORT_PATH);
  if (!existsSync(reportPath) || !statSync(reportPath).isFile()) {
    const changedLabel = critical.length > 0
      ? `changed critical backend Java source(s): ${critical.join(', ')}`
      : `changed backend test source(s): ${changedTests.join(', ')}`;
    return {
      ok: false,
      detail: [
        changedLabel,
        ...(unregisteredCritical.length > 0
          ? [`unregistered critical source(s) absent from ${BASELINE_PATH}: ${unregisteredCritical.join(', ')}`]
          : []),
        `local JaCoCo report is missing (${REPORT_PATH}).`,
        REMEDIATION,
      ].join('\n'),
    };
  }
  const reportStat = statSync(reportPath);
  const stale = [];
  for (const file of [...critical, ...changedTests]) {
    const sourcePath = path.join(root, file);
    if (!existsSync(sourcePath)) continue;
    if (statSync(sourcePath).mtimeMs > reportStat.mtimeMs) stale.push(file);
  }
  if (stale.length > 0) {
    const staleLabel = critical.length > 0
      ? 'changed critical backend source(s)'
      : 'changed backend test source(s)';
    return {
      ok: false,
      detail: [
        `local JaCoCo report is older than ${staleLabel}: ${stale.join(', ')}`,
        REMEDIATION,
      ].join('\n'),
    };
  }
  let report;
  try {
    report = parseJacocoReport(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    return { ok: false, detail: `local JaCoCo report is invalid: ${error.message}` };
  }
  const reportByKey = new Map(
    report.sources.map((source) => [`${source.packageName}/${source.sourceFileName}`, source]),
  );
  const regressions = [];
  const targets = changedTests.length > 0
    ? baseline.sources.filter(({ reportPresence }) => reportPresence === 'PRESENT').map(({ path: sourcePath }) => sourcePath)
    : critical;
  for (const file of targets) {
    const reviewed = baselineByPath.get(file);
    if (!reviewed) {
      regressions.push(`${file}: new or untracked critical source is absent from the reviewed baseline`);
      continue;
    }
    if (reviewed.reportPresence !== 'PRESENT') {
      regressions.push(`${file}: reviewed baseline source has no executable coverage row`);
      continue;
    }
    const current = reportByKey.get(`${reviewed.packageName}/${reviewed.sourceFileName}`);
    if (!current) {
      regressions.push(`${file}: missing from local JaCoCo report`);
      continue;
    }
    const reasons = [];
    if (current.line.missed > reviewed.line.missed) {
      reasons.push(`line missed ${current.line.missed} > baseline ${reviewed.line.missed}`);
    }
    if (
      reviewed.line.basisPoints !== null
      && (current.line.basisPoints === null || current.line.basisPoints < reviewed.line.basisPoints)
    ) {
      reasons.push(`line ratio ${current.line.basisPoints ?? 'null'} bp < baseline ${reviewed.line.basisPoints} bp`);
    }
    if (reviewed.branch.total === 0 && current.branch.total > 0) {
      reasons.push('branch coverage became newly measurable');
    } else {
      if (current.branch.missed > reviewed.branch.missed) {
        reasons.push(`branch missed ${current.branch.missed} > baseline ${reviewed.branch.missed}`);
      }
      if (
        reviewed.branch.basisPoints !== null
        && (current.branch.basisPoints === null || current.branch.basisPoints < reviewed.branch.basisPoints)
      ) {
        reasons.push(`branch ratio ${current.branch.basisPoints ?? 'null'} bp < baseline ${reviewed.branch.basisPoints} bp`);
      }
    }
    if (reasons.length > 0) regressions.push(`${file}: ${reasons.join(', ')}`);
  }
  if (regressions.length > 0) {
    return {
      ok: false,
      detail: [
        'local critical backend coverage regressed against the reviewed baseline:',
        ...regressions.map((line) => `  ${line}`),
        REMEDIATION,
      ].join('\n'),
    };
  }
  return {
    ok: true,
    summary: changedTests.length > 0
      ? `checked ${targets.length} baseline critical backend source(s) after backend test changes against the reviewed baseline`
      : `checked ${critical.length} changed critical backend source(s) against the reviewed baseline`,
  };
}

function parseArgs(argv) {
  if (argv.length === 0) return {};
  if (argv.length === 2 && argv[0] === '--base' && argv[1].trim()) return { baseRef: argv[1].trim() };
  throw new Error('usage: backend-coverage-local-guard.mjs [--base <git-ref>]');
}

export function runCli(argv = process.argv.slice(2), { repositoryRoot = REPOSITORY_ROOT } = {}) {
  try {
    const result = checkBackendCriticalCoverageLocal({ repositoryRoot, ...parseArgs(argv) });
    if (!result.ok) {
      process.stderr.write(`backend-coverage-local-guard: ${result.detail}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    process.stderr.write(`backend-coverage-local-guard: ${error?.message ?? 'unknown failure'}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = runCli();
}
