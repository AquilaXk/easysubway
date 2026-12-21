import { readFileSync, statSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { codepointCompare } from '../../lib/codepoint-compare.mjs';
import { tokenizeJs } from './js-tokenizer.mjs';

const MAX_WORKFLOW_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MAX_PATH_PATTERNS = 500;
const MAX_CLOSURE_FILES = 10_000;
const JS_MODULE_PATTERN = /\.(?:mjs|cjs|js)$/u;
const UNSUPPORTED_GLOB_CHAR_PATTERN = /[!{}\[\]]/u;

// Files/directories explicitly audited as non-data-ci-exclusive or external-fixture paths:
// - tools/ci/guard-anti-cheat.mjs runs unconditionally in ci.yml (Release Gate Consistency) without path filters.
// - tools/ci/stage-local-mobile-fixture.mjs reads apps/mobile inside .external/mobile (pinned external fixture).
// - tools/ci/run-affected-tests.mjs maps backend/tools only for its unit test target verify-egovframe-local-maven-mirror.*.
const AUDITED_NON_DATA_SCAN_ROOTS = new Map([
  [
    'tools/ci/guard-anti-cheat.mjs',
    new Set([
      'apps/mobile/lib',
      'apps/mobile/test',
      'backend/src/main/java',
      'backend/src/test/java',
      'backend/tools',
      'infra/homeserver/k3s',
    ]),
  ],
  ['tools/ci/stage-local-mobile-fixture.mjs', new Set(['apps/mobile'])],
  ['tools/ci/run-affected-tests.mjs', new Set(['backend/tools'])],
]);

// Tracked file names used strictly as in-memory synthetic fixture strings or guard allowlist metadata (no filesystem reads).
const AUDITED_SYNTHETIC_FILE_LITERALS = new Map([
  ['tools/ci/automation-pr-policy.test.mjs', new Set(['README.md'])],
  ['tools/ci/refresh-stage-contracts.test.mjs', new Set(['README.md'])],
  ['tools/ci/lib/data-ci-paths-coverage.mjs', new Set(['README.md'])],
]);

function addIssue(issues, code, path, detail) {
  issues.push({ code, path, detail });
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function extractTriggerPaths(onSection, triggerName) {
  const lines = onSection.split('\n');
  const triggerHeader = `  ${triggerName}:`;
  const triggerIndex = lines.findIndex((line) => line.trimEnd() === triggerHeader);
  if (triggerIndex === -1) return null;

  let triggerEnd = lines.length;
  for (let i = triggerIndex + 1; i < lines.length; i += 1) {
    if (/^  [A-Za-z0-9_-]+:/u.test(lines[i])) {
      triggerEnd = i;
      break;
    }
  }

  const pathsIndex = lines.findIndex(
    (line, idx) => idx > triggerIndex && idx < triggerEnd && /^    paths:\s*$/u.test(line),
  );
  if (pathsIndex === -1) return null;

  const patterns = [];
  for (let i = pathsIndex + 1; i < triggerEnd; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (/^    [A-Za-z0-9_-]+:/u.test(line)) break;
    const itemMatch = /^      -\s+(.+)$/u.exec(line);
    if (!itemMatch) {
      throw new Error(`malformed ${triggerName}.paths entry: ${line.trim()}`);
    }
    patterns.push(unquoteYamlScalar(itemMatch[1]));
  }
  return patterns;
}

export function parseWorkflowTriggerPaths(workflowSource) {
  if (typeof workflowSource !== 'string') {
    throw new TypeError('workflowSource must be a string');
  }
  if (Buffer.byteLength(workflowSource, 'utf8') > MAX_WORKFLOW_BYTES) {
    throw new Error(`workflow exceeds max size (${MAX_WORKFLOW_BYTES} bytes)`);
  }
  const stripped = workflowSource.replace(/^[ \t]*#.*$/gmu, '');
  const onMatch = /^on:\s*$/mu.exec(stripped);
  if (!onMatch) {
    throw new Error('workflow is missing top-level on: section');
  }
  const afterOn = stripped.slice(onMatch.index + onMatch[0].length);
  const nextTopLevel = /\n[A-Za-z0-9_-]+:/u.exec(afterOn);
  const onSection = nextTopLevel ? afterOn.slice(0, nextTopLevel.index) : afterOn;

  return {
    pullRequestPaths: extractTriggerPaths(onSection, 'pull_request'),
    pushPaths: extractTriggerPaths(onSection, 'push'),
  };
}

export function compileGithubPathPattern(pattern) {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    throw new Error(`invalid path filter pattern: ${String(pattern)}`);
  }
  if (
    pattern.startsWith('/') ||
    pattern.includes('\\') ||
    pattern.split('/').includes('..') ||
    UNSUPPORTED_GLOB_CHAR_PATTERN.test(pattern)
  ) {
    throw new Error(`unsupported or unsafe path filter pattern: ${pattern}`);
  }

  let source = '^';
  for (let i = 0; i < pattern.length; ) {
    if (pattern.startsWith('/**/', i)) {
      source += '(?:/.*)?/';
      i += 4;
    } else if (pattern.startsWith('/**', i) && i + 3 === pattern.length) {
      source += '/.*';
      i += 3;
    } else if (pattern.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 3;
    } else if (pattern.startsWith('**', i)) {
      source += '.*';
      i += 2;
    } else if (pattern[i] === '*') {
      source += '[^/]*';
      i += 1;
    } else if (pattern[i] === '?') {
      source += '[^/]';
      i += 1;
    } else {
      source += pattern[i].replace(/[.+^${}()|[\]\\]/gu, '\\$&');
      i += 1;
    }
  }
  source += '$';
  return new RegExp(source, 'u');
}

function unquoteJsStringToken(raw) {
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1);
  }
  if (raw.endsWith('`')) {
    return raw.slice(0, -1);
  }
  return raw;
}

