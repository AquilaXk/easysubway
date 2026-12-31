#!/usr/bin/env node
// Fast local pre-check for changed critical backend Java lines.
// The full local guard (backend-coverage-local-guard.mjs) needs a complete JaCoCo
// report, so it cannot be used after a targeted test run. This guard parses the
// diff against the base ref and fails when a changed executable line or a branch
// on that line is still uncovered in the local JaCoCo XML.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseCanonicalJson, validatePolicy } from './backend-coverage-gate.mjs';
import { isBackendTestSource, isCriticalBackendSource } from './backend-coverage-local-guard.mjs';
import { codepointCompare } from '../lib/codepoint-compare.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const POLICY_PATH = 'backend/quality/jacoco-coverage-policy.json';
const REPORT_PATH = 'backend/build/reports/jacoco/test/jacocoTestReport.xml';
const SOURCE_PREFIX = 'backend/src/main/java/';
const REMEDIATION = 'Run the affected backend test class with jacocoTestReport (JAVA_HOME set to Temurin 21) so the changed lines and branches are covered in the local report, then retry.';
const GIT_EXECUTABLE = '/usr/bin/git';

function runGit(repositoryRoot, args) {
  return execFileSync(GIT_EXECUTABLE, ['-C', repositoryRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function linesOf(output) {
  return output.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
}

export function collectChangedFiles(repositoryRoot, baseRef = 'origin/main') {
  const files = new Set();
  for (const file of linesOf(runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'diff', '--name-only', `${baseRef}...HEAD`]))) {
    files.add(file);
  }
  for (const file of linesOf(runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'diff', '--name-only', 'HEAD']))) {
    files.add(file);
  }
  for (const file of linesOf(runGit(repositoryRoot, ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard']))) {
    files.add(file);
  }
  return [...files].sort(codepointCompare);
}

export function changedLineNumbers(repositoryRoot, baseRef, relPath) {
  const added = new Set();
  for (const range of [`${baseRef}...HEAD`, 'HEAD']) {
    const diff = runGit(repositoryRoot, ['diff', '-U0', '--no-color', '--no-ext-diff', range, '--', relPath]);
    let newLine = 0;
    for (const line of diff.split('\n')) {
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/u.exec(line);
      if (hunk) {
        newLine = Number.parseInt(hunk[1], 10);
        continue;
      }
      if (newLine === 0) continue;
      if (line.startsWith('+') && !line.startsWith('+++')) {
        added.add(newLine);
        newLine += 1;
      } else if (line.startsWith(' ')) {
        newLine += 1;
      }
    }
  }
  return [...added].sort((left, right) => left - right);
}

export function parseJacocoLineCoverage(xml) {
  if (!xml.includes('<report')) throw new Error('JaCoCo XML is missing the report root');
  const coverage = new Map();
  for (const packageMatch of xml.matchAll(/<package\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/package>/gu)) {
    const packageName = packageMatch[1];
    for (const sourceMatch of packageMatch[2].matchAll(/<sourcefile\b[^>]*\bname="([^"]+)"[^>]*?(\/>|>([\s\S]*?)<\/sourcefile>)/gu)) {
      const lines = new Map();
      for (const lineMatch of (sourceMatch[3] ?? '').matchAll(/<line\b([^>]*)\/>/gu)) {
        const attributes = new Map();
        for (const attribute of lineMatch[1].matchAll(/(\w+)="(\d+)"/gu)) attributes.set(attribute[1], Number(attribute[2]));
        if (!attributes.has('nr')) throw new Error('JaCoCo line is missing nr');
        lines.set(attributes.get('nr'), {
          mi: attributes.get('mi') ?? 0,
          ci: attributes.get('ci') ?? 0,
          mb: attributes.get('mb') ?? 0,
          cb: attributes.get('cb') ?? 0,
        });
      }
      coverage.set(`${packageName}/${sourceMatch[1]}`, lines);
    }
  }
  return coverage;
}

const sourceKey = (relPath) => {
  const local = relPath.slice(SOURCE_PREFIX.length);
  const packagePath = path.posix.dirname(local);
  return `${packagePath}/${path.posix.basename(local)}`;
};

