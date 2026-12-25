import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { BASELINE_CANDIDATE_LIMIT, BASELINE_RUN_LIMIT } from './journey-benchmark-previous.mjs';
import { jobBlock, stepNames, step, steps, stepUses, withoutComments } from './workflow-structure.mjs';

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8');
const composite = read('../../.github/actions/backend-setup/action.yml');
const COMPOSITE_PATH = './.github/actions/backend-setup';
const SETUP_STEPS_PER_WORKFLOW = { 'backend-ci': 3, 'journey-nightly': 3 };
const SETUP_STEP = 'Set up backend build environment';
const TREND_WORKFLOWS = ['journey-nightly'];
const BACKEND_WORKFLOWS = ['backend-ci', ...TREND_WORKFLOWS];
const workflowOf = (name) => read(`../../.github/workflows/${name}.yml`);
// uses: actions/setup-java@... 줄부터 같은 step의 더 깊은 들여쓰기 줄만 잘라 돌려준다.
const setupJavaSteps = (text) => {
  const lines = withoutComments(text).split('\n');
  const result = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^\s*uses:\s*actions\/setup-java@/u.test(lines[index])) continue;
    const indent = lines[index].match(/^ */u)[0].length;
    let end = index + 1;
    while (end < lines.length && (lines[end].trim() === '' || lines[end].match(/^ */u)[0].length >= indent)) end += 1;
    result.push(lines.slice(index, end).join('\n'));
  }
  return result;
};
// 저장소 설정의 artifact 최대 보존 기간. 더 길게 요청하면 실행마다 "Retention days cannot be greater than ..." 경고가 난다.
const REPO_MAX_RETENTION_DAYS = 14;
// 매일 1회 실행(main push 실행은 더 촘촘하므로 최악 기준)에서 후보 run 하나가 차지하는 일수.
const DAYS_PER_NIGHTLY_RUN = 1;

test('the composite holds the shared setup steps in order, every external action pinned to a commit sha', () => {
  assert.deepEqual(stepNames(composite.replace(/^ {4}- name:/gm, '      - name:')), ['Set up Node.js', 'Set up ORAS', 'Set up Java', 'Warm Gradle dependency cache', 'Stage pinned contracts', 'Stage pinned Journey contracts']);
  assert.match(composite, /^runs:\n {2}using: composite\n/m);
  const references = [...composite.matchAll(/^\s+uses: ([^\s]+)$/gm)].map(([, reference]) => reference);
  assert.equal(references.length, 3);
  for (const reference of references) assert.match(reference, /@[0-9a-f]{40}$/, `${reference} must be pinned to a commit sha`);
  assert.match(composite, /java-version: "21\.0\.13\.1\+2"/);
});

test('the composite takes the Gradle cache and Node.js setup as explicit inputs with the caching defaults', () => {
  assert.match(composite, /^inputs:\n {2}setup-node:\n(?: {4}[^\n]*\n)*? {4}default: "true"\n/m);
  assert.match(composite, /^ {2}gradle-cache:\n(?: {4}[^\n]*\n)*? {4}default: "true"\n/m);
  assert.match(composite, /cache: \$\{\{ inputs\.gradle-cache == 'true' && 'gradle' \|\| '' \}\}/);
  assert.match(composite, /if: \$\{\{ inputs\.setup-node == 'true' \}\}/);
  assert.match(composite, /id: setup_java\n {6}uses: actions\/setup-java@[0-9a-f]{40}/);
  assert.match(
    composite,
    /cache-dependency-path: \|\n {10}backend\/build\.gradle\n {10}backend\/settings\.gradle\n {10}backend\/gradle\.lockfile\n {10}backend\/gradle\/wrapper\/gradle-wrapper\.properties\n {10}tools\/ci\/gradle\/backend-ci\.init\.gradle\n/,
  );
  assert.match(
    composite,
    /- name: Warm Gradle dependency cache\n {6}if: \$\{\{ inputs\.gradle-cache == 'true' && steps\.setup_java\.outputs\.cache-hit != 'true' \}\}\n {6}shell: bash\n {6}run: node tools\/ci\/backend-gradle-prefetch\.mjs\n/,
  );
});