function normalizeCandidateRepoPath(raw) {
  if (!raw || /[\r\n\t ]/u.test(raw)) return null;
  let cleaned = raw;
  if (cleaned.startsWith('./')) cleaned = cleaned.slice(2);
  if (cleaned.endsWith('/')) cleaned = cleaned.slice(0, -1);
  if (!cleaned || cleaned.startsWith('/') || cleaned.includes('\\') || cleaned.includes('..')) {
    return null;
  }
  return cleaned;
}

function extractWorkflowDirectTrackedFiles(workflowSource, trackedSet) {
  const stripped = workflowSource.replace(/^[ \t]*#.*$/gmu, '');
  const found = new Set();
  for (const match of stripped.matchAll(/(?:^|[\s"'=:])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)/gu)) {
    const candidate = normalizeCandidateRepoPath(match[1]);
    if (candidate && trackedSet.has(candidate)) {
      found.add(candidate);
    }
  }
  return found;
}

function readTrackedSource(repoRoot, file, sources) {
  if (sources && typeof sources[file] === 'string') {
    return sources[file];
  }
  if (!repoRoot) return null;
  const fullPath = resolve(repoRoot, file);
  const stat = statSync(fullPath);
  if (stat.size > MAX_SOURCE_BYTES) {
    throw new Error(`source file exceeds max size (${stat.size} > ${MAX_SOURCE_BYTES}): ${file}`);
  }
  return readFileSync(fullPath, 'utf8');
}

function extractRelativeModuleTargets(tokens, fromFile) {
  const dir = posix.dirname(fromFile);
  const targets = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.type !== 'id') continue;
    let specifier = null;
    if (tok.value === 'from' && tokens[i + 1]?.type === 'string') {
      specifier = unquoteJsStringToken(tokens[i + 1].value);
    } else if (tok.value === 'import') {
      if (tokens[i + 1]?.type === 'string') {
        specifier = unquoteJsStringToken(tokens[i + 1].value);
      } else if (
        tokens[i + 1]?.type === 'punct' &&
        tokens[i + 1].value === '(' &&
        tokens[i + 2]?.type === 'string'
      ) {
        specifier = unquoteJsStringToken(tokens[i + 2].value);
      }
    } else if (
      tok.value === 'URL' &&
      tokens[i + 1]?.type === 'punct' &&
      tokens[i + 1].value === '(' &&
      tokens[i + 2]?.type === 'string' &&
      tokens[i + 3]?.type === 'punct' &&
      tokens[i + 3].value === ',' &&
      tokens[i + 4]?.type === 'id' &&
      tokens[i + 4].value === 'import'
    ) {
      specifier = unquoteJsStringToken(tokens[i + 2].value);
    }
    if (specifier && (specifier.startsWith('./') || specifier.startsWith('../'))) {
      const normalized = posix.normalize(posix.join(dir, specifier));
      if (!normalized.startsWith('../') && normalized !== '..') {
        targets.push(normalized);
      }
    }
  }
  return targets;
}

function buildTrackedDirIndex(trackedSet) {
  const byDir = new Map();
  for (const file of trackedSet) {
    let dir = posix.dirname(file);
    while (dir && dir !== '.') {
      let bucket = byDir.get(dir);
      if (!bucket) {
        bucket = [];
        byDir.set(dir, bucket);
      }
      bucket.push(file);
      dir = posix.dirname(dir);
    }
  }
  return byDir;
}

function validateTriggerPatterns({ workflowFile, pullRequestPaths, pushPaths, issues }) {
  if (!Array.isArray(pullRequestPaths) || pullRequestPaths.length === 0) {
    addIssue(issues, 'DATA_CI_PR_PATHS_MISSING', workflowFile, 'pull_request.paths must be non-empty');
  }
  if (!Array.isArray(pushPaths) || pushPaths.length === 0) {
    addIssue(issues, 'DATA_CI_PUSH_PATHS_MISSING', workflowFile, 'push.paths must be non-empty');
  }
  if (!Array.isArray(pullRequestPaths) || !Array.isArray(pushPaths)) {
    return null;
  }
  if (pullRequestPaths.length > MAX_PATH_PATTERNS || pushPaths.length > MAX_PATH_PATTERNS) {
    addIssue(
      issues,
      'DATA_CI_PATHS_LIMIT_EXCEEDED',
      workflowFile,
      `paths count exceeds ${MAX_PATH_PATTERNS}`,
    );
    return null;
  }

  for (const [label, list] of [
    ['pull_request.paths', pullRequestPaths],
    ['push.paths', pushPaths],
  ]) {
    const seen = new Set();
    for (const pattern of list) {
      if (seen.has(pattern)) {
        addIssue(issues, 'DATA_CI_DUPLICATE_PATH_PATTERN', workflowFile, `${label}: ${pattern}`);
      }
      seen.add(pattern);
    }
  }

  const identical =
    pullRequestPaths.length === pushPaths.length &&
    pullRequestPaths.every((pattern, index) => pattern === pushPaths[index]);
  if (!identical) {
    addIssue(
      issues,
      'DATA_CI_PATHS_PARITY_MISMATCH',
      workflowFile,
      `pull_request.paths (${pullRequestPaths.length}) and push.paths (${pushPaths.length}) must be identical`,
    );
  }

  const matchers = [];
  for (const pattern of pullRequestPaths) {
    try {
      matchers.push(compileGithubPathPattern(pattern));
    } catch (error) {
      addIssue(issues, 'DATA_CI_INVALID_PATH_PATTERN', workflowFile, error.message);
    }
  }
  return matchers.length === pullRequestPaths.length ? matchers : null;
}

export function validateDataCiPathsCoverage({
  repoRoot = null,
  workflowFile = '.github/workflows/data-ci.yml',
  workflowSource,
  manifest,
  trackedEntries,
  sources = {},
}) {
  const issues = [];
  let pullRequestPaths = null;
  let pushPaths = null;
  try {
    ({ pullRequestPaths, pushPaths } = parseWorkflowTriggerPaths(workflowSource));
  } catch (error) {
    addIssue(issues, 'DATA_CI_PATHS_PARSE_ERROR', workflowFile, error.message);
    return {
      ok: false,
      pullRequestPaths: [],
      pushPaths: [],
      closureCount: 0,
      scannedRoots: [],
      issues,
    };
  }

  const matchers = validateTriggerPatterns({
    workflowFile,
    pullRequestPaths,
    pushPaths,
    issues,
  });
  if (!matchers) {
    return {
      ok: false,
      pullRequestPaths: pullRequestPaths ?? [],
      pushPaths: pushPaths ?? [],
      closureCount: 0,
      scannedRoots: [],
      issues,
    };
  }

  const coveredCache = new Map();
  const isCovered = (repoPath) => {
    let result = coveredCache.get(repoPath);
    if (result === undefined) {
      result = matchers.some((matcher) => matcher.test(repoPath));
      coveredCache.set(repoPath, result);
    }
    return result;
  };
  const uncoveredByDirCache = new Map();
  const getUncoveredInDir = (dir) => {
    let uncovered = uncoveredByDirCache.get(dir);
    if (uncovered === undefined) {
      uncovered = (trackedFilesByDir.get(dir) ?? []).filter((entry) => !isCovered(entry));
      uncoveredByDirCache.set(dir, uncovered);
    }
    return uncovered;
  };

  const trackedSet = new Set(
    (trackedEntries ?? []).map((entry) => (typeof entry === 'string' ? entry : entry.path)),
  );
  const trackedFilesByDir = buildTrackedDirIndex(trackedSet);

  if (!isCovered(workflowFile)) {
    addIssue(issues, 'DATA_CI_WORKFLOW_SELF_UNCOVERED', workflowFile, 'workflow file is not matched by its own paths');
  }

  const requiredTests = (manifest?.tests ?? [])
    .filter((entry) => Array.isArray(entry.classes) && entry.classes.includes('required-pr'))
    .map((entry) => entry.path);
  const workflowDirectFiles = extractWorkflowDirectTrackedFiles(workflowSource, trackedSet);

  const closure = new Set();
  const queue = [];
  const enqueue = (file) => {
    if (closure.has(file)) return;
    if (closure.size >= MAX_CLOSURE_FILES) {
      throw new Error(`data-ci dependency closure exceeded ${MAX_CLOSURE_FILES} files`);
    }
    closure.add(file);
    queue.push(file);
  };

  for (const testPath of requiredTests) enqueue(testPath);
  for (const directFile of workflowDirectFiles) enqueue(directFile);

  const scannedRoots = new Set();
  const reportedScanRootIssues = new Set();
  const reportedLiteralIssues = new Set();

  while (queue.length > 0) {
    const file = queue.pop();
    if (!JS_MODULE_PATTERN.test(file)) continue;
    const text = readTrackedSource(repoRoot, file, sources);
    if (typeof text !== 'string') continue;
    const tokens = tokenizeJs(text);
    for (const target of extractRelativeModuleTargets(tokens, file)) {
      if (trackedSet.has(target)) enqueue(target);
    }

    const performsDirScan = tokens.some(
      (tok) => tok.type === 'id' && (tok.value === 'readdirSync' || tok.value === 'readdir'),
    );
    const allowedScanRoots = AUDITED_NON_DATA_SCAN_ROOTS.get(file);
    const allowedLiterals = AUDITED_SYNTHETIC_FILE_LITERALS.get(file);
    const isUnconditionalCiOwned = file === 'tools/ci/guard-anti-cheat.mjs';

    for (const tok of tokens) {
      if (tok.type !== 'string') continue;
      const candidate = normalizeCandidateRepoPath(unquoteJsStringToken(tok.value));
      if (!candidate) continue;

      if (performsDirScan && trackedFilesByDir.has(candidate) && !allowedScanRoots?.has(candidate)) {
        scannedRoots.add(candidate);
        const dirKey = `${file}::${candidate}`;
        if (!reportedScanRootIssues.has(dirKey)) {
          const uncoveredInDir = getUncoveredInDir(candidate);
          if (uncoveredInDir.length > 0) {
            reportedScanRootIssues.add(dirKey);
            const sample = uncoveredInDir.slice(0, 3).join(', ');
            addIssue(
              issues,
              'DATA_CI_SCAN_ROOT_UNCOVERED',
              candidate,
              `scanned by ${file} (${uncoveredInDir.length} tracked file(s) uncovered, e.g. ${sample})`,
            );
          }
        }
      }

      if (!isUnconditionalCiOwned && trackedSet.has(candidate) && !allowedLiterals?.has(candidate)) {
        if (!isCovered(candidate)) {
          const litKey = `${file}::${candidate}`;
          if (!reportedLiteralIssues.has(litKey)) {
            reportedLiteralIssues.add(litKey);
            addIssue(
              issues,
              'DATA_CI_LITERAL_FILE_UNCOVERED',
              candidate,
              `referenced by ${file} but outside data-ci.yml paths`,
            );
          }
        }
      }
    }
  }

  for (const file of [...closure].sort(codepointCompare)) {
    if (!isCovered(file)) {
      addIssue(
        issues,
        'DATA_CI_CLOSURE_FILE_UNCOVERED',
        file,
        'required-pr test, workflow input, or transitive import is outside data-ci.yml paths',
      );
    }
  }

  issues.sort((a, b) =>
    a.code.localeCompare(b.code) || a.path.localeCompare(b.path) || a.detail.localeCompare(b.detail),
  );

  return {
    ok: issues.length === 0,
    pullRequestPaths,
    pushPaths,
    closureCount: closure.size,
    scannedRoots: [...scannedRoots].sort(codepointCompare),
    issues,
  };
}
