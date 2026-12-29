import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { K6_OUTPUT_FILES, LOAD_WARMUP } from './journey-load-contract.mjs';
import { CLEAN_PHASE_P95_LIMIT_MS } from './journey-load-verdict.mjs';
import { jobBlock, stepNames, step, withoutComments } from './workflow-structure.mjs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const workflow = read('../../.github/workflows/journey-nightly.yml');
const job = jobBlock(workflow, 'load');
const initScript = read('./gradle/journey-load.init.gradle');
const runner = read('./journey-load-run.mjs');
const k6Script = read('./journey-load.k6.js');
const code = withoutComments(workflow);
const jobCode = withoutComments(job);
const SETUP_STEPS = ['Set up backend build environment'];

test('Backend #520 runs on a nightly schedule and manual dispatch only', () => {
  const triggers = /^on:\n([\s\S]*?)(?=^[a-z])/m.exec(code)[1];
  assert.match(triggers, /^  schedule:\n    - cron: "\d{1,2} \d{1,2} \* \* \*"\n/m);
  assert.equal((triggers.match(/cron:/g) || []).length, 1, 'exactly one nightly schedule');
  assert.match(triggers, /^  workflow_dispatch:\n/m);
  assert.deepEqual([...triggers.matchAll(/^  ([a-z_]+):/gm)].map(([, name]) => name), ['schedule', 'workflow_dispatch']);
  assert.match(job, /if: \$\{\{ github\.event_name == 'schedule' \|\| inputs\.target == 'all' \|\| inputs\.target == 'load' \}\}/);
});

test('Backend #520 uses a GitHub-hosted runner and never the production self-hosted runner', () => {
  assert.equal((jobCode.match(/^\s+runs-on: ubuntu-latest$/gm) || []).length, 1);
  assert.doesNotMatch(jobCode, /self-hosted|easysubway-production/);
  const timeout = Number(/^    timeout-minutes: (\d+)$/m.exec(jobCode)?.[1]);
  assert.ok(timeout > 0 && timeout <= 30, 'the job needs a bounded timeout');
});

