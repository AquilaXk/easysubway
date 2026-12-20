#!/usr/bin/env node
// Backend CI Gradle 의존성 캐시 워밍 전용 실행기.
// 컴파일·테스트·정적분석 게이트는 실행하지 않고 잠긴 configuration 해결(resolveBackendCiDependencies)만 수행한다.
// 외부 Maven 레지스트리의 일시적 HTTP 429/5xx·전송 오류에 한해 제한된 백오프로 재시도하며,
// lockfile 불일치·404·인증 오류·스크립트 결함 등 비일시적 실패는 즉시 fail-closed로 종료한다.
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainModule } from '../lib/is-main-module.mjs';

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const PREFETCH_TASK = 'resolveBackendCiDependencies';
export const INIT_SCRIPT_RELATIVE_TO_BACKEND = '../tools/ci/gradle/backend-ci.init.gradle';
export const MAX_ATTEMPTS = 3;
export const BACKOFF_DELAYS_MS = Object.freeze([5_000, 15_000]);

const TRANSIENT_REGISTRY_PATTERNS = [
  /Received status code (?:429|502|503|504)\b/i,
  /\bToo Many Requests\b/i,
  /\b(?:Read timed out|Connect timed out|Connection reset|Connection refused)\b/i,
  /\b(?:SocketTimeoutException|ConnectException|UnknownHostException|NoRouteToHostException|SSLException)\b/i,
];

const NON_TRANSIENT_FAILURE_PATTERNS = [
  /Received status code (?:400|401|403|404)\b/i,
  /Dependency lock state (?:not found|out of date|has changed)/i,
  /Could not compile (?:build|initialization|settings) file/i,
  /Task ['"]?resolveBackendCiDependencies['"]? not found/i,
];

export function isTransientRegistryFailure(output) {
  if (typeof output !== 'string' || output.length === 0) return false;
  if (NON_TRANSIENT_FAILURE_PATTERNS.some((pattern) => pattern.test(output))) return false;
  return TRANSIENT_REGISTRY_PATTERNS.some((pattern) => pattern.test(output));
}

export function buildGradlePrefetchArgs() {
  return [
    '--init-script',
    INIT_SCRIPT_RELATIVE_TO_BACKEND,
    PREFETCH_TASK,
    '--no-daemon',
  ];
}

function defaultRunGradle({ cwd, args }) {
  const result = spawnSync('./gradlew', args, {
    cwd,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    signal: result.signal,
    stdout: typeof result.stdout === 'string' ? result.stdout : '',
    stderr: typeof result.stderr === 'string' ? result.stderr : '',
    error: result.error ? result.error.message : null,
  };
}

function defaultSleep(ms) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

export async function prefetchBackendDependencies({
  repositoryRoot = REPOSITORY_ROOT,
  maxAttempts = MAX_ATTEMPTS,
  backoffDelaysMs = BACKOFF_DELAYS_MS,
  runGradle = defaultRunGradle,
  sleep = defaultSleep,
  writeStdout = (text) => process.stdout.write(text),
  writeStderr = (text) => process.stderr.write(text),
} = {}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new Error('maxAttempts must be a positive integer');
  }
  if (!Array.isArray(backoffDelaysMs) || backoffDelaysMs.length < maxAttempts - 1) {
    throw new Error('backoffDelaysMs must provide a delay for every retry');
  }
  const cwd = resolve(repositoryRoot, 'backend');
  const args = buildGradlePrefetchArgs();

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const result = runGradle({ cwd, args, attempt });
    if (result.stdout) writeStdout(result.stdout);
    if (result.stderr) writeStderr(result.stderr);
    if (result.status === 0 && !result.signal && !result.error) {
      return { ok: true, attempts: attempt, exitCode: 0 };
    }

    const combined = `${result.stdout ?? ''}\n${result.stderr ?? ''}\n${result.error ?? ''}`;
    const transient = isTransientRegistryFailure(combined);
    const exitCode = typeof result.status === 'number' && result.status > 0 ? result.status : 1;
    if (!transient || attempt === maxAttempts) {
      const reason = transient
        ? `transient registry failure persisted after ${attempt}/${maxAttempts} attempts`
        : 'non-transient dependency resolution failure (fail-closed, no retry)';
      writeStderr(`[backend-gradle-prefetch] ${reason}\n`);
      return { ok: false, attempts: attempt, exitCode, transient };
    }

    const delayMs = backoffDelaysMs[attempt - 1];
    writeStderr(
      `[backend-gradle-prefetch] attempt ${attempt}/${maxAttempts} hit transient registry error; retrying in ${delayMs}ms\n`,
    );
    await sleep(delayMs);
  }
  return { ok: false, attempts: maxAttempts, exitCode: 1, transient: false };
}

if (isMainModule(import.meta.url)) {
  const outcome = await prefetchBackendDependencies();
  process.exitCode = outcome.ok ? 0 : outcome.exitCode;
}