test('the SpotBugs gate pins the current backend setup composite digest', () => {
  const gate = read('../../tools/ci/backend-spotbugs-gate.mjs');
  const pinned = gate.match(/^const SETUP_COMPOSITE_DIGEST = '([a-f0-9]{64})';$/m)?.[1];
  assert.ok(pinned, 'gate must pin the backend setup composite digest');
  assert.equal(
    createHash('sha256').update(composite).digest('hex'),
    pinned,
    'backend setup composite changed; update SETUP_COMPOSITE_DIGEST in tools/ci/backend-spotbugs-gate.mjs',
  );
});

test('backend release workflow reads the same backend Gradle cache key read-only and uses the CI mirror init script', () => {
  const release = workflowOf('backend-release-artifacts');
  const expectedDependencyPath = [
    '          cache-dependency-path: |',
    '            backend/build.gradle',
    '            backend/settings.gradle',
    '            backend/gradle.lockfile',
    '            backend/gradle/wrapper/gradle-wrapper.properties',
    '            tools/ci/gradle/backend-ci.init.gradle',
    '          cache-read-only: true',
  ].join('\n');
  assert.equal(release.split(expectedDependencyPath).length - 1, 2, 'preflight and release jobs must share the read-only backend Gradle cache key');
  assert.equal(
    release.split('run: ./gradlew --init-script ../tools/ci/gradle/backend-ci.init.gradle bootJar --no-daemon').length - 1,
    2,
    'preflight and release jobs must run bootJar through backend-ci.init.gradle',
  );
});

test('backend release workflow pins the same exact Java version as the shared composite instead of resolving a floating major from remote', () => {
  const release = workflowOf('backend-release-artifacts');
  const compositeVersion = composite.match(/java-version: "([^"]+)"/)?.[1];
  assert.equal(compositeVersion, '21.0.13.1+2');
  const releaseVersions = [...release.matchAll(/^\s+java-version: "([^"]+)"$/gm)].map(([, version]) => version);
  assert.equal(releaseVersions.length, 2, 'preflight and release jobs must declare their Java version');
  for (const version of releaseVersions) assert.equal(version, compositeVersion);
  assert.doesNotMatch(withoutComments(release), /java-version: "21"/);
});

test('arm64 release jobs install the checksum-pinned local JDK archive while x64 jobs keep the remote distribution', () => {
  const script = read('../../tools/ci/fetch-pinned-jdk.sh');
  const archiveName = script.match(/^archive_name="([^"]+)"$/m)?.[1];
  const archiveSha256 = script.match(/^archive_sha256="([^"]+)"$/m)?.[1];
  const archiveUrl = script.match(/^archive_url="([^"]+)"$/m)?.[1];
  assert.equal(archiveName, 'OpenJDK21U-jdk_aarch64_linux_hotspot_21.0.13.1_2.tar.gz');
  assert.equal(archiveSha256, '8c72816a6b308842d5ed1f13e5826b69c567da4784f7238d7e800efa71fe54b1');
  assert.ok(archiveUrl?.includes('/releases/download/jdk-21.0.13.1%2B2/'), 'archive URL must point at the pinned release tag');
  assert.ok(archiveUrl?.endsWith('${archive_name}'), 'archive URL must reference the pinned archive name');
  assert.match(script, /sha256sum --check --status/);

  const compositeVersion = composite.match(/java-version: "([^"]+)"/)?.[1];
  const release = workflowOf('release-artifacts');
  const releaseArtifacts = workflowOf('backend-release-artifacts');
  const arm64Jobs = [
    ['release-artifacts.backend-release', jobBlock(release, 'backend-release'), 'Backend Release Image / Set up Java'],
    ['backend-release-artifacts.image-preflight', jobBlock(releaseArtifacts, 'image-preflight'), 'Set up Java'],
    ['backend-release-artifacts.backend-release', jobBlock(releaseArtifacts, 'backend-release'), 'Set up Java'],
  ];
  for (const [label, block, javaStepName] of arm64Jobs) {
    assert.match(block, /^    runs-on: ubuntu-24\.04-arm$/m, `${label} must stay arm64`);
    const fetchLine = 'run: bash tools/ci/fetch-pinned-jdk.sh "${RUNNER_TEMP}/pinned-arm64-jdk.tar.gz"';
    assert.ok(block.includes(`${fetchLine}\n`), `${label} must fetch the pinned archive`);
    assert.ok(block.indexOf(fetchLine) < block.indexOf(`- name: ${javaStepName}\n`), `${label} must fetch before setting up Java`);
    const javaStep = step(block, javaStepName);
    assert.ok(
      javaStep.includes(
        `        distribution: jdkfile\n          java-version: "${compositeVersion}"\n          jdk-file: \${{ runner.temp }}/pinned-arm64-jdk.tar.gz\n`,
      ),
      `${label} must install Java from the local archive`,
    );
  }

  for (const jobId of ['android-release', 'android-production-rc-release', 'mobile-signing-android-production']) {
    const block = jobBlock(release, jobId);
    assert.ok(block.includes('          distribution: temurin\n'), `${jobId} keeps the remote distribution`);
    assert.doesNotMatch(block, /fetch-pinned-jdk/, `${jobId} must not use the arm64 local archive path`);
  }
});