test('Backend #520 is read-only: no secrets, no repository writes, and no production address', () => {
  assert.match(code, /^permissions:\n  contents: read\n/m);
  assert.match(jobCode, /^    permissions:\n      contents: read\n/m);
  assert.doesNotMatch(code, /: write\b/);
  assert.doesNotMatch(code, /\$\{\{\s*secrets\./);
  assert.doesNotMatch(code, /git (?:add|commit|push)|gh (?:pr|issue|api)\b|pull_request/);
  assert.doesNotMatch(jobCode, /aquilaxk\.site|--base-url/i, 'the load target is the local server the runner starts');
  assert.match(jobCode, /persist-credentials: false/);
});

test('Backend #520 is observational: a failing run is never hidden and a nightly run never queues behind itself', () => {
  assert.doesNotMatch(jobCode, /continue-on-error|\|\| true|\|\| :/);
  assert.match(workflow, /^concurrency:\n  group: journey-nightly\n  cancel-in-progress: false\n/m);
});

test('Backend #520 steps run in order from setup to k6 installation, the run and the upload', () => {
  assert.deepEqual(stepNames(job), ['Checkout', ...SETUP_STEPS, 'Set up k6', 'Run the load scenarios', 'Upload the load result']);
});

test('Backend #520 installs a pinned k6 through the pinned setup action', () => {
  const install = step(job, 'Set up k6');
  assert.match(install, /uses: grafana\/setup-k6-action@[0-9a-f]{40}\n/);
  assert.match(install, /k6-version: "\d+\.\d+\.\d+"/);
});

test('Backend #520 runs the scenarios through the tested runner with the staged contracts bundle', () => {
  const run = step(job, 'Run the load scenarios');
  assert.match(run, /node tools\/ci\/journey-load-run\.mjs --output-dir "\$\{RUNNER_TEMP\}\/journey-load"/);
  assert.match(run, /EASYSUBWAY_CONTRACTS_BUNDLE: \$\{\{ runner\.temp \}\}\/backend-contracts\.json/);
  assert.doesNotMatch(run, /--backend-dir|--base-url/);
});

test('Backend #520 uploads the result even when the run failed, with a bounded retention', () => {
  const upload = step(job, 'Upload the load result');
  assert.match(upload, /if: \$\{\{ !cancelled\(\) \}\}/);
  assert.match(upload, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/);
  assert.match(upload, /name: journey-load-\$\{\{ github\.sha \}\}/);
  assert.match(upload, /path: \$\{\{ runner\.temp \}\}\/journey-load\//);
  assert.match(upload, /retention-days: 14/);
  assert.match(upload, /if-no-files-found: error/);
});

test('Backend #520 init script exposes the runtime the runner reads and the runner reads the files k6 writes', () => {
  assert.match(initScript, /project\.tasks\.register\('journeyLoadRuntime'\)/);
  assert.match(initScript, /journeyLoadRuntimeOutput/);
  assert.match(runner, /journeyLoadRuntime/);
  assert.match(runner, /-PjourneyLoadRuntimeOutput=/);
  assert.match(runner, /\.\.\/tools\/ci\/gradle\/journey-load\.init\.gradle/);
  assert.match(runner, /\.\.\.K6_OUTPUT_FILES/);
  assert.deepEqual(Object.values(K6_OUTPUT_FILES), ['k6-distilled.json', 'k6-raw.json']);
});

test('Backend #520 k6 script refuses every target but the local load server through the tested guard, before it sends anything', () => {
  const guard = k6Script.indexOf('assertLoopbackOrigin(__ENV.JOURNEY_LOAD_BASE_URL)');
  assert.ok(guard > 0, 'the script must validate the base URL with assertLoopbackOrigin');
  assert.ok(guard < k6Script.indexOf('export const options'), 'the guard runs at init, before any scenario');
  assert.doesNotMatch(k6Script.replace(/^\s*\/\/.*\n/gm, ''), /https?:\/\/(?!127\.0\.0\.1)[a-z]/i, 'no other address appears in the script');
  assert.match(k6Script, /JOURNEY_LOAD_FACILITY_MODE/);
  assert.match(k6Script, /Object\.values\(FACILITY_MODES\)\.includes\(facilityMode\)/);
});

test('Backend #520 runs both server configurations in one nightly run and keeps the results apart', () => {
  assert.match(runner, /modes: Object\.values\(FACILITY_MODES\)/);
  assert.match(runner, /Math\.max\(\.\.\.codes\)/);
  assert.match(runner, /serverCommand\(runtime, portFile, facilityMode\)/, 'each server is started with the configuration it is run for');
  assert.match(runner, /JOURNEY_LOAD_FACILITY_MODE: facilityMode/, 'k6 judges with the same configuration the server runs');
  assert.match(k6Script, /const PRE_ALLOCATED_VUS = 64;/);
  assert.match(k6Script, /const MAX_VUS = 128;/);
});

test('Backend #520 warms the server at the target rate and refuses to start measuring before latency and throughput settle', () => {
  assert.ok(LOAD_WARMUP.p95LimitMs <= CLEAN_PHASE_P95_LIMIT_MS, 'warmup p95 gate must not be looser than the clean-phase limit');
  assert.match(k6Script, /batch:\s*LOAD_WARMUP\.batchSize\b/, 'k6 batch limit must not silently throttle http.batch below batchSize');
  assert.match(k6Script, /batchPerHost:\s*LOAD_WARMUP\.batchSize\b/, 'k6 batchPerHost must not silently cap localhost warmup concurrency at the default 6');
  assert.match(k6Script, /http\.batch\(/);
  assert.match(k6Script, /warmupReady\(durations,\s*LOAD_WARMUP,\s*lastWindowElapsedMs\)/, 'warmup must verify sustained rate as well as p95');
  assert.match(k6Script, /warmup did not stabilize within/);
  const warmupCall = k6Script.indexOf('warmUp(corpus, expected, fixture.bundles, setupSequence)');
  assert.ok(warmupCall > 0, 'setup must run the warmup barrier');
  assert.ok(warmupCall < k6Script.indexOf('return { corpus, expected, bundles: fixture.bundles };'), 'the barrier must finish before scenarios start');
  assert.match(k6Script, /sleep\(remaining \/ MILLIS_PER_SECOND\)/);
});

test('Backend #520 k6 script avoids Goja hashing overhead and 30s default gracefulStop VU over-allocation', () => {
  assert.match(k6Script, /import crypto from 'k6\/crypto';/);
  assert.match(k6Script, /crypto\.sha256\(/, 'response fingerprinting must use native Go crypto instead of an interpreted JS character loop');
  assert.match(k6Script, /summarizeResponse\(response\.status,\s*response\.body,\s*nativeFingerprint\)/);
  assert.match(k6Script, /gracefulStop:\s*PHASE_GRACEFUL_STOP\b/, 'non-overlapping phases must bound gracefulStop so k6 does not pre-allocate 3x VUs');
  const gracefulStopMatch = /const PHASE_GRACEFUL_STOP = '(\d+)s';/.exec(k6Script);
  assert.ok(gracefulStopMatch && Number(gracefulStopMatch[1]) > 0 && Number(gracefulStopMatch[1]) <= 2, 'gracefulStop must stay within the 2s point search deadline');
});