export function checkBackendChangedLineCoverageLocal({
  repositoryRoot = REPOSITORY_ROOT,
  baseRef = 'origin/main',
  changedFiles = null,
} = {}) {
  const root = path.resolve(repositoryRoot);
  const policyPath = path.join(root, POLICY_PATH);
  if (!existsSync(policyPath)) {
    return { ok: false, detail: `backend critical coverage policy is missing (${POLICY_PATH})` };
  }
  let policy;
  try {
    policy = parseCanonicalJson(readFileSync(policyPath), 'backend coverage policy');
    validatePolicy(policy);
  } catch (error) {
    return { ok: false, detail: `backend critical coverage policy rejected: ${error.message}` };
  }
  let candidates;
  try {
    candidates = changedFiles ?? collectChangedFiles(root, baseRef);
  } catch (error) {
    return { ok: false, detail: `unable to collect changed files against ${baseRef}: ${error.message}` };
  }
  const critical = candidates.filter((file) => isCriticalBackendSource(file, policy));
  if (critical.length === 0) {
    return { ok: true, summary: 'no changed critical backend Java sources' };
  }
  const reportPath = path.join(root, REPORT_PATH);
  if (!existsSync(reportPath)) {
    return {
      ok: false,
      detail: [
        `changed critical backend Java source(s): ${critical.join(', ')}`,
        `local JaCoCo report is missing (${REPORT_PATH}).`,
        REMEDIATION,
      ].join('\n'),
    };
  }
  const reportStat = statSync(reportPath);
  const stale = [...critical, ...candidates.filter(isBackendTestSource)].filter((file) => {
    const filePath = path.join(root, file);
    return existsSync(filePath) && statSync(filePath).mtimeMs > reportStat.mtimeMs;
  });
  if (stale.length > 0) {
    return {
      ok: false,
      detail: [
        `local JaCoCo report is older than changed backend source(s): ${stale.join(', ')}`,
        REMEDIATION,
      ].join('\n'),
    };
  }
  let coverage;
  try {
    coverage = parseJacocoLineCoverage(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    return { ok: false, detail: `local JaCoCo report is invalid: ${error.message}` };
  }
  const violations = [];
  let checkedExecutableLines = 0;
  for (const file of critical) {
    const lines = coverage.get(sourceKey(file));
    if (!lines) {
      violations.push(`${file}: missing from local JaCoCo report`);
      continue;
    }
    for (const lineNumber of changedLineNumbers(root, baseRef, file)) {
      const line = lines.get(lineNumber);
      if (!line) continue;
      checkedExecutableLines += 1;
      if (line.ci === 0 && line.mi > 0) violations.push(`${file}:${lineNumber}: changed line is not covered`);
      if (line.mb > 0) violations.push(`${file}:${lineNumber}: changed line has ${line.mb} uncovered branch(es)`);
    }
  }
  if (violations.length > 0) {
    return {
      ok: false,
      detail: [
        'changed critical backend lines are not fully covered in the local JaCoCo report:',
        ...violations.map((violation) => `  ${violation}`),
        REMEDIATION,
      ].join('\n'),
    };
  }
  return {
    ok: true,
    summary: `checked ${checkedExecutableLines} changed executable line(s) across ${critical.length} critical backend source(s)`,
  };
}

function parseArgs(argv) {
  if (argv.length === 0) return {};
  if (argv.length === 2 && argv[0] === '--base' && argv[1].trim()) return { baseRef: argv[1].trim() };
  throw new Error('usage: backend-changed-line-coverage-guard.mjs [--base <git-ref>]');
}

export function runCli(argv = process.argv.slice(2), { repositoryRoot = REPOSITORY_ROOT } = {}) {
  try {
    const result = checkBackendChangedLineCoverageLocal({ repositoryRoot, ...parseArgs(argv) });
    if (!result.ok) {
      process.stderr.write(`backend-changed-line-coverage-guard: ${result.detail}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    process.stderr.write(`backend-changed-line-coverage-guard: ${error?.message ?? 'unknown failure'}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = runCli();
}