test('every workflow pins the same exact Java version as the shared composite instead of a floating major', () => {
  const compositeVersion = composite.match(/java-version: "([^"]+)"/)?.[1];
  assert.equal(compositeVersion, '21.0.13.1+2');
  const workflowDir = new URL('../../.github/workflows/', import.meta.url);
  const workflows = readdirSync(workflowDir).filter((name) => /\.ya?ml$/u.test(name)).sort();
  assert.ok(workflows.length > 0, 'workflow directory must contain workflow files');
  let declarations = 0;
  for (const name of workflows) {
    const code = withoutComments(readFileSync(new URL(name, workflowDir), 'utf8'));
    for (const [, version] of code.matchAll(/^\s+java-version:\s*["']?([^"'\s#]+)["']?\s*$/gm)) {
      declarations += 1;
      assert.match(version, /^\d+\.\d+\.\d+(?:[.+-][0-9A-Za-z.+-]+)*$/u, `${name} declares non-exact Java version ${version}`);
      assert.equal(version, compositeVersion, `${name} must declare the composite Java version`);
    }
  }
  assert.ok(declarations > 0, 'workflows must declare java-version explicitly');
});

test('every workflow pins setup-java to the same exact commit sha as the shared composite', () => {
  const compositeSha = composite.match(/uses: actions\/setup-java@([0-9a-f]{40})/)?.[1];
  assert.equal(compositeSha, 'b843ebf9b913146b38da2eaa7aeddf76074ae1ad');
  const workflowDir = new URL('../../.github/workflows/', import.meta.url);
  const workflows = readdirSync(workflowDir).filter((name) => /\.ya?ml$/u.test(name)).sort();
  assert.ok(workflows.length > 0, 'workflow directory must contain workflow files');
  let references = 0;
  for (const name of workflows) {
    const code = withoutComments(readFileSync(new URL(name, workflowDir), 'utf8'));
    for (const [, reference] of code.matchAll(/uses:\s*actions\/setup-java@([^\s'"#]+)/gu)) {
      references += 1;
      assert.match(reference, /^[0-9a-f]{40}$/u, `${name} must pin setup-java to a commit sha, got ${reference}`);
      assert.equal(reference, compositeSha, `${name} must pin the composite setup-java sha`);
    }
  }
  assert.ok(references > 0, 'workflows must reference setup-java explicitly');
});

test('every setup-java step enables the JDK resolution cache explicitly, even when Gradle caching is off', () => {
  const workflowDir = new URL('../../.github/workflows/', import.meta.url);
  const sources = [
    ['.github/actions/backend-setup/action.yml', composite],
    ...readdirSync(workflowDir)
      .filter((name) => /\.ya?ml$/u.test(name))
      .sort()
      .map((name) => [`.github/workflows/${name}`, readFileSync(new URL(name, workflowDir), 'utf8')]),
  ];
  let checked = 0;
  for (const [label, source] of sources) {
    for (const javaStep of setupJavaSteps(source)) {
      checked += 1;
      assert.match(
        javaStep,
        /^\s+cache-jdk:\s*"true"\s*$/m,
        `${label} must declare cache-jdk: "true" so setup-java never falls back to resolving the JDK through the remote API`,
      );
    }
  }
  assert.ok(checked > 0, 'workflows must reference setup-java explicitly');
  assert.equal(setupJavaSteps(composite).length, 1, 'the composite must hold the single setup-java reference');
});

test('every backend workflow reaches setup through the composite and keeps no inline copy of its steps', () => {
  for (const name of BACKEND_WORKFLOWS) {
    const workflow = workflowOf(name);
    const code = withoutComments(workflow);
    const setups = steps(workflow).filter((candidate) => candidate.name === SETUP_STEP);
    assert.equal(setups.length, SETUP_STEPS_PER_WORKFLOW[name], `${name} setup step count`);
    for (const setup of setups) assert.equal(stepUses(setup.text), COMPOSITE_PATH, `${name} must use exactly the backend-setup composite`);
    assert.doesNotMatch(code, /actions\/setup-java|oras-project\/setup-oras|name: Stage pinned/, `${name} must not repeat the composite steps`);
  }
});

test('mutation trend never caches Gradle, so a nightly run cannot feed the required CI cache', () => {
  const nightly = workflowOf('journey-nightly');
  const mutation = jobBlock(nightly, 'mutation');
  assert.ok(step(mutation, SETUP_STEP).includes(`uses: ${COMPOSITE_PATH}\n        with:\n          gradle-cache: "false"\n`));
  assert.doesNotMatch(withoutComments(mutation), /actions\/cache|gradle-build-action|setup-gradle|cache: gradle/);
  for (const jobId of ['benchmark', 'load']) {
    assert.doesNotMatch(step(jobBlock(nightly, jobId), SETUP_STEP), /gradle-cache/, `journey-nightly.${jobId} keeps the default cache`);
  }
  assert.doesNotMatch(workflowOf('backend-ci'), /gradle-cache/);
});

test('the trend workflows request no longer artifact retention than the repository allows', () => {
  const nightly = workflowOf('journey-nightly');
  for (const jobId of ['benchmark', 'load', 'mutation']) {
    const retentions = [...jobBlock(nightly, jobId).matchAll(/^\s+retention-days: (\d+)$/gm)].map(([, days]) => Number(days));
    assert.ok(retentions.length > 0, `journey-nightly.${jobId}`);
    for (const days of retentions) assert.ok(days <= REPO_MAX_RETENTION_DAYS, `journey-nightly.${jobId} requests ${days} days`);
  }
});

test('the previous-run comparison window fits the retention even for the least frequent trigger', () => {
  const windowDays = BASELINE_CANDIDATE_LIMIT * DAYS_PER_NIGHTLY_RUN;
  assert.ok(windowDays <= REPO_MAX_RETENTION_DAYS, `${BASELINE_CANDIDATE_LIMIT} candidate runs span ${windowDays} nightly days`);
  assert.ok(BASELINE_RUN_LIMIT <= BASELINE_CANDIDATE_LIMIT);
});

test('jobBlock scopes extraction inside jobs: and stops cleanly at sibling jobs or top-level keys', () => {
  const sample = [
    'name: Sample',
    'on:',
    '  benchmark:',
    '    branches: [main]',
    'jobs:',
    '  benchmark:',
    '    name: Real Benchmark',
    '  load:',
    '    name: Real Load',
    'concurrency:',
    '  group: trailing',
    '',
  ].join('\n');
  assert.equal(jobBlock(sample, 'benchmark'), '  benchmark:\n    name: Real Benchmark\n');
  assert.equal(jobBlock(sample, 'load'), '  load:\n    name: Real Load\n');
});
