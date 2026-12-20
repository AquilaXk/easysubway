import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BACKOFF_DELAYS_MS,
  INIT_SCRIPT_RELATIVE_TO_BACKEND,
  MAX_ATTEMPTS,
  PREFETCH_TASK,
  buildGradlePrefetchArgs,
  isTransientRegistryFailure,
  prefetchBackendDependencies,
} from './backend-gradle-prefetch.mjs';

test('prefetch builds exact non-gate Gradle arguments using backend-ci.init.gradle', () => {
  assert.equal(PREFETCH_TASK, 'resolveBackendCiDependencies');
  assert.equal(MAX_ATTEMPTS, 3);
  assert.deepEqual(BACKOFF_DELAYS_MS, [5_000, 15_000]);
  assert.deepEqual(buildGradlePrefetchArgs(), [
    '--init-script',
    INIT_SCRIPT_RELATIVE_TO_BACKEND,
    'resolveBackendCiDependencies',
    '--no-daemon',
  ]);
  const joined = buildGradlePrefetchArgs().join(' ');
  assert.doesNotMatch(joined, /\b(?:test|spotbugsMain|check|bootJar)\b/);
});

test('transient registry classifier matches HTTP 429/5xx and transport errors while rejecting non-transient failures', () => {
  for (const transientLog of [
    "Could not GET 'https://repo.maven.apache.org/maven2/org/slf4j/slf4j-simple/2.0.18/slf4j-simple-2.0.18.pom'. Received status code 429 from server: Too Many Requests",
    'Repository MavenRepo is disabled due to earlier error below:\nReceived status code 503 from server: Service Unavailable',
    'Received status code 502 from server: Bad Gateway',
    'Received status code 504 from server: Gateway Timeout',
    'java.net.SocketTimeoutException: Read timed out',
    'java.net.ConnectException: Connection refused',
    'java.net.UnknownHostException: maven-central.storage-download.googleapis.com',
  ]) {
    assert.equal(isTransientRegistryFailure(transientLog), true, transientLog);
  }

  for (const nonTransientLog of [
    '',
    'Could not resolve com.example:missing:1.0.0.\nReceived status code 404 from server: Not Found',
    'Received status code 403 from server: Forbidden',
    "Did not resolve 'com.github.spotbugs:spotbugs:4.9.3' which is part of the dependency lock state",
    'Dependency lock state out of date for configuration :spotbugs',
    'Could not compile build file build.gradle',
    "Task 'resolveBackendCiDependencies' not found in root project 'backend'",
    'Received status code 404 from server: Not Found\nRead timed out',
  ]) {
    assert.equal(isTransientRegistryFailure(nonTransientLog), false, nonTransientLog);
  }
});

test('prefetch succeeds on first attempt without sleeping', async () => {
  const calls = [];
  const sleeps = [];
  const result = await prefetchBackendDependencies({
    repositoryRoot: '/repo',
    runGradle: (call) => {
      calls.push(call);
      return { status: 0, signal: null, stdout: 'BUILD SUCCESSFUL\n', stderr: '', error: null };
    },
    sleep: async (ms) => { sleeps.push(ms); },
    writeStdout: () => {},
    writeStderr: () => {},
  });
  assert.deepEqual(result, { ok: true, attempts: 1, exitCode: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cwd, '/repo/backend');
  assert.deepEqual(sleeps, []);
});

test('prefetch retries bounded backoff on HTTP 429 and recovers on a later attempt', async () => {
  const sleeps = [];
  const stderr = [];
  let attemptCount = 0;
  const result = await prefetchBackendDependencies({
    repositoryRoot: '/repo',
    runGradle: () => {
      attemptCount += 1;
      if (attemptCount < 3) {
        return {
          status: 1,
          signal: null,
          stdout: '',
          stderr: "Could not GET 'https://repo.maven.apache.org/maven2/org/slf4j/slf4j-simple/2.0.18/slf4j-simple-2.0.18.pom'. Received status code 429 from server: Too Many Requests\n",
          error: null,
        };
      }
      return { status: 0, signal: null, stdout: 'BUILD SUCCESSFUL\n', stderr: '', error: null };
    },
    sleep: async (ms) => { sleeps.push(ms); },
    writeStdout: () => {},
    writeStderr: (text) => { stderr.push(text); },
  });
  assert.deepEqual(result, { ok: true, attempts: 3, exitCode: 0 });
  assert.deepEqual(sleeps, [5_000, 15_000]);
  assert.match(stderr.join(''), /attempt 1\/3 hit transient registry error; retrying in 5000ms/);
  assert.match(stderr.join(''), /attempt 2\/3 hit transient registry error; retrying in 15000ms/);
});

test('prefetch fails closed after exhausting transient retry budget', async () => {
  const sleeps = [];
  const stderr = [];
  const result = await prefetchBackendDependencies({
    repositoryRoot: '/repo',
    runGradle: () => ({
      status: 2,
      signal: null,
      stdout: '',
      stderr: 'Received status code 429 from server: Too Many Requests\n',
      error: null,
    }),
    sleep: async (ms) => { sleeps.push(ms); },
    writeStdout: () => {},
    writeStderr: (text) => { stderr.push(text); },
  });
  assert.deepEqual(result, { ok: false, attempts: 3, exitCode: 2, transient: true });
  assert.deepEqual(sleeps, [5_000, 15_000]);
  assert.match(stderr.join(''), /persisted after 3\/3 attempts/);
});

test('prefetch fails closed immediately on non-transient lockfile or 404 errors without retrying', async () => {
  const sleeps = [];
  const stderr = [];
  let calls = 0;
  const result = await prefetchBackendDependencies({
    repositoryRoot: '/repo',
    runGradle: () => {
      calls += 1;
      return {
        status: 1,
        signal: null,
        stdout: '',
        stderr: "Did not resolve 'com.github.spotbugs:spotbugs:4.9.3' which is part of the dependency lock state\n",
        error: null,
      };
    },
    sleep: async (ms) => { sleeps.push(ms); },
    writeStdout: () => {},
    writeStderr: (text) => { stderr.push(text); },
  });
  assert.equal(calls, 1);
  assert.deepEqual(sleeps, []);
  assert.deepEqual(result, { ok: false, attempts: 1, exitCode: 1, transient: false });
  assert.match(stderr.join(''), /non-transient dependency resolution failure \(fail-closed, no retry\)/);
});
