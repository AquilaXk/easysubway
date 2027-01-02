import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { inspectMembers, pullRequestHeadSha, reconcileLedger, renderSummary, resolvePriorPolicy, safeProject, sanitizeReports, validateEvidence, validateExcludeFilter, validateMemberBindings, validatePolicy, validatePriorLedger, validateReport, validateSuppressedBindings, validateWorkflow } from './backend-spotbugs-gate.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const sourcePath = 'backend/src/main/java/com/example/Example.java';
const policy = () => ({
  schemaVersion: 1, artifactKind: 'backend-spotbugs-policy-v1', gateId: 'backend-spotbugs-main',
  issue: { url: 'https://github.com/AquilaXk/easysubway-backend/issues/4', title: '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환' },
  origin: { repository: 'AquilaXk/easysubway-backend', foundationSha: '3a15efb833b37d5ce051e9591161311dd7952c79' },
  toolchain: {
    gradleVersion: null,
    spotbugsGradlePlugin: { id: 'com.github.spotbugs', requestedVersion: '6.2.2', buildScriptSha256: 'ec7f865a06e4648962c52b909126cc6c8e9503fd90a497e6c1c6c72ffb9fcc73', implementationClass: null, implementationJarSha256: null },
    spotbugsEngine: { toolVersion: null, classpath: null }, javaLauncher: { vendorSpec: 'ADOPTIUM', languageVersion: 21 }, task: 'spotbugsMain'
  },
  analysis: { sourceSet: 'main', sourceRoot: 'backend/src/main/java', classOutputRoot: 'backend/build/classes/java/main', excludeFilter: 'backend/quality/spotbugs-exclude.xml', gradleIgnoreFailures: true },
  spotbugsTest: { disposition: 'NOT_REQUIRED_CURRENT', reason: 'test classes are not shipped runtime code', reviewTriggers: ['test output becomes packaged/runtime', 'custom source set mixes test and production outputs', 'bootJar or image admits test classes', 'Gradle source-set/classpath semantics change'] },
  exclusions: [],
  findingIdentity: { algorithm: 'sha256-canonical-json-v1', fields: ['bugPattern', 'category', 'priority', 'rank', 'className', 'methodName', 'methodSignature', 'sourcePath', 'startLine', 'endLine', 'sourceSha256', 'analyzerInstanceHash'] },
  allowedDispositions: ['FIX_REQUIRED', 'FIXED', 'FALSE_POSITIVE_EXACT_SUPPRESSION', 'ACCEPTED_BOUNDED_RISK', 'GENERATED_OR_NON_OWNED_EXCLUSION'], findings: [],
  transition: { phase: 'DISCOVERY_REMOTE_RED', foundationOwnerIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/35', finalOwnerIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/4', foundationFindingCount: 195, foundationFindingIdentitiesSha256: '405bdc428a32ac1c642ff02900e6f5de2bb45a12362ae4a7477f01dcff6e5dd0', finalRequirements: ['ignoreFailures=false', 'FIX_REQUIRED count 0', 'every remaining finding has an exact terminal disposition'] }
});
const xml = () => '<?xml version="1.0" encoding="UTF-8"?><!-- current SpotBugs report --><BugCollection><BugInstance type="EI_EXPOSE_REP" category="MALICIOUS_CODE" priority="2" rank="18" instanceHash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" instanceOccurrenceNum="0" instanceOccurrenceMax="0"><Class classname="com.example.Example"/><Method classname="com.example.Example" name="&lt;init&gt;" signature="()V"/><SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2"/></BugInstance><Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/></BugCollection>';
const evidence = (dir) => ({
  schemaVersion: 1, gradle: { version: '8.14.3' }, plugin: { id: 'com.github.spotbugs', requestedVersion: '6.2.2', implementationClass: 'example.Plugin', implementationPath: join(dir, 'plugin.jar'), implementationSha256: digest('plugin') }, engine: { toolVersion: '4.9.8', classpath: [{ component: 'x:y:1', artifact: 'engine.jar', path: join(dir, 'engine.jar'), sha256: digest('engine') }] }, java: { requestedVendor: 'ADOPTIUM', vendorMatchesRequestedSpec: true, vendor: 'Eclipse Temurin', languageVersion: 21, runtimeVersion: '21.0.8+9', jvmVersion: '21.0.8+9', installationPath: dir, launcherPath: join(dir, 'bin/java'), launcherSha256: digest('java') }, task: { name: 'spotbugsMain', path: ':spotbugsMain', declaredType: 'com.github.spotbugs.snom.SpotBugsTask', runtimeType: 'com.github.spotbugs.snom.SpotBugsTask_Decorated', runtimeTypeAssignableToDeclared: true, ignoreFailures: true, sourceDirs: [{ path: join(dir, 'backend/src/main/java'), repositoryPath: 'backend/src/main/java' }], classDirs: [{ path: join(dir, 'backend/build/classes/java/main'), repositoryPath: 'backend/build/classes/java/main' }], sources: [{ path: join(dir, sourcePath), repositoryPath: sourcePath, sha256: digest('a\nb\nc\n') }], classes: [{ path: join(dir, 'backend/build/classes/java/main/com/example/Example.class'), repositoryPath: 'backend/build/classes/java/main/com/example/Example.class', sha256: digest('class') }], auxClassPaths: [{ component: 'x:y:1', artifact: 'aux.jar', path: join(dir, 'aux.jar'), sha256: digest('aux') }], pluginJarFiles: [{ component: 'x:detector:1', artifact: 'detector.jar', path: join(dir, 'detector.jar'), sha256: digest('detector') }], excludeFilter: 'backend/quality/spotbugs-exclude.xml', xmlOutput: 'backend/build/reports/spotbugs/spotbugsMain.xml', htmlOutput: 'backend/build/reports/spotbugs/spotbugsMain.html' }
});

test('tracked tests and policy are self-contained reviewed inventory evidence', () => {
  const testSource = readFileSync(new URL('./backend-spotbugs-gate.test.mjs', import.meta.url), 'utf8');
  const gateSource = readFileSync(new URL('./backend-spotbugs-gate.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(testSource, new RegExp(['easysubway', 'backend', '35', '31323747558'].join('-')));
  assert.match(gateSource, /classpathDigest: '16e48d898a47c8bba8ad2e457b6204e7722022c888d0288bce45e306d12c5753'/);
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  assert.equal(digest(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url))), '68c86ac1525008d3ac194aaf3a00ce7477f762a7267920442662d9fe540c29b5');
  assert.equal(digest(JSON.stringify(tracked.findings.map(({ identity, rebinding }) => rebinding?.foundationIdentity ?? identity))), '405bdc428a32ac1c642ff02900e6f5de2bb45a12362ae4a7477f01dcff6e5dd0');
  assert.equal(tracked.findings[0].identity, '5994a5bb6b4c75a7ae92a4c62d5cb7d3b831c38f264e93c2699ed4e94ed2219e');
  assert.equal(tracked.findings.at(-1).identity, '33589339d5de1740438fbf4e4cd8c74505c776de053b876f93ffe140078bfae4');
});

test('policy fixed literals and captured JDK javap execution fail closed', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  for (const mutate of [
    (value) => { value.issue.title = 'wrong'; },
    (value) => { value.toolchain.spotbugsGradlePlugin.buildScriptSha256 = null; },
    (value) => { value.spotbugsTest.reason = ''; },
    (value) => { value.spotbugsTest.reviewTriggers.reverse(); },
    (value) => { value.exclusions.push({ className: 'com.example.Unapproved' }); },
    (value) => { value.transition.finalRequirements.reverse(); }
  ]) { const invalid = structuredClone(tracked); mutate(invalid); assert.throws(() => validatePolicy(invalid, { today: '2026-08-10' })); }
  const dir = mkdtempSync(join(tmpdir(), 'spotbugs-javap-'));
  try {
    const installation = join(dir, 'captured-jdk'), javap = join(installation, 'bin/javap'); mkdirSync(dirname(javap), { recursive: true }); writeFileSync(join(installation, 'bin/java'), 'java'); writeFileSync(javap, 'javap');
    const exec = (...args) => { assert.equal(args[0], javap); assert.deepEqual(args[1], ['-p', '-s', '-classpath', `/classes${process.platform === 'win32' ? ';' : ':'}/aux`, 'com.example.Example']); return 'public com.example.Example();\n  descriptor: ()V\n'; };
    assert.deepEqual(inspectMembers({ className: 'com.example.Example', classDirs: ['/classes'], auxClassPaths: ['/aux'], javapPath: javap, javaInstallationPath: installation, exec }), new Map([['<init>\u0000()V', 1]]));
    assert.throws(() => inspectMembers({ className: 'com.example.Example', classDirs: ['/classes'], auxClassPaths: ['/aux'], javapPath: '/usr/bin/javap', javaInstallationPath: installation, exec }), /captured JDK/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('remediation summary is an exact result-derived closure artifact', () => {
  const digestValue = 'a'.repeat(64);
  const result = { sourceSha: 'b'.repeat(40), artifactKind: 'backend-spotbugs-result-v1', analyzer: { reviewState: { phase: 'REMEDIATION_IN_PROGRESS', pluginImplementationReviewed: true, engineReviewed: true, memberBindingReviewed: true, findingsReviewed: true } }, summary: { ledgerTotal: 195, reported: 195, fixRequired: 195, fixed: 0, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 }, inputs: { sourceDigest: digestValue, classDigest: digestValue, classpathDigest: digestValue, pluginClasspathDigest: digestValue, pluginImplementationDigest: digestValue, engineClasspathDigest: digestValue, javaLauncherDigest: digestValue, policyDigest: digestValue, priorPolicyDigest: digestValue, excludeFilterDigest: digestValue }, reports: { transform: { id: 'spotbugs-report-sanitizer-v1', rawXmlSha256: digestValue, rawHtmlSha256: digestValue }, xml: { sha256: digestValue }, html: { sha256: digestValue } }, outcome: 'PASS' };
  const summary = renderSummary(result);
  for (const expected of ['review.pluginImplementationReviewed: true', 'review.engineReviewed: true', 'review.memberBindingReviewed: true', 'review.findingsReviewed: true', 'summary.ledgerTotal: 195', 'summary.fixed: 0', 'summary.stale: 0', 'inputs.priorPolicyDigest: ' + digestValue, 'inputs.excludeFilterDigest: ' + digestValue, 'reports.transform.rawXmlSha256: ' + digestValue, 'reports.html.sha256: ' + digestValue, 'outcome: PASS']) assert.match(summary, new RegExp(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(summary, /undefined/);
  assert.notEqual(summary, renderSummary({ ...result, outcome: 'FAIL' }));
});

test('tracked enforced policy preserves prior children and projects the current immutable ledger', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  assert.equal(tracked.transition.phase, 'ENFORCED');
  assert.equal(tracked.toolchain.gradleVersion, '8.14.5');
  assert.equal(tracked.toolchain.spotbugsGradlePlugin.implementationClass, 'com.github.spotbugs.snom.SpotBugsPlugin');
  assert.equal(tracked.toolchain.spotbugsEngine.toolVersion, '4.9.3');
  assert.equal(tracked.toolchain.spotbugsEngine.classpath.length, 26);
  assert.equal(tracked.findings.length, 195);
  assert.equal(validatePolicy(tracked, { today: '2026-08-10' }), true);
  assert.equal(digest(JSON.stringify(tracked.toolchain.spotbugsEngine.classpath)), '7ecaacd74d98e8d98de4ff199cc5d9b59d4f1a80508e2627e37f64d23596d061');
  assert.equal(digest(JSON.stringify(tracked.findings.map(({ identity, rebinding }) => rebinding?.foundationIdentity ?? identity))), '405bdc428a32ac1c642ff02900e6f5de2bb45a12362ae4a7477f01dcff6e5dd0');
  const report = tracked.findings.filter(({ sourcePath }) => sourcePath.includes('/report/'));
  assert.equal(report.length, 28);
  assert.deepEqual(report.slice(0, 5).map(({ disposition }) => disposition), [
    'FIXED',
    'FIXED',
    'FIXED',
    'FIXED',
    'FIXED',
  ]);
  const lifecycle = reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED'));
  assert.deepEqual(lifecycle, { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
  const reportDialectFixedIds = new Set([
    '9287a4e975ac4c5c37b870b6fb6d280b89adec79c0916197965bf51012ad3bf2',
    '76085ed6d858c5ea6181e97f934e995f0eccbffb2c938cc2580fb30d436a6f53',
    '28bf43072325e8ba201256872ecb5466d428976bbcac1dcd6d879473e355913d',
  ]);
  assert.deepEqual(report.filter(({ disposition }) => disposition === 'FIXED').map(({ identity }) => identity), [
    '7f642006eade69398325afd1022fe8146610d6edf731b6b09f03a583fefb37dc',
    'a48cfbb76f4c69ac49dec5aebef3044a1b8958a29462699bd65a2c60422ce2b4',
    '5f0ac17fc515aa48208b678d6a608dbd197b0d40420ce783b6d5e44882a3608f',
    'c5d413b8811ecf59fb5ab99dc27c4ced4fafd18441f42c29c954a5e670d3cc7f',
    'bf9106f46fd3c8a55e1199dd6c9e83d982b7ca5101e8997a4629142cb42788f5',
    '717d84b41b8936ce3eba6ed83ec43496f878638924aadd88f3cf2a0b7f8de8fa',
    'e68a3e10501d6bd391df8aa78beeace9032aa4fbc54c224360234b906d66a413',
    'ab3ce76c9fda485181c4cdcc117c3a9b9a47dfd6e895628d6292f79fc29a9c3b',
    'd20082f6e54c64dc7ee3817f54ada8dc0f7ebcfe8c8117e32e1cc0776936d64c',
    '36b90ca25f91c130183fa29277e1908cd758e624fe61a394ecb04859992d6cc6',
    'f02c6de68a9a2c10167d176b97eeb6b0bc9efaa8810a33daef67c7d0de42f375',
    'bb54cd77b9198e3fa491c7ae94a9566f8d92d12fd5235568db71f6401174bd31',
    '9287a4e975ac4c5c37b870b6fb6d280b89adec79c0916197965bf51012ad3bf2',
    '76085ed6d858c5ea6181e97f934e995f0eccbffb2c938cc2580fb30d436a6f53',
    '28bf43072325e8ba201256872ecb5466d428976bbcac1dcd6d879473e355913d',
    'd0285ecad578ac2c773fb1e80d5c4530f9dc4d1b9795aa59eb46dafe3a13d5f8',
    'b4902e909494ba4e62e966f99b6eb299b07dcd0cccc2f0716abec6a80e4c4ab9',
    '29d212484cd9291e6e7e659d6a5b267faf76f18b5a63143d3d81fbb8bf661c49',
    'ab24f89f08e88e6e7974b53220bce3901d26b7c1e117a5fd584e1e1e4840a3c2',
    '7aa0345a8052b4fabb96b934737fcfdbcce07112ecdb302b572cca6173def36a',
    '8450c5f8a0bfa79f95039c6d3e3ff38a6fdfdbe4c084fcde92ea84506e107f20',
    '5bfd37b14d28e28cc3775fc1658c393d24b48ec46671f262a6e9c4c70bdfaea6',
    '3674aec45e59c5e51f5e896f89fc92989bc5414a5c423d49f75196d943ba81a1',
    '8ae97efdd8755a38b718f2c46a1ea549f2f0de04816062c0e442e1ae488b7abc',
    'faa55494bc463e77f0fd85bb22b5e074930562a3cd09cbd5ea6b9f016dc86662',
    'aff4470672e5a6b771955dd3f6051440733ef43e4e9eb57f4b91df51519a3b98',
    '92891d6c5431c871d0d20010b0d3b50b349d38823f71736ff084bd0246423cd0',
    '4580821fa1cab8f75d56321884ccd93d31cc1ef3340522be2e1569d37cd39e89',
  ]);
  for (const finding of report.filter(({ disposition }) => disposition !== 'FIX_REQUIRED')) {
    assert.equal(finding.ownerIssueUrl, 'https://github.com/AquilaXk/easysubway-backend/issues/107');
    assert.equal(finding.ownerIssueTitle, '[Build][Backend][P1] report domain SpotBugs remediation');
    assert.equal(finding.ownerIssueState, 'OPEN');
    assert.equal(finding.expiresAt, '2027-02-05');
  }
  const fixedReason = 'Backend #107 removed this exact report-domain finding with a focused source-level remediation.';
  const fixedRemoval = 'Reopen Backend #107 if this exact finding or a source-equivalent replacement reappears.';
  const fixedTrigger = 'Review this terminal decision when the exact source, report, analyzer, or Backend #107 evidence changes.';
  const dialectFixedReason = 'Backend #107 resolved this constructor finding by delegating dialect detection to shared JdbcDatabaseDialect.detect.';
  const dialectFixedTrigger = 'Review this decision on constructor source/signature, startup wiring, exception semantics, analyzer, or Backend #107 owner-state change.';
  for (const finding of report.filter(({ disposition }) => disposition === 'FIXED')) {
    const expected = reportDialectFixedIds.has(finding.identity)
      ? [dialectFixedReason, fixedRemoval, dialectFixedTrigger, null]
      : [fixedReason, fixedRemoval, fixedTrigger, null];
    assert.deepEqual([finding.reason, finding.removalCondition, finding.reviewTrigger, finding.suppression], expected);
  }
  const signed = report.filter(({ disposition }) => disposition === 'ACCEPTED_BOUNDED_RISK');
  const constructors = report.filter(({ bugPattern, suppression }) => bugPattern === 'CT_CONSTRUCTOR_THROW' && suppression !== null);
  const monitor = report.filter(({ bugPattern, suppression }) => bugPattern === 'JLM_JSR166_UTILCONCURRENT_MONITORENTER' && suppression !== null);
  assert.equal(constructors.length, 0);
  assert.equal(monitor.length, 0);
  assert.equal(signed.length, 0);
  const categoryMetadata = [
    [constructors, [
      'Backend #107 reviewed this constructor as intentional fail-fast configuration validation; no partially initialized instance escapes.',
      'Remove this exact suppression when this constructor no longer performs the reviewed fail-fast validation.',
      'Review this decision on constructor source/signature, startup wiring, exception semantics, analyzer, or Backend #107 owner-state change.',
      'Backend #107 exact fail-fast constructor validation.',
    ]],
    [monitor, [
      'Backend #107 verified that this synchronized monitor is private, final, and never exposed; it only serializes bounded key admission.',
      'Remove this exact suppression when bounded key admission no longer synchronizes on this private monitor.',
      'Review this decision on monitor visibility/identity, counter admission concurrency, source/member, analyzer, or Backend #107 owner-state change.',
      'Backend #107 exact private-monitor admission contract.',
    ]],
    [signed, [
      'Backend #107 accepted the transient signed-upload header projection: the signer creates it locally, retains no external alias, and stores no mutable security state.',
      'Remove this exact suppression when the upload-header projection becomes immutable or gains persistent mutable state.',
      'Review this decision on header construction/consumer mutation, signer state, source/member, analyzer, or Backend #107 owner-state change.',
      'Backend #107 exact transient upload-header projection.',
    ]],
  ];
  for (const [findings, [reason, removalCondition, reviewTrigger, suppressionReason]] of categoryMetadata) {
    for (const finding of findings) {
      assert.deepEqual([finding.reason, finding.removalCondition, finding.reviewTrigger, finding.suppression.reason], [reason, removalCondition, reviewTrigger, suppressionReason]);
    }
  }
  for (const finding of report.filter(({ suppression }) => suppression !== null)) {
    assert.deepEqual(Object.keys(finding.suppression), ['kind', 'bugPattern', 'className', 'methodName', 'params', 'returns', 'reason']);
    assert.equal(finding.suppression.kind, 'EXCLUDE_FILTER_EXACT_METHOD');
  }
  const gate = JSON.parse(readFileSync(new URL('../../backend/quality/static-analysis-gate.json', import.meta.url), 'utf8'));
  const spotbugs = gate.tools.find(({ id }) => id === 'spotbugs');
  assert.equal(gate.defaultPolicy, 'zero-finding-required-enforcement');
  assert.equal(gate.enforcementStatus, 'spotbugs-zero-finding-required-enforced');
  assert.equal(spotbugs.enforcement, 'required_fail_closed_zero_finding');
  assert.match(spotbugs.evidence.failMode, /spotbugsMain ignoreFailures=false/);
  assert.match(spotbugs.evidence.failMode, /spotbugsTest remains non-failing under NOT_REQUIRED_CURRENT/);
  const validationIndex = 0;
  const activeValidationIndex = tracked.findings.findIndex(({ identity }) => identity === 'e71e9cdfa2a3cab9116c7073ac9fd2d1872d19e5479a9121e6a34f5bf46a48f3');
  assert.ok(activeValidationIndex >= 0, 'datapack finding index is required for synthetic active-suppression expiry check');
  assert.equal(tracked.findings.filter(({ disposition }) => disposition !== 'FIXED').length, 0);
  const withSyntheticActiveSuppression = (base) => {
    const cloned = structuredClone(base);
    const target = cloned.findings[activeValidationIndex];
    target.disposition = 'FALSE_POSITIVE_EXACT_SUPPRESSION';
    target.reason = 'Backend #110 verified that this constructor intentionally retains the injected collaborator identity; it is behavior infrastructure, not caller-owned value data.';
    target.removalCondition = 'Remove this exact suppression when the constructor no longer retains this collaborator or the dependency becomes a copyable value contract.';
    target.reviewTrigger = 'Review this decision on collaborator type/identity/mutability, constructor wiring, source/member, analyzer, or Backend #110 owner-state change.';
    target.suppression = {
      kind: 'EXCLUDE_FILTER_EXACT_METHOD',
      bugPattern: target.bugPattern,
      className: target.className,
      methodName: target.methodName,
      params: 'com.easysubway.datapack.adapter.out.persistence.JdbcAliasQuarantineQueueRepository,org.springframework.beans.factory.ObjectProvider',
      returns: 'void',
      reason: 'Backend #110 exact injected-collaborator identity contract.',
    };
    return cloned;
  };
  for (const [label, mutate] of [
    ['Gradle version', (value) => { value.toolchain.gradleVersion = null; }],
    ['plugin class', (value) => { value.toolchain.spotbugsGradlePlugin.implementationClass = 'wrong.Plugin'; }],
    ['engine version', (value) => { value.toolchain.spotbugsEngine.toolVersion = '4.9.4'; }],
    ['engine classpath order', (value) => { value.toolchain.spotbugsEngine.classpath.reverse(); }],
    ['missing finding', (value) => { value.findings.pop(); }],
    ['duplicate finding', (value) => { value.findings.push(structuredClone(value.findings[0])); }],
    ['source digest', (value) => { value.findings[validationIndex].sourceSha256 = '0'.repeat(64); }],
    ['owner URL', (value) => { value.findings[validationIndex].ownerIssueUrl = 'https://example.invalid/owner'; }],
    ['owner state', (value) => { value.findings[validationIndex].ownerIssueState = 'CLOSED'; }],
    ['fixed malformed expiry date', (value) => { value.findings[validationIndex].expiresAt = '2026-02-30'; }],
    ['source path', (value) => { value.findings[validationIndex].sourcePath = 'backend/src/main/java/**/*.java'; }],
  ]) { const invalid = structuredClone(tracked); mutate(invalid); assert.throws(() => validatePolicy(invalid, { today: '2026-08-10' }), label); }
  const expiredActiveLedger = withSyntheticActiveSuppression(tracked);
  expiredActiveLedger.findings[activeValidationIndex].expiresAt = '2026-01-01';
  assert.throws(() => validatePolicy(expiredActiveLedger, { today: '2026-08-10' }), /finding policy is expired/);
  const pastFixedLedger = structuredClone(tracked);
  pastFixedLedger.findings[validationIndex].expiresAt = '2026-01-01';
  assert.equal(validatePolicy(pastFixedLedger, { today: '2026-08-10' }), true);
  assert.equal(validatePolicy(tracked, { today: '2027-02-04' }), true);
  assert.equal(validatePolicy(tracked, { today: '2027-02-05' }), true);
  assert.equal(validatePolicy(tracked, { today: '2028-01-01' }), true);
  assert.throws(() => validatePolicy(withSyntheticActiveSuppression(tracked), { today: '2027-02-05' }), /finding policy is expired/);
  const currentDate = new Date().toISOString().slice(0, 10);
  assert.equal(validatePolicy(tracked), true);
  const expiredActiveOnCurrentDate = withSyntheticActiveSuppression(tracked);
  expiredActiveOnCurrentDate.findings[activeValidationIndex].expiresAt = currentDate;
  assert.throws(() => validatePolicy(expiredActiveOnCurrentDate), /finding policy is expired/);
});

test('active suppression expiry baseline has zero active suppressions and enforces expiry only on non-FIXED entries', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const active = tracked.findings.filter(({ disposition }) => disposition !== 'FIXED');
  assert.deepEqual(active, []);
  assert.equal(tracked.findings.length, 195);
  assert.equal(tracked.findings.every(({ disposition, suppression }) => disposition === 'FIXED' && suppression === null), true);
  // Historical FIXED entries remain valid past their original review expiry date.
  assert.equal(validatePolicy(tracked, { today: '2027-02-04' }), true);
  assert.equal(validatePolicy(tracked, { today: '2027-02-05' }), true);
  assert.equal(validatePolicy(tracked, { today: '2027-02-12' }), true);
  assert.equal(validatePolicy(tracked, { today: '2030-01-01' }), true);
  // Any non-FIXED active suppression still fails closed on or after expiresAt.
  for (const disposition of ['FALSE_POSITIVE_EXACT_SUPPRESSION', 'ACCEPTED_BOUNDED_RISK']) {
    const syntheticActive = structuredClone(tracked);
    const sample = syntheticActive.findings.find(({ identity }) => identity === 'e71e9cdfa2a3cab9116c7073ac9fd2d1872d19e5479a9121e6a34f5bf46a48f3');
    sample.disposition = disposition;
    sample.suppression = {
      kind: 'EXCLUDE_FILTER_EXACT_METHOD',
      bugPattern: sample.bugPattern,
      className: sample.className,
      methodName: sample.methodName,
      params: 'com.easysubway.datapack.adapter.out.persistence.JdbcAliasQuarantineQueueRepository,org.springframework.beans.factory.ObjectProvider',
      returns: 'void',
      reason: 'Backend #110 exact injected-collaborator identity contract.',
    };
    assert.equal(validatePolicy(syntheticActive, { today: '2027-02-04' }), true);
    assert.throws(() => validatePolicy(syntheticActive, { today: '2027-02-05' }), /finding policy is expired/);
    assert.throws(() => validatePolicy(syntheticActive, { today: '2027-02-06' }), /finding policy is expired/);
  }
  // FIX_REQUIRED findings in REMEDIATION_IN_PROGRESS also fail closed on or after expiresAt.
  const syntheticFixRequired = structuredClone(tracked);
  syntheticFixRequired.transition.phase = 'REMEDIATION_IN_PROGRESS';
  syntheticFixRequired.analysis.gradleIgnoreFailures = true;
  const fixSample = syntheticFixRequired.findings[0];
  fixSample.disposition = 'FIX_REQUIRED';
  fixSample.reason = 'Exact current SpotBugs finding requires source-level review and remediation in Backend #4.';
  fixSample.ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/4';
  fixSample.ownerIssueTitle = '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환';
  fixSample.removalCondition = 'Remove this entry when the finding disappears or Backend #4 records a root-approved exact terminal disposition.';
  fixSample.reviewTrigger = 'Review on any finding identity, source byte, analyzer toolchain, classpath, report schema, or owner-state change.';
  fixSample.expiresAt = '2027-02-05';
  fixSample.suppression = null;
  assert.equal(validatePolicy(syntheticFixRequired, { today: '2027-02-04' }), true);
  assert.throws(() => validatePolicy(syntheticFixRequired, { today: '2027-02-05' }), /finding policy is expired/);
});

test('Backend #180 realtime residual projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    '18a9102c97a9dcecf33bdc8b96df4d480ca77b8c12ef1c409b6cdbdbbd722ba1',
    'e24561a945496501149019470f0c36e1c0571cd9533742551fbbd85664c7b66f',
    '25642ed9378e9b3c9ff9120ad305ecd693a5e67a1f55fe149a44d47e2ff92a5c',
    '4d2b92a5e80a1ae590fa76101f666aced1abdcb15ed49f5f4aa8f1d550f632a5',
    'c1b5ddee1670fcc5721bfb26072bd580e30d8461dbfd77bab85f036d755b3dd7',
  ]);
  const realtime = tracked.findings.filter(({ identity }) => identities.has(identity));
  assert.deepEqual(realtime.map(({ identity }) => identity), [...identities]);
  for (const finding of realtime) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/180', '[Build][Backend][P1] realtime residual SpotBugs remediation', 'OPEN', 'Backend #180 removed this exact realtime finding with a focused source-level remediation.', 'Reopen Backend #180 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, realtime contract, analyzer, or Backend #180 evidence changes.', '2027-02-08', null],
    );
  }
});

test('Backend #196 internal route result projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    '725bd6ed3e47a6c1153fc7cd3f669358d891ca9c7ba07db970d291aac0591f9c',
    '945288a965bfd4064bbe879f9b4a4478fd27d3d5f4d0b01e9f63114198575200',
    '66182d8e77aab79b0217f583bda192e58e798c9445d1c81b9a3167c9e94529db',
    '7027220fd4ecac7172811199cca1e6f71cfe2b26bc6d81974d3433a5f471bd66',
    'c5b97d28f2f0361784c6808b5d2e7175ae8a1d8755c89f8b0c38523056d34207',
    'bc43fc55d494660bca793356d2ae8bff00ab3546248fec1649afb33744553eb4',
  ]);
  const internalRouteResult = tracked.findings.filter(
    ({ className }) => className === 'com.easysubway.route.domain.InternalRouteResult',
  );
  assert.deepEqual(internalRouteResult.map(({ identity }) => identity), [...identities]);
  for (const finding of internalRouteResult) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/196', '[Build][Backend][P1] InternalRouteResult SpotBugs remediation', 'OPEN', 'Backend #196 removed this exact internal route result finding with a focused source-level remediation.', 'Reopen Backend #196 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, internal route result contract, analyzer, or Backend #196 evidence changes.', '2027-02-10', null],
    );
  }
});

test('Backend #198 route search result projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    '18c0546adad49b991a7c3ab334a63f6c135219fc956a88b783a0371de1641010',
    '66e277ed77293f4eea8fc80bd726f5abe3aa1c90432faa7d9d8c8a1a34d433f9',
    '1f5ce76d04546aba972c265508eddf8c680b081293b3fba1d2cf2f6223e4cfd2',
    '809919b616e66de21158776f428f5c82d572e2a544c9d0f8b218c76d407aa20b',
    'a3d18f6dac851545ab26a1d5df3c1c6030f0dc8d9a5890c1e3e21d14a721ab43',
    'c7a9cc889569e4f750572da2b3ffff3394f791b07cd2cfb18c43f1105b3bbe9a',
  ]);
  const routeSearchResult = tracked.findings.filter(
    ({ className }) => className === 'com.easysubway.route.domain.RouteSearchResult',
  );
  assert.deepEqual(routeSearchResult.map(({ identity }) => identity), [...identities]);
  for (const finding of routeSearchResult) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/198', '[Build][Backend][P1] RouteSearchResult SpotBugs remediation', 'OPEN', 'Backend #198 removed this exact route search result finding with a focused defensive-copy remediation.', 'Reopen Backend #198 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, route search result contract, analyzer, or Backend #198 evidence changes.', '2027-02-10', null],
    );
  }
});

test('Backend #201 Play Integrity verdict projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    'b512d5a026618ce7d7a5c9ebb21304c3aa236d6c2905729a481f37625502056a',
    'bfcb242ad4b646a48b376f195554806d0d469b6e2a05c26732d2358c130038c9',
    '6b37495e6130f843acedfc9d100e31daff99f2eaa26a44479d97ccd7cb164818',
    '0cba2cb5768835d911631c218d155ce7e2ec2ba17649c2996726d7a08dc9ea76',
  ]);
  const playIntegrityVerdict = tracked.findings.filter(
    ({ className }) => className === 'com.easysubway.route.application.port.out.PlayIntegrityDecoder$PlayIntegrityVerdict',
  );
  assert.deepEqual(playIntegrityVerdict.map(({ identity }) => identity), [...identities]);
  for (const finding of playIntegrityVerdict) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/201', '[Build][Backend][P1] PlayIntegrityVerdict SpotBugs remediation', 'OPEN', 'Backend #201 removed this exact Play Integrity verdict finding with a focused defensive-copy remediation.', 'Reopen Backend #201 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, Play Integrity verdict contract, analyzer, or Backend #201 evidence changes.', '2027-02-10', null],
    );
  }
});

test('Backend #204 route feedback dashboard view projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    '7e7131c8e6dadb24589254e26b879f91303da27aaf38f4212a932a7df5ec6aa4',
    'aafe82ca2e54e3feb9b000b222a7c4fdaed92063910f5682ba1d50e7a844b898',
    'e049522acaef4408e9ed00c059f52cdbaf8cb318832939dc3bac5439e25613b8',
    '25dc750c258a7ca6770299cc352ad9af4904e4069720d355ef47881c31f72826',
    '6b74d92782efa6e9c135dbbc045467a7de422afddfc01319219c8238db6567cf',
    '58516585d7de8b7168e6cc8be1d97c2586c0f66e2a8ce2849aadff9ad14fc7eb',
  ]);
  const routeFeedbackDashboardView = tracked.findings.filter(
    ({ className }) => className === 'com.easysubway.route.adapter.in.web.RouteFeedbackDashboardView',
  );
  assert.deepEqual(routeFeedbackDashboardView.map(({ identity }) => identity), [...identities]);
  for (const finding of routeFeedbackDashboardView) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/204', '[Build][Backend][P1] RouteFeedbackDashboardView SpotBugs remediation', 'OPEN', 'Backend #204 removed this exact route feedback dashboard view finding with a focused defensive-copy remediation.', 'Reopen Backend #204 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, route feedback dashboard view contract, analyzer, or Backend #204 evidence changes.', '2027-02-10', null],
    );
  }
});

test('Backend #208 route search dashboard view projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const identities = new Set([
    '2a15d96f586892b37210460208cce47b47f00508c28394ff0661b6c669a252c5',
    'de09fd0765262e8204aa41a33fe7b35fc3d5641d39bc7c3b60bf8220e129ba44',
    '7296addbc76bc40ff34fc8b0c5ef67e7dfab10893176bfe068a8c4a8f5d6b48c',
    'a1da3600274b85464f759279c34d11661e7536879f2cb421c9621323e1e54f13',
    '605271074f3e0cde1bff5d6cfd10c47fe39ffe927617542bfcba41db17b2e71f',
    '3a1cc000125b94e232559e41fd95ba2b035a7faaaaf252611f8e5258d27342d8',
    'f80af52cdc62644a0aea3eca6d72efae0ba1246332f3648f406d24bb0c38ef16',
    'fd2a77196de86e554d668fedbffb20bfec9f717fe0fb100f7308542b1978b1aa',
    '947a92e7b94bb930a6e8c55407a4ae2c5b5acd723bc67277f41de16e09f6adab',
    '6e448882b57626d838af577bace53315d6315932c55ee2701078736ebf5dc63d',
    '6935b5b412a3913445bdf5abd48902a855658b656bf075a730e9d9357a6d22cf',
    '22e491623fe2c7f18342ad5a9ef9fff8d87b74bbbfae57394d13fbbdc5f99f9e',
    'cb84a3b2222a0d95f504ca72765cd2fa7d912075c87bda836830c060ef52f63f',
    '0f0f5083621a25564e76b45e8b3f9a8ecad2e9824ac5013badcf7928f0b5473a',
  ]);
  const routeSearchDashboardView = tracked.findings.filter(
    ({ className }) => className === 'com.easysubway.route.adapter.in.web.RouteSearchDashboardView',
  );
  assert.deepEqual(routeSearchDashboardView.map(({ identity }) => identity), [...identities]);
  for (const finding of routeSearchDashboardView) {
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      ['FIXED', 'https://github.com/AquilaXk/easysubway-backend/issues/208', '[Build][Backend][P1] RouteSearchDashboardView SpotBugs 14건 terminal disposition', 'OPEN', 'Backend #208 removed this exact route search dashboard view finding with a focused defensive-copy remediation.', 'Reopen Backend #208 if this exact finding or a source-equivalent replacement reappears.', 'Review this terminal decision when the exact source, route search dashboard view contract, analyzer, or Backend #208 evidence changes.', '2027-02-10', null],
    );
  }
});

test('Backend #216 RouteV2Metrics injected registry disposition is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const finding = tracked.findings.find(
    ({ identity }) => identity === '60957e4ae604cc4723282f9c71999bba29a7e3f9b4004333fea2b3c18193e3ea',
  );
  assert.deepEqual(
    [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
    [
      'FIXED',
      'https://github.com/AquilaXk/easysubway-backend/issues/332',
      '[Feat][Route][P1] Route V2 백엔드 컨트롤러, 서비스 및 레거시 서피스 완전 폐기',
      'OPEN',
      'Backend #332 removed this exact Route V2 metrics finding by decommissioning legacy Route V2 classes.',
      'Reopen Backend #332 if this exact finding or a source-equivalent replacement reappears.',
      'Review this terminal decision when the exact source, Route V2 decommissioning scope, analyzer, or Backend #332 evidence changes.',
      '2027-02-11',
      null,
    ],
  );
  const excludeFilter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(excludeFilter, /com\.easysubway\.route\.adapter\.in\.web\.RouteV2Metrics/u);
  assert.equal((excludeFilter.match(/<Match>/g) ?? []).length, 0);
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #218 realtime cancelled train list remediation is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const finding = tracked.findings.find(
    ({ identity }) => identity === 'b9168e403643e3200ade4d55153c94f5dd6f760b556efe5a700afb1a87506feb',
  );
  assert.deepEqual(
    [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
    [
      'FIXED',
      'https://github.com/AquilaXk/easysubway-backend/issues/218',
      '[Build][Backend][P1] realtime cancelled-train immutable-list SpotBugs remediation',
      'OPEN',
      'Backend #218 removed this exact realtime cancelled-train list finding with an explicit immutable snapshot after preserving normalization.',
      'Reopen Backend #218 if this exact finding or a source-equivalent replacement reappears.',
      'Review this terminal decision when the exact source, cancelled-train normalization contract, analyzer, or Backend #218 evidence changes.',
      '2027-02-11',
      null,
    ],
  );
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #220 route controller final-type remediation is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const finding = tracked.findings.find(
    ({ identity }) => identity === '0e15849ec7cbdf9c89813f1b2377c2f77c6b3402649b5f40b3fa43b4cab4bf84',
  );
  assert.deepEqual(
    [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
    [
      'FIXED',
      'https://github.com/AquilaXk/easysubway-backend/issues/220',
      '[Build][Backend][P1] RouteSearchController final-type SpotBugs remediation',
      'OPEN',
      'Backend #220 removed this exact route controller constructor finding by closing the package-private controller type to inheritance.',
      'Reopen Backend #220 if this exact finding or a source-equivalent replacement reappears.',
      'Review this terminal decision when the exact source, Spring controller construction contract, analyzer, or Backend #220 evidence changes.',
      '2027-02-11',
      null,
    ],
  );
  const controllerUrl = new URL('../../backend/src/main/java/com/easysubway/route/adapter/in/web/RouteSearchController.java', import.meta.url);
  if (existsSync(controllerUrl)) {
    const controller = readFileSync(controllerUrl, 'utf8');
    assert.match(controller, /^final class RouteSearchController \{/mu);
    assert.doesNotMatch(controller, /^public\s+final\s+class RouteSearchController\b/mu);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #224 session controller final-type remediation is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const finding = tracked.findings.find(
    ({ identity }) => identity === '5fc71aa4967ea3fa6886e2c841f6d9dc86dea8c8a11036235bd34558de5b568c',
  );
  assert.deepEqual(
    [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
    [
      'FIXED',
      'https://github.com/AquilaXk/easysubway-backend/issues/224',
      '[Build][Backend][P1] RouteV2SessionController final-type SpotBugs remediation',
      'OPEN',
      'Backend #224 removed this exact session controller constructor finding by closing the package-private controller type to inheritance.',
      'Reopen Backend #224 if this exact finding or a source-equivalent replacement reappears.',
      'Review this terminal decision when the exact source, authenticated session controller construction contract, analyzer, or Backend #224 evidence changes.',
      '2027-02-11',
      null,
    ],
  );
  const controllerUrl = new URL('../../backend/src/main/java/com/easysubway/route/adapter/in/web/RouteV2SessionController.java', import.meta.url);
  if (existsSync(controllerUrl)) {
    const controller = readFileSync(controllerUrl, 'utf8');
    assert.match(controller, /^final class RouteV2SessionController \{/mu);
    assert.doesNotMatch(controller, /^public\s+final\s+class RouteV2SessionController\b/mu);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #226 route v2 access store constructor dispositions are exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const cases = [
    '0194c7b39dcf80db0c068e653288184c2c53193de71fb0ad5aae73f84b4150c9',
    '23d7297f5cc5352a987b23570fa9ba5d0fa8eec26911e8fe6910c1aad6fa39c0',
    'e1f9e05c372bba6a8297c83cf624a300dced181324ab09b3ee4db8fadb222c03',
  ];
  for (const identity of cases) {
    const finding = tracked.findings.find((candidate) => candidate.identity === identity);
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      [
        'FIXED',
        'https://github.com/AquilaXk/easysubway-backend/issues/332',
        '[Feat][Route][P1] Route V2 백엔드 컨트롤러, 서비스 및 레거시 서피스 완전 폐기',
        'OPEN',
        'Backend #332 removed this exact Route V2 access store finding by decommissioning legacy Route V2 classes.',
        'Reopen Backend #332 if this exact finding or a source-equivalent replacement reappears.',
        'Review this terminal decision when the exact source, Route V2 decommissioning scope, analyzer, or Backend #332 evidence changes.',
        '2027-02-11',
        null,
      ],
    );
  }
  const excludeFilter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(excludeFilter, /com\.easysubway\.route\.adapter\.out\.persistence\.JdbcRouteV2AccessStore/u);
  assert.equal((excludeFilter.match(/<Match>/g) ?? []).length, 0);
  const sourceUrl = new URL('../../backend/src/main/java/com/easysubway/route/adapter/out/persistence/JdbcRouteV2AccessStore.java', import.meta.url);
  if (existsSync(sourceUrl)) {
    const source = readFileSync(sourceUrl, 'utf8');
    assert.match(source, /^public class JdbcRouteV2AccessStore implements RouteV2AccessStore \{/mu);
    assert.doesNotMatch(source, /^public\s+final\s+class JdbcRouteV2AccessStore\b/mu);
    assert.equal((source.match(/@Transactional/g) ?? []).length, 2);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #230 route v2 planner dispositions are exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const cases = [
    '8ef83b7dce2409c89e0e607710aa5bb4113ce41597b6adfa3cc0d1daf1b8198e',
    '16bc2429304524e4919cdaad5456ef21201a61853419dd4ea7ed9af9ce556015',
  ];
  for (const identity of cases) {
    const finding = tracked.findings.find((candidate) => candidate.identity === identity);
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      [
        'FIXED',
        'https://github.com/AquilaXk/easysubway-backend/issues/332',
        '[Feat][Route][P1] Route V2 백엔드 컨트롤러, 서비스 및 레거시 서피스 완전 폐기',
        'OPEN',
        'Backend #332 removed this exact Route V2 planner finding by decommissioning legacy Route V2 classes.',
        'Reopen Backend #332 if this exact finding or a source-equivalent replacement reappears.',
        'Review this terminal decision when the exact source, Route V2 decommissioning scope, analyzer, or Backend #332 evidence changes.',
        '2027-02-11',
        null,
      ],
    );
  }
  const excludeFilter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(excludeFilter, /com\.easysubway\.route\.application\.service\.RouteV2Planner/u);
  assert.equal((excludeFilter.match(/<Match>/g) ?? []).length, 0);
  const sourceUrl = new URL('../../backend/src/main/java/com/easysubway/route/application/service/RouteV2Planner.java', import.meta.url);
  if (existsSync(sourceUrl)) {
    const source = readFileSync(sourceUrl, 'utf8');
    assert.match(source, /^public class RouteV2Planner implements RouteV2SearchUseCase \{/mu);
    assert.doesNotMatch(source, /^public\s+final\s+class RouteV2Planner\b/mu);
    assert.match(source, /return updates == null\s*\? TimetableRealtimeUpdates\.unavailable\("REALTIME_OVERLAY_UNAVAILABLE"\)\s*:\s*updates;/u);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #234 route search service constructor dispositions are exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const cases = [
    {
      identity: '093896db4fadc5fbfaa8fc5945bc3c29c10581f6e502c2512fccedb7d565e2ba',
      params: 'com.easysubway.route.application.port.out.LoadRouteSearchPort,com.easysubway.route.application.port.out.SaveRouteSearchPort,com.easysubway.transit.application.port.out.LoadTransitMasterPort',
    },
    {
      identity: '1528f735d8a2cb23c9c50e1a275d74b716652415a7c8b0cdc1acb23e537121a9',
      params: 'com.easysubway.route.application.port.out.LoadRouteSearchPort,com.easysubway.route.application.port.out.SaveRouteSearchPort,com.easysubway.transit.application.port.out.LoadTransitMasterPort,java.time.Clock',
    },
    {
      identity: '167a8027f32711e02e2d3c0b09bc9c0e70dd4ca47b7febbc3f2d51f2b361bad3',
      params: 'com.easysubway.route.application.port.out.LoadRouteSearchPort,com.easysubway.route.application.port.out.SaveRouteSearchPort,com.easysubway.transit.application.port.out.LoadTransitMasterPort,java.time.Clock,com.easysubway.route.application.port.out.RealtimeArrivalResolver',
    },
  ];
  for (const expected of cases) {
    const finding = tracked.findings.find((candidate) => (candidate.rebinding?.foundationIdentity ?? candidate.identity) === expected.identity);
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      [
        'FIXED',
        'https://github.com/AquilaXk/easysubway-backend/issues/234',
        '[Build][Backend][P1] RouteSearchService exact-constructor SpotBugs disposition',
        'OPEN',
        'Backend #234 removed this exact route search service constructor finding by closing the non-proxied service class as final.',
        'Reopen Backend #234 if this exact finding or a source-equivalent replacement reappears.',
        'Review this terminal decision when the exact source, Spring service construction contract, analyzer, or Backend #234 evidence changes.',
        '2027-02-11',
        null,
      ],
    );
  }
  const excludeFilter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(excludeFilter, /com\.easysubway\.route\.application\.service\.RouteSearchService/u);
  assert.equal((excludeFilter.match(/<Match>/g) ?? []).length, 0);
  const sourceUrl = new URL('../../backend/src/main/java/com/easysubway/route/application/service/RouteSearchService.java', import.meta.url);
  if (existsSync(sourceUrl)) {
    const source = readFileSync(sourceUrl, 'utf8');
    assert.match(source, /^public final class RouteSearchService implements RouteSearchUseCase \{/mu);
    assert.doesNotMatch(source, /requireFeedbackPort/u);
    assert.equal(digest(source), '686e4201d6aac32a271f6288a19703a826d55ef32d9af2b3035f2d6b29704687');
  }
  for (const [foundationIdentity, previousIdentity, identity] of [
    ['093896db4fadc5fbfaa8fc5945bc3c29c10581f6e502c2512fccedb7d565e2ba', 'c1651aaa0b976cbe217437d4d45b46e33272f705b97344f8aee70dc00db52ad2', '3531d350aa7952e8e5c785b665ae4b757d9d96912870484b978347747aadf833'],
    ['1528f735d8a2cb23c9c50e1a275d74b716652415a7c8b0cdc1acb23e537121a9', '6d363e7038fda11a8b656c025553c23317f420734899083016376d3933e15037', '9278d36ef5f0f634ee294f6405cc8c695b56c0ed20d6fd7b05d2d7a9f66da4fd'],
    ['167a8027f32711e02e2d3c0b09bc9c0e70dd4ca47b7febbc3f2d51f2b361bad3', '379b0d6e59c8952df45d8aca6fed090aa493e26047eb26faa301c3098500eed9', '0e1c608cc4bb365e46dac3ac1637db8216e0fc2fcd611ba3a1029ecb0574a340'],
  ]) {
    const finding = tracked.findings.find((candidate) => candidate.identity === identity);
    assert.deepEqual([finding.sourceSha256, finding.rebinding], ['0257ef3d2e9036463b2196d869bc2200b19a071514d90d503b9fcd5bb5033174', { foundationIdentity, previousIdentity, reviewIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/534', reason: 'Remediation commit updated method bodies only in com.easysubway.route.application.service.RouteSearchService without changing constructor signature or fail-fast initialization; existing CT_CONSTRUCTOR_THROW suppression remains valid.' }]);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #237 JDBC route search repository remediation is source-complete', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const constructorCases = [
    {
      identity: '0f2bad439027143868dc6bbad2e1b507a23c979977dacb527f7347f790374010',
      params: 'javax.sql.DataSource,com.fasterxml.jackson.databind.ObjectMapper',
    },
    {
      identity: '229ae32908060789dd99fcd681b11a8a92c260e5aff58d57536bc636227621e4',
      params: 'org.springframework.jdbc.core.JdbcTemplate',
    },
    {
      identity: '18aa99be5a2668cc6485abd3af50a745c399747cb5de78c1725cae80b2aa76b8',
      params: 'org.springframework.jdbc.core.JdbcTemplate,com.fasterxml.jackson.databind.ObjectMapper',
    },
  ];
  for (const expected of constructorCases) {
    const finding = tracked.findings.find((candidate) => (candidate.rebinding?.foundationIdentity ?? candidate.identity) === expected.identity);
    assert.deepEqual(
      [finding.disposition, finding.ownerIssueUrl, finding.ownerIssueTitle, finding.ownerIssueState, finding.reason, finding.removalCondition, finding.reviewTrigger, finding.expiresAt, finding.suppression],
      [
        'FIXED',
        'https://github.com/AquilaXk/easysubway-backend/issues/237',
        '[Build][Backend][P1] JdbcRouteSearchRepository SpotBugs remediation',
        'OPEN',
        'Backend #237 resolved this constructor finding by delegating dialect detection to shared JdbcDatabaseDialect.detect.',
        'Reopen Backend #237 if this exact finding or a source-equivalent replacement reappears.',
        'Review this decision on source/member identity, Spring repository proxy/exception-translation semantics, analyzer, or Backend #237 owner-state change.',
        '2027-02-11',
        null,
      ],
    );
  }
  const aggregate = tracked.findings.find(({ identity, rebinding }) => (rebinding?.foundationIdentity ?? identity) === '4deadab6b3c471e871af1c461c8ea32c74e2e580abd1cd1ade1a7f92a22d5bb0');
  assert.deepEqual(
    [aggregate.disposition, aggregate.ownerIssueUrl, aggregate.ownerIssueTitle, aggregate.ownerIssueState, aggregate.reason, aggregate.removalCondition, aggregate.reviewTrigger, aggregate.expiresAt, aggregate.suppression],
    [
      'FIXED',
      'https://github.com/AquilaXk/easysubway-backend/issues/237',
      '[Build][Backend][P1] JdbcRouteSearchRepository SpotBugs remediation',
      'OPEN',
      'Backend #237 removed this exact aggregate null-dereference finding with an explicit fail-closed requireFeedbackCountSummary guard.',
      'Reopen Backend #237 if this exact finding or a source-equivalent replacement reappears.',
      'Review this terminal decision when the exact source, aggregate SQL/mapper contract, analyzer, or Backend #237 evidence changes.',
      '2027-02-11',
      null,
    ],
  );
  const excludeFilter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.doesNotMatch(excludeFilter, /com\.easysubway\.route\.adapter\.out\.persistence\.JdbcRouteSearchRepository/u);
  assert.doesNotMatch(excludeFilter, /NP_NULL_ON_SOME_PATH_FROM_RETURN_VALUE/u);
  assert.equal((excludeFilter.match(/<Match>/g) ?? []).length, 0);
  const source = readFileSync(new URL('../../backend/src/main/java/com/easysubway/route/adapter/out/persistence/JdbcRouteSearchRepository.java', import.meta.url), 'utf8');
  assert.equal(digest(source), '25ca61bee975f544dab78d45614ab047385dd277d2e7ae57bbf72d0b54a304dd');
  assert.match(source, /JdbcDatabaseDialect\.detect\(jdbcTemplate\)/u);
  assert.match(source, /RouteFeedbackDashboardSummary countSummary = requireFeedbackCountSummary\(/u);
  const repositoryRebindings = [
    ['0f2bad439027143868dc6bbad2e1b507a23c979977dacb527f7347f790374010', '3d32218dc5946449eef16f96cc52b804121204dea218e4f9c040c884bfb386ee', 'fb274302454594548a5d8c49c43709dc3ebf1e9ea2568d63649e40066b6360ab', '1725a01a56f0b37eacf32c929c75adb90a33a3b089a3f845d4e091a2fa1f326f', 'summarizeRouteFeedbacks null 가드(requireFeedbackCountSummary) 추가 후에도 기존 생성자 Dialect 초기화·fail-fast 경계는 불변'],
    ['229ae32908060789dd99fcd681b11a8a92c260e5aff58d57536bc636227621e4', '462184ad66281d953c0d68f9b461b662e00d8e931fd7a4ace8d7007dbc7bb0d5', '8fd988828d152f5edf46129c95b1139d6c8153d7a96ea144a4fcc3f937e57f06', '1725a01a56f0b37eacf32c929c75adb90a33a3b089a3f845d4e091a2fa1f326f', 'summarizeRouteFeedbacks null 가드(requireFeedbackCountSummary) 추가 후에도 기존 생성자 Dialect 초기화·fail-fast 경계는 불변'],
    ['18aa99be5a2668cc6485abd3af50a745c399747cb5de78c1725cae80b2aa76b8', '53d83c7dd3f3ea721d2518d79c586ac054172169b2db45f1ce8cb9194eee1040', '18e476f553fecc3af22898380ed6c7af4e99a9ed206bd7edfa7e5e97bf31eb53', '1725a01a56f0b37eacf32c929c75adb90a33a3b089a3f845d4e091a2fa1f326f', 'summarizeRouteFeedbacks null 가드(requireFeedbackCountSummary) 추가 후에도 기존 생성자 Dialect 초기화·fail-fast 경계는 불변'],
    ['4deadab6b3c471e871af1c461c8ea32c74e2e580abd1cd1ade1a7f92a22d5bb0', '6b8fa5cf0b8affc4c4c91081f8f0213a07d31f58f29ed3fcfb7f25073e921388', '3deb01a6312c4c0cbfd406264b5fbf306904615a4e89f11d9938bf1bc4de2296', 'efba5880aa914a72e2247611ac41dfe80e5a3ef59874140f265270f1113ba236', '대시보드 조회 ResultSetExtractor 사전 용량 할당 후에도 단일 행 비널 집계 쿼리 및 매퍼 계약은 불변'],
  ];
  for (const [foundationIdentity, previousIdentity, identity, expectedSourceSha256, reason] of repositoryRebindings) {
    const finding = tracked.findings.find((candidate) => candidate.identity === identity);
    assert.deepEqual([finding.sourceSha256, finding.rebinding], [expectedSourceSha256, { foundationIdentity, previousIdentity, reviewIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/237', reason }]);
  }
  assert.doesNotMatch(source, /^public\s+final\s+class JdbcRouteSearchRepository\b/mu);
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #240 route v2 session service remediation is source-complete', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const sourceUrl = new URL('../../backend/src/main/java/com/easysubway/route/application/service/RouteV2SessionService.java', import.meta.url);
  if (existsSync(sourceUrl)) {
    const source = readFileSync(sourceUrl, 'utf8');
    assert.match(source, /^public final class RouteV2SessionService \{/mu);
    assert.match(source, /if \(decodedRequestHash == null\) \{\s*return false;\s*\}/u);
    assert.match(source, /catch \(IllegalArgumentException exception\) \{\s*return false;\s*\}/u);
    assert.doesNotMatch(source, /IllegalArgumentException \| NullPointerException/u);
  }
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
});

test('Backend #110 datapack projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const datapack = tracked.findings.filter(({ sourcePath }) => sourcePath.includes('/datapack/'));
  assert.equal(datapack.length, 26);
  assert.equal(new Set(datapack.map(({ sourcePath }) => sourcePath)).size, 14);
  assert.equal(digest(`${JSON.stringify(datapack.map(({ identity }) => identity))}\n`), '342eaf7d8803ccc29fdc456ba7fc753de348aca25020ac1ae66abdd772d2d6c5');
  const callbackServiceSource = readFileSync(new URL('../../backend/src/main/java/com/easysubway/datapack/application/service/DatapackReleaseCallbackService.java', import.meta.url), 'utf8');
  assert.equal(digest(callbackServiceSource), '1c1487963e49e96b6e721f061ede5cd6f9867ff1704dd4b1ca31865f6261e050');
  const callbackServiceReason = 'Backend #456 adds the git-origin release callback observation path inside existing methods only; the constructor signature, injected collaborators, and fail-fast initialization are unchanged, so the reviewed suppression decision still holds.';
  const callbackFixed = tracked.findings.find((candidate) => candidate.identity === 'f42d19dcdeb36138b6af96ed1ff5c0fe6ffcee6b42cb19ae17094b4c328a7870');
  assert.equal(callbackFixed.disposition, 'FIXED');
  assert.equal(callbackFixed.suppression, null);
  assert.deepEqual([callbackFixed.sourceSha256, callbackFixed.rebinding], ['4315d4f891f2d310e249c9e14ad5f5556e8a55c11665351d3da3641906e7d604', { foundationIdentity: 'e756d45a0c245a2c2d154af8b6d799138843eb2b0c1da0825f2906abfd45c0f9', previousIdentity: 'e756d45a0c245a2c2d154af8b6d799138843eb2b0c1da0825f2906abfd45c0f9', reviewIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/456', reason: callbackServiceReason }]);
  const callbackEi = tracked.findings.find((candidate) => candidate.identity === '6b884331c2cc8351ecfbac47b0cc72a68ba364ed90cc9574caf7d680fe71c63f');
  assert.equal(callbackEi.disposition, 'FIXED');
  assert.equal(callbackEi.suppression, null);
  assert.deepEqual([callbackEi.sourceSha256, callbackEi.rebinding], ['7061f1e936daf690b598d85ff4c06711550808eb7cee791a6b60941cd90c435a', { foundationIdentity: '803f2ed93ad115bb593727716549a542496ddab5a638087a12373973dd007a53', previousIdentity: '7585967f5ef2c2e96bb4fbe7ce35ae54b41256a04d8203d8b3b276d6f923688b', reviewIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/110', reason: 'Moving Clock-provider resolution out of the constructor into InitializingBean/lazy initialization keeps constructor signature, injected collaborator identity, and fail-fast startup semantics unchanged.' }]);
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
  const datapackDialectFixedIds = new Set([
    '9c070c102dff1479daea94f88fba0e4db51236d001260cf5c66bf40801dcacea',
    'fe9a3028ea2a5709ce89f544b7b646be5463540db2383cda5639699e31f759e0',
    '563971175bab829dcbf3d2b488988d7d9a910a7dcafa565b12e72d3f7de0be9c',
  ]);
  const datapackClockFixedIds = new Set([
    '3f44611a38c20497b9286921ff4550669f408f30d5035969b26056d91c035c31',
    '88f27add2b0c71b6264374eb8f6f314760f1d9a5d49b7c32956335b21b2958be',
    'e231b531573266eb3ed325ea1cf71fdefef85266875d3f74c561f28603bd070b',
    'c078e6294723c32cec693ab0cf498adfa6fbd8961c50e8a48eab4da6b500f267',
    'f42d19dcdeb36138b6af96ed1ff5c0fe6ffcee6b42cb19ae17094b4c328a7870',
    '14f3b68bbc1aac47345b3b6eaf8666d0611a6038f7278d30edd51ff3f30ffb40',
    '7d35089a4af71cbee7da97424cb69e9addbec5368e4c31ff1a9ab596cc262a38',
    'a4c881309cc261b54512ebbf8f7db18afe62315ab39243e7644372c4274fbf74',
  ]);
  const datapackDataSourceFixedIds = new Set([
    '1e00e0fd754697df89538b10e57706f3bd37317918d3d6b3b50ceec68fe62116',
    'c6080f9348f06acba7ae0f91ed4e2d8bcd6551580b235e6facb7403ec715af34',
  ]);
  const datapackPackagePrivateCtorFixedIds = new Set([
    'e71e9cdfa2a3cab9116c7073ac9fd2d1872d19e5479a9121e6a34f5bf46a48f3',
    'c4e00d9742438ea15a82cb799a7f35ba2edff4c7b57dc732e1f4900aa63062e6',
    '6b884331c2cc8351ecfbac47b0cc72a68ba364ed90cc9574caf7d680fe71c63f',
    'ce33a7798594ac2d368fa2d42bc1c41ba9e1d03b8321f7b5092e0a4fb14e8dcd',
    'd77d3ffb3ac29f0b4c0e32fc10bc85401d006af9e707f7a57ac808205eadd6d7',
  ]);
  const fixed = datapack.filter(({ disposition }) => disposition === 'FIXED');
  assert.deepEqual(fixed.map(({ identity }) => identity), [
    '30367077cf83fee1701731d5fbcfb719c0bed1d3193637bc82c085ddb2d23c27',
    '9c070c102dff1479daea94f88fba0e4db51236d001260cf5c66bf40801dcacea',
    'fe9a3028ea2a5709ce89f544b7b646be5463540db2383cda5639699e31f759e0',
    '3f44611a38c20497b9286921ff4550669f408f30d5035969b26056d91c035c31',
    '563971175bab829dcbf3d2b488988d7d9a910a7dcafa565b12e72d3f7de0be9c',
    '1e00e0fd754697df89538b10e57706f3bd37317918d3d6b3b50ceec68fe62116',
    'c6080f9348f06acba7ae0f91ed4e2d8bcd6551580b235e6facb7403ec715af34',
    'd233aa50bd7f69d165daa6336008536ec372c51d9739a669c7d202dac64bd481',
    '6105aefe9ddc33aa82dc2dbc1dec6e4913558a4b4d00f4ba5f86e4583c8e0a57',
    '20f57710c70f578826127d148bcb6fff9ddf182b5a0919da897fdbada2e20546',
    '90c28725d7010af274f86071b28b259a19b6e2102d211ad03450a5ef289aa0dc',
    '88f27add2b0c71b6264374eb8f6f314760f1d9a5d49b7c32956335b21b2958be',
    'e71e9cdfa2a3cab9116c7073ac9fd2d1872d19e5479a9121e6a34f5bf46a48f3',
    'e231b531573266eb3ed325ea1cf71fdefef85266875d3f74c561f28603bd070b',
    'c4e00d9742438ea15a82cb799a7f35ba2edff4c7b57dc732e1f4900aa63062e6',
    'c078e6294723c32cec693ab0cf498adfa6fbd8961c50e8a48eab4da6b500f267',
    'f42d19dcdeb36138b6af96ed1ff5c0fe6ffcee6b42cb19ae17094b4c328a7870',
    '6b884331c2cc8351ecfbac47b0cc72a68ba364ed90cc9574caf7d680fe71c63f',
    '14f3b68bbc1aac47345b3b6eaf8666d0611a6038f7278d30edd51ff3f30ffb40',
    'ce33a7798594ac2d368fa2d42bc1c41ba9e1d03b8321f7b5092e0a4fb14e8dcd',
    '7d35089a4af71cbee7da97424cb69e9addbec5368e4c31ff1a9ab596cc262a38',
    '4941a4608478119880533d617f893754458f13e5b371e6cfd075ca9cca760159',
    '5f5ec41ebe3aec475b10f2d06339d94d0ef9dd8d4602f410a4479c63bd8f54ab',
    'a4c881309cc261b54512ebbf8f7db18afe62315ab39243e7644372c4274fbf74',
    '7c6a0f5f702611cb911dd551d68158e6680b3bd981557ea2fd51c3a0d937b110',
    'd77d3ffb3ac29f0b4c0e32fc10bc85401d006af9e707f7a57ac808205eadd6d7',
  ]);
  const ct = datapack.filter(({ bugPattern, disposition }) => bugPattern === 'CT_CONSTRUCTOR_THROW' && disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION');
  const di = datapack.filter(({ bugPattern, disposition }) => bugPattern === 'EI_EXPOSE_REP2' && disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION');
  assert.equal(ct.length, 0);
  assert.equal(di.length, 0);
  for (const finding of datapack) {
    assert.equal(finding.ownerIssueUrl, 'https://github.com/AquilaXk/easysubway-backend/issues/110');
    assert.equal(finding.ownerIssueTitle, '[Build][Backend][P1] datapack domain SpotBugs remediation');
    assert.equal(finding.ownerIssueState, 'OPEN');
    assert.equal(finding.expiresAt, '2027-02-05');
  }
  for (const finding of fixed) {
    if (datapackDialectFixedIds.has(finding.identity)) {
      assert.equal(finding.reason, 'Backend #110 resolved this constructor finding by delegating dialect detection to shared JdbcDatabaseDialect.detect.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this decision on constructor source/signature, startup wiring, exception semantics, analyzer, or Backend #110 owner-state change.');
    } else if (datapackDataSourceFixedIds.has(finding.identity)) {
      assert.equal(finding.reason, 'Backend #110 removed this exact datapack-domain finding by accepting DataSource on the public constructor and wrapping new JdbcTemplate(dataSource) (package-private JdbcTemplate constructor kept for same-package unit tests).');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack contract, analyzer, or Backend #110 evidence changes.');
    } else if (datapackClockFixedIds.has(finding.identity)) {
      assert.equal(finding.reason, 'Backend #110 removed this exact constructor finding by moving Clock-provider resolution into InitializingBean lifecycle initialization.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack constructor lifecycle contract, analyzer, or Backend #110 evidence changes.');
    } else if (datapackPackagePrivateCtorFixedIds.has(finding.identity)) {
      assert.equal(finding.reason, 'Backend #110 removed this exact datapack-domain finding by narrowing the injected Spring service constructor to package-private while preserving CGLIB transactional proxy compatibility.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack contract, analyzer, or Backend #110 evidence changes.');
    } else if (finding.identity === '7c6a0f5f702611cb911dd551d68158e6680b3bd981557ea2fd51c3a0d937b110') {
      assert.equal(finding.reason, 'Backend #110 removed this exact datapack-domain finding by snapshotting the ObjectMapper reader in the constructor instead of retaining the mutable mapper.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack contract, analyzer, or Backend #110 evidence changes.');
    } else if (finding.identity === '30367077cf83fee1701731d5fbcfb719c0bed1d3193637bc82c085ddb2d23c27') {
      assert.equal(finding.reason, 'Backend #110 removed this exact datapack-domain finding by narrowing DatapackRollbackApprovalApiController and its constructor to package-private final like sibling web controllers.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack contract, analyzer, or Backend #110 evidence changes.');
    } else {
      assert.equal(finding.reason, 'Backend #110 removed this exact datapack-domain finding with a focused source-level remediation.');
      assert.equal(finding.removalCondition, 'Reopen Backend #110 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, datapack contract, analyzer, or Backend #110 evidence changes.');
    }
    assert.equal(finding.suppression, null);
  }
  for (const finding of ct) {
    assert.equal(finding.reason, 'Backend #110 reviewed this constructor as intentional fail-fast datapack infrastructure initialization; no partially initialized instance escapes.');
    assert.equal(finding.removalCondition, 'Remove this exact suppression when this constructor no longer performs the reviewed fail-fast initialization.');
    assert.equal(finding.reviewTrigger, 'Review this decision on constructor source/signature, startup wiring, exception semantics, analyzer, or Backend #110 owner-state change.');
    assert.equal(finding.suppression.reason, 'Backend #110 exact fail-fast datapack constructor initialization.');
  }
  for (const finding of di) {
    assert.equal(finding.reason, 'Backend #110 verified that this constructor intentionally retains the injected collaborator identity; it is behavior infrastructure, not caller-owned value data.');
    assert.equal(finding.removalCondition, 'Remove this exact suppression when the constructor no longer retains this collaborator or the dependency becomes a copyable value contract.');
    assert.equal(finding.reviewTrigger, 'Review this decision on collaborator type/identity/mutability, constructor wiring, source/member, analyzer, or Backend #110 owner-state change.');
    assert.equal(finding.suppression.reason, 'Backend #110 exact injected-collaborator identity contract.');
  }
  for (const finding of [...ct, ...di]) {
    assert.equal(Object.keys(finding.suppression).join('|'), 'kind|bugPattern|className|methodName|params|returns|reason');
    assert.equal(finding.suppression.kind, 'EXCLUDE_FILTER_EXACT_METHOD');
    assert.equal(finding.suppression.bugPattern, finding.bugPattern);
    assert.equal(finding.suppression.className, finding.className);
    assert.equal(finding.suppression.methodName, finding.methodName);
  }
  assert.equal((readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8').match(/<Match>/g) ?? []).length, 0);
});

test('Backend #113 admin operator quality projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const partition = tracked.findings.filter(({ sourcePath }) => /^backend\/src\/main\/java\/com\/easysubway\/(?:admin|operator|quality)\//.test(sourcePath));
  assert.equal(partition.length, 46);
  assert.equal(new Set(partition.map(({ sourcePath }) => sourcePath)).size, 13);
  assert.equal(digest(`${JSON.stringify(partition.map(({ identity }) => identity))}\n`), 'e48b3b055c3f7c64e1d9f18ea463866136999d77f0ee7a953dc9fae0e15be7b0');
  const fixed = partition.filter(({ disposition }) => disposition === 'FIXED');
  const ct = partition.filter(({ bugPattern, disposition }) => bugPattern === 'CT_CONSTRUCTOR_THROW' && disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION');
  const di = partition.filter(({ bugPattern, disposition }) => bugPattern === 'EI_EXPOSE_REP2' && disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION');
  assert.equal(fixed.length, 46);
  assert.equal(ct.length, 0);
  assert.equal(di.length, 0);
  const adminDialectFixedIds = new Set([
    'aca97cb8805a532b493732aeb016957f2a9a72de7a28980129fa8cab5e9a99dd',
    '1bfcb8781dd07806062b316bd78a73f582331a0902a3ce7c1f7fb2c0a24b2a37',
  ]);
  for (const finding of partition) {
    assert.equal(finding.ownerIssueUrl, 'https://github.com/AquilaXk/easysubway-backend/issues/113');
    assert.equal(finding.ownerIssueTitle, '[Build][Backend][P1] admin·operator·quality SpotBugs remediation');
    assert.equal(finding.ownerIssueState, 'OPEN');
    assert.equal(finding.expiresAt, '2027-02-06');
  }
  for (const finding of fixed) {
    if (adminDialectFixedIds.has(finding.identity)) {
      assert.equal(finding.reason, 'Backend #113 resolved this constructor finding by delegating dialect detection to shared JdbcDatabaseDialect.detect.');
      assert.equal(finding.removalCondition, 'Reopen Backend #113 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this decision on constructor source/signature, JDBC startup wiring, exception timing, analyzer, or Backend #113 owner-state change.');
    } else if (finding.sourcePath === 'backend/src/main/java/com/easysubway/admin/errors/application/service/ErrorEventAsyncWriter.java') {
      assert.equal(finding.reason, 'Backend #113 removed this exact admin/operator/quality finding by narrowing the injected collaborator to the write-only ErrorEventOccurrenceWriter port.');
      assert.equal(finding.removalCondition, 'Reopen Backend #113 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, admin/operator/quality contract, analyzer, or Backend #113 evidence changes.');
    } else {
      assert.equal(finding.reason, 'Backend #113 removed this exact admin/operator/quality finding with a focused source-level remediation.');
      assert.equal(finding.removalCondition, 'Reopen Backend #113 if this exact finding or a source-equivalent replacement reappears.');
      assert.equal(finding.reviewTrigger, 'Review this terminal decision when the exact source, admin/operator/quality contract, analyzer, or Backend #113 evidence changes.');
    }
    assert.equal(finding.suppression, null);
  }
  for (const finding of di) {
    assert.equal(finding.reason, 'Backend #113 verified that ErrorEventAsyncWriter intentionally retains the injected repository identity for async persistence; it is behavior infrastructure, not caller-owned value data.');
    assert.equal(finding.removalCondition, 'Remove this exact suppression when the writer no longer retains this repository or the dependency becomes a copyable value contract.');
    assert.equal(finding.reviewTrigger, 'Review this decision on repository identity/mutability, async wiring, source/member, analyzer, or Backend #113 owner-state change.');
    assert.equal(finding.suppression.reason, 'Backend #113 exact ErrorEventRepository injected-collaborator identity contract.');
  }
  for (const finding of ct) {
    assert.equal(finding.reason, 'Backend #113 reviewed these constructors as intentional fail-fast JDBC dialect initialization; no partially initialized repository escapes.');
    assert.equal(finding.removalCondition, 'Remove this exact suppression when the constructors no longer perform the reviewed dialect initialization.');
    assert.equal(finding.reviewTrigger, 'Review this decision on constructor source/signature, JDBC startup wiring, exception timing, analyzer, or Backend #113 owner-state change.');
    assert.equal(finding.suppression.reason, 'Backend #113 exact fail-fast AdminMetricDaily JDBC dialect initialization.');
  }
  assert.deepEqual([...ct, ...di].map(({ suppression }) => [suppression.bugPattern, suppression.className, suppression.methodName, suppression.params, suppression.returns]), []);
  for (const finding of [...ct, ...di]) {
    assert.deepEqual(Object.keys(finding.suppression), ['kind', 'bugPattern', 'className', 'methodName', 'params', 'returns', 'reason']);
    assert.equal(finding.suppression.kind, 'EXCLUDE_FILTER_EXACT_METHOD');
  }
});

test('Backend #116 remaining non-realtime projection is exact', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const admittedPaths = new Set([
    'backend/src/main/java/com/easysubway/ads/adapter/in/web/AdminAdsPageController.java',
    'backend/src/main/java/com/easysubway/ads/adapter/out/persistence/JdbcAdRepository.java',
    'backend/src/main/java/com/easysubway/favorite/adapter/out/persistence/JdbcFavoriteRouteRepository.java',
    'backend/src/main/java/com/easysubway/favorite/application/service/FavoriteFacilityService.java',
    'backend/src/main/java/com/easysubway/favorite/application/service/FavoriteRouteService.java',
    'backend/src/main/java/com/easysubway/favorite/application/service/FavoriteStationService.java',
    'backend/src/main/java/com/easysubway/field/adapter/out/persistence/JdbcFieldVerificationSessionRepository.java',
    'backend/src/main/java/com/easysubway/field/domain/FieldVerificationSession.java',
    'backend/src/main/java/com/easysubway/health/application/service/HealthCheckService.java',
    'backend/src/main/java/com/easysubway/notice/adapter/out/persistence/JdbcServiceNoticeRepository.java',
    'backend/src/main/java/com/easysubway/notification/adapter/out/persistence/JdbcNotificationPreferenceRepository.java',
    'backend/src/main/java/com/easysubway/notification/adapter/out/persistence/JdbcPushNotificationOutboxRepository.java',
    'backend/src/main/java/com/easysubway/notification/application/port/in/ResendPushNotificationsCommand.java',
    'backend/src/main/java/com/easysubway/train/adapter/in/web/TrainSearchContractController.java',
    'backend/src/main/java/com/easysubway/train/adapter/in/web/TrainSearchRateLimitFilter.java',
    'backend/src/main/java/com/easysubway/train/adapter/out/persistence/JdbcTrainSearchCache.java',
    'backend/src/main/java/com/easysubway/transit/adapter/out/persistence/JdbcTransitMasterOverrideRepository.java',
    'backend/src/main/java/com/easysubway/transit/domain/SimplifiedStationLayout.java',
    'backend/src/main/java/com/easysubway/transit/domain/StationWithLines.java',
    'backend/src/main/java/com/easysubway/transit/domain/TransitRegionSummary.java',
    'backend/src/main/java/com/easysubway/user/application/service/UserDataDeletionService.java',
  ]);
  const partition = tracked.findings.filter(({ sourcePath }) => admittedPaths.has(sourcePath));
  assert.equal(partition.length, 34);
  assert.equal(new Set(partition.map(({ sourcePath }) => sourcePath)).size, 21);
  assert.equal(digest(`${JSON.stringify(partition.map(({ identity }) => identity))}\n`), 'b52b62018b6048f5f0a3f2c452c4f28f4437670c6738930123f78eb92cdce0cf');
  assert.equal(partition.filter(({ disposition }) => disposition === 'FIXED').length, 34);
  assert.equal(partition.filter(({ disposition }) => disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION').length, 0);
  assert.deepEqual(reconcileLedger(tracked, tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
  const transitFix = partition.find(({ identity }) => identity === '95314f1f0a737e7d376b637c207324ddc186225d02584b6b3e3a03d274994f30');
  assert.deepEqual([transitFix.ownerIssueUrl, transitFix.ownerIssueTitle, transitFix.disposition, transitFix.suppression], [
    'https://github.com/AquilaXk/easysubway-backend/issues/151',
    '[Fix][Backend][Transit][P1] PostgreSQL 마스터 override 동시 최초 저장 원자화',
    'FIXED',
    null,
  ]);
  const backend116 = partition.filter(({ ownerIssueUrl }) => ownerIssueUrl === 'https://github.com/AquilaXk/easysubway-backend/issues/116');
  assert.equal(backend116.length, 33);
  for (const finding of backend116) {
    assert.equal(finding.ownerIssueUrl, 'https://github.com/AquilaXk/easysubway-backend/issues/116');
    assert.equal(finding.ownerIssueTitle, '[Build][Backend][P1] remaining non-realtime domain SpotBugs remediation');
    assert.equal(finding.ownerIssueState, 'OPEN');
    assert.equal(finding.expiresAt, '2027-02-06');
  }
  const backend116DialectFixedIds = new Set([
    'd04ba6a5f759d50b102d8e80aaa6c34912cf4fa30c83d95c74cd7bf6005ddcd8',
    '56c5dbc336e1f1fb74ea539c7fbf7a7e95ef330c41280ccba1231fe68036c97d',
    '1a197a6f704c83fdf41e3b9af4f13c1e80f33790650db995585e917b39793969',
    '954308d25fd8c2487ae36599236180b7504778df418f0a880a08bdb14193cc13',
    '93151e5f356617a052669fb37d3c9ef0eab962f7c3bbe6585f08eb47262ef6b5',
    'e0afde548296a09f02dcca8e146676459c87649e4d2265781b56aedbf7a6e5b3',
    'c0060440ad90928c45c9448d158197598bdbac6a67f3836eb9a00d6883059d52',
    'a7edf630ac6f01283496d6d7ce8be03b4706e467b43232fabc77bf807405bf3a',
    '49e3fe9c3e98e5bbbbc603b0d0dceecce225846a766690ef170ba30c34cbe6d5',
  ]);
  const fixed = backend116.filter(({ disposition }) => disposition === 'FIXED');
  for (const finding of fixed) {
    const expected = backend116DialectFixedIds.has(finding.identity)
      ? [
        'Backend #116 resolved this constructor finding by delegating dialect detection to shared JdbcDatabaseDialect.detect.',
        'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
        'Review this decision on constructor source/signature, JDBC startup wiring, exception timing, analyzer, or Backend #116 owner-state change.',
        null,
      ]
      : finding.sourcePath === 'backend/src/main/java/com/easysubway/ads/adapter/out/persistence/JdbcAdRepository.java'
        ? [
          'Backend #116 removed this exact constructor finding by moving eventDailyCap validation into InitializingBean lifecycle initialization.',
          'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
          'Review this terminal decision when the exact source, JDBC startup lifecycle contract, analyzer, or Backend #116 evidence changes.',
          null,
        ]
        : finding.sourcePath === 'backend/src/main/java/com/easysubway/health/application/service/HealthCheckService.java'
          ? [
            'Backend #116 removed this exact non-realtime-domain finding by wrapping the injected DataSource in new JdbcTemplate(dataSource) instead of retaining the DataSource field directly.',
            'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
            'Review this terminal decision when the exact source, non-realtime-domain contract, analyzer, or Backend #116 evidence changes.',
            null,
          ]
        : finding.sourcePath === 'backend/src/main/java/com/easysubway/notice/adapter/out/persistence/JdbcServiceNoticeRepository.java'
          ? [
            'Backend #116 removed this exact non-realtime-domain finding by replacing the JdbcTemplate constructor parameter with DataSource and wrapping new JdbcTemplate(dataSource).',
            'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
            'Review this terminal decision when the exact source, non-realtime-domain contract, analyzer, or Backend #116 evidence changes.',
            null,
          ]
          : finding.sourcePath === 'backend/src/main/java/com/easysubway/user/application/service/UserDataDeletionService.java'
            ? [
              'Backend #116 removed this exact non-realtime-domain finding by encapsulating UserDataDeletionService behind its public UserDataDeletionUseCase port as a package-private final implementation.',
              'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
              'Review this terminal decision when the exact source, non-realtime-domain contract, analyzer, or Backend #116 evidence changes.',
              null,
            ]
            : [
            'Backend #116 removed this exact non-realtime-domain finding with a focused source-level remediation.',
            'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.',
            'Review this terminal decision when the exact source, non-realtime-domain contract, analyzer, or Backend #116 evidence changes.',
            null,
          ];
    assert.deepEqual(
      [finding.reason, finding.removalCondition, finding.reviewTrigger, finding.suppression],
      expected,
    );
  }
  const suppressed = backend116.filter(({ disposition }) => disposition === 'FALSE_POSITIVE_EXACT_SUPPRESSION');
  const jdbc = suppressed.filter(({ bugPattern, className }) => bugPattern === 'CT_CONSTRUCTOR_THROW' && !className.startsWith('com.easysubway.train.'));
  const controller = suppressed.filter(({ className }) => className === 'com.easysubway.train.adapter.in.web.TrainSearchContractController');
  const rateFilter = suppressed.filter(({ className }) => className === 'com.easysubway.train.adapter.in.web.TrainSearchRateLimitFilter');
  const collaborators = suppressed.filter(({ bugPattern }) => bugPattern === 'EI_EXPOSE_REP2');
  assert.deepEqual([jdbc.length, controller.length, rateFilter.length, collaborators.length], [0, 0, 0, 0]);
  const categoryMetadata = [
    [jdbc, ['Backend #116 reviewed these exact repository constructors as intentional fail-fast JDBC dialect initialization; no partially initialized repository escapes.', 'Remove this exact suppression when the constructors no longer perform the reviewed JDBC dialect initialization.', 'Review this decision on constructor source/signature, JDBC startup wiring, exception timing, analyzer, or Backend #116 owner-state change.', 'Backend #116 exact fail-fast JDBC dialect initialization.']],
    [controller, ['Backend #116 reviewed TrainSearchContractController construction as intentional Spring Clock-provider resolution; no partially initialized controller escapes.', 'Remove this exact suppression when construction no longer resolves the reviewed Clock provider.', 'Review this decision on constructor source/signature, Clock-provider wiring, exception timing, analyzer, or Backend #116 owner-state change.', 'Backend #116 exact TrainSearchContractController Clock-provider construction.']],
    [rateFilter, ['Backend #116 reviewed TrainSearchRateLimitFilter construction as intentional fail-fast rate-limit and trusted-proxy validation; no partially initialized filter escapes.', 'Remove this exact suppression when construction no longer performs the reviewed rate-limit or trusted-proxy validation.', 'Review this decision on constructor source/signature, rate/trusted-proxy configuration, exception timing, analyzer, or Backend #116 owner-state change.', 'Backend #116 exact TrainSearchRateLimitFilter fail-fast configuration.']],
    [collaborators, ['Backend #116 verified that this exact constructor intentionally retains injected behavior infrastructure; the dependency is not caller-owned value data and must preserve identity.', 'Remove this exact suppression when the constructor no longer retains the reviewed dependency or it becomes a copyable value contract.', 'Review this decision on collaborator identity/mutability, source/member, analyzer, or Backend #116 owner-state change.', 'Backend #116 exact injected behavior collaborator identity contract.']],
  ];
  for (const [findings, [reason, removalCondition, reviewTrigger, suppressionReason]] of categoryMetadata) {
    for (const finding of findings) {
      assert.deepEqual([finding.reason, finding.removalCondition, finding.reviewTrigger, finding.suppression.reason], [reason, removalCondition, reviewTrigger, suppressionReason]);
      assert.deepEqual(Object.keys(finding.suppression), ['kind', 'bugPattern', 'className', 'methodName', 'params', 'returns', 'reason']);
      assert.equal(finding.suppression.kind, 'EXCLUDE_FILTER_EXACT_METHOD');
    }
  }
  const exactMatches = [];
  for (const { suppression } of suppressed) {
    const entry = [suppression.bugPattern, suppression.className, suppression.methodName, suppression.params, suppression.returns];
    if (!exactMatches.some((current) => JSON.stringify(current) === JSON.stringify(entry))) exactMatches.push(entry);
  }
  assert.deepEqual(exactMatches, []);
  assert.equal((readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8').match(/<Match>/g) ?? []).length, 0);
});

test('Backend #4 final enforcement is atomic and fail closed', () => {
  const tracked = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const build = readFileSync(new URL('../../backend/build.gradle', import.meta.url), 'utf8');
  assert.equal(tracked.transition.phase, 'ENFORCED');
  assert.equal(tracked.analysis.gradleIgnoreFailures, false);
  assert.doesNotMatch(build, /spotbugs \{\n\tignoreFailures =/);
  assert.match(build, /tasks\.named\('spotbugsMain', com\.github\.spotbugs\.snom\.SpotBugsTask\) \{\n\tignoreFailures = false\n/);
  assert.match(build, /tasks\.named\('spotbugsTest', com\.github\.spotbugs\.snom\.SpotBugsTask\) \{\n\tignoreFailures = true\n\}/);
  assert.equal(tracked.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED').length, 0);
  assert.equal(validatePolicy(tracked, { today: '2026-08-13' }), true);

  const permissive = structuredClone(tracked);
  permissive.analysis.gradleIgnoreFailures = true;
  assert.throws(() => validatePolicy(permissive, { today: '2026-08-13' }), /ignoreFailures/);

  const reopened = structuredClone(tracked);
  const finding = reopened.findings.find(({ disposition, suppression }) => disposition === 'FIXED' && suppression === null);
  finding.disposition = 'FIX_REQUIRED';
  finding.reason = 'Exact current SpotBugs finding requires source-level review and remediation in Backend #4.';
  finding.ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/4';
  finding.ownerIssueTitle = '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환';
  finding.removalCondition = 'Remove this entry when the finding disappears or Backend #4 records a root-approved exact terminal disposition.';
  finding.reviewTrigger = 'Review on any finding identity, source byte, analyzer toolchain, classpath, report schema, or owner-state change.';
  finding.expiresAt = '2027-02-05';
  assert.throws(() => validatePolicy(reopened, { today: '2026-08-13' }), /zero FIX_REQUIRED/);

  const unknown = { ...tracked.findings[0], identity: 'f'.repeat(64) };
  assert.throws(() => reconcileLedger(tracked, [unknown]), /unreviewed/);

  const downgraded = structuredClone(tracked);
  downgraded.transition.phase = 'REMEDIATION_IN_PROGRESS';
  downgraded.analysis.gradleIgnoreFailures = true;
  assert.throws(() => validatePriorLedger(downgraded, tracked), /enforced phase cannot reopen/);
});

test('remediation policy admits a synthetic fixed terminal absence', () => {
  const remediation = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  remediation.issue = { url: 'https://github.com/AquilaXk/easysubway-backend/issues/4', title: '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환' };
  remediation.origin.foundationSha = '3a15efb833b37d5ce051e9591161311dd7952c79';
  remediation.allowedDispositions = ['FIX_REQUIRED', 'FIXED', 'FALSE_POSITIVE_EXACT_SUPPRESSION', 'ACCEPTED_BOUNDED_RISK', 'GENERATED_OR_NON_OWNED_EXCLUSION'];
  remediation.transition = { phase: 'REMEDIATION_IN_PROGRESS', foundationOwnerIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/35', finalOwnerIssueUrl: 'https://github.com/AquilaXk/easysubway-backend/issues/4', foundationFindingCount: 195, foundationFindingIdentitiesSha256: '405bdc428a32ac1c642ff02900e6f5de2bb45a12362ae4a7477f01dcff6e5dd0', finalRequirements: ['ignoreFailures=false', 'FIX_REQUIRED count 0', 'every remaining finding has an exact terminal disposition'] };
  remediation.analysis.gradleIgnoreFailures = true;
  for (const finding of remediation.findings) {
    if (finding.disposition !== 'FIX_REQUIRED' && finding.rebinding === undefined) {
      finding.disposition = 'FIX_REQUIRED';
      finding.ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/4';
      finding.ownerIssueTitle = '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환';
      finding.reason = 'Exact current SpotBugs finding requires source-level review and remediation in Backend #4.';
      finding.removalCondition = 'Remove this entry when the finding disappears or Backend #4 records a root-approved exact terminal disposition.';
      finding.reviewTrigger = 'Review on any finding identity, source byte, analyzer toolchain, classpath, report schema, or owner-state change.';
      finding.expiresAt = '2027-02-05';
      finding.suppression = null;
    }
  }
  remediation.findings[0].disposition = 'FIXED';
  remediation.findings[0].ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/103';
  remediation.findings[0].ownerIssueTitle = '[Build][Backend][P1] SpotBugs decrease-only remediation ledger foundation';
  remediation.findings[0].reason = 'Child remediation verified this finding no longer appears in the current report.';
  remediation.findings[0].removalCondition = 'Reopen this child remediation if the exact finding reappears.';
  remediation.findings[0].reviewTrigger = 'Review this terminal decision when the exact source, report, or child issue evidence changes.';
  assert.doesNotThrow(() => validatePolicy(remediation, { today: '2026-08-10' }));
});

test('terminal dispositions require child-owned non-generic review metadata', () => {
  const terminal = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const fixed = terminal.findings.find(({ disposition }) => disposition === 'FIXED');
  assert.ok(fixed);
  fixed.ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/4';
  fixed.ownerIssueTitle = '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환';
  fixed.reason = 'Exact current SpotBugs finding requires source-level review and remediation in Backend #4.';
  fixed.removalCondition = 'Remove this entry when the finding disappears or Backend #4 records a root-approved exact terminal disposition.';
  fixed.reviewTrigger = 'Review on any finding identity, source byte, analyzer toolchain, classpath, report schema, or owner-state change.';
  assert.throws(() => validatePolicy(terminal, { today: '2026-08-10' }), /terminal metadata/);
});

test('reconciliation is decrease-only and derives the exact lifecycle summary', () => {
  const base = { identity: 'a', bugPattern: 'P', category: 'C', priority: 1, rank: 1, className: 'example.A', methodName: 'run', methodSignature: '()V', sourcePath: 'backend/src/main/java/example/A.java', startLine: 1, endLine: 1, sourceSha256: 'a'.repeat(64), analyzerInstanceHash: 'a'.repeat(32) };
  const ledger = { findings: [{ ...base, disposition: 'FIX_REQUIRED' }, { ...base, identity: 'b', disposition: 'FIXED' }] };
  assert.deepEqual(reconcileLedger(ledger, [structuredClone(base)]), { ledgerTotal: 2, reported: 1, fixRequired: 1, fixed: 1, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
  assert.throws(() => reconcileLedger(ledger, []), /required finding is missing/);
  assert.throws(() => reconcileLedger(ledger, [structuredClone(base), { ...base, identity: 'b' }]), /terminal finding remains reported/);
  assert.throws(() => reconcileLedger(ledger, [{ ...base, identity: 'unknown' }]), /unreviewed/);
  assert.throws(() => reconcileLedger(ledger, [{ ...base, className: 'example.Stale' }]), /stale/);
  assert.throws(() => reconcileLedger(ledger, [structuredClone(base), structuredClone(base)]), /duplicate/);
});

test('prior terminal findings cannot reopen into FIX_REQUIRED', () => {
  const first = { identity: 'a', disposition: 'FIX_REQUIRED' }, second = { identity: 'b', disposition: 'FIX_REQUIRED' };
  const current = { findings: [first, second] };
  assert.equal(validatePriorLedger(current, { findings: [first, second] }), true);
  assert.throws(() => validatePriorLedger(current, { findings: [{ ...first, disposition: 'FIXED' }, second] }), /cannot reopen/);
  assert.throws(() => validatePriorLedger(current, { findings: [first] }), /identity ledger/);
  assert.throws(() => validatePriorLedger(current, { findings: [second, first] }), /identity ledger/);
});

test('prior policy resolver preserves exact show bytes and fails closed', () => {
  const sourceSha = 'a'.repeat(40), priorSha = 'b'.repeat(40), current = { findings: [{ identity: 'a', disposition: 'FIX_REQUIRED' }] }, prior = { findings: [{ identity: 'a', disposition: 'FIX_REQUIRED' }] }, raw = `{\n  "findings": [\n    ${JSON.stringify(prior.findings[0])}\n  ]\n}\n`;
  const calls = []; const exec = (args) => { calls.push(args); if (args[0] === 'show') return raw; return args[1] === 'HEAD' ? `${sourceSha}\n` : `${priorSha}\n`; };
  assert.equal(resolvePriorPolicy({ root: '/repo', sourceSha, current, exec }), digest(raw));
  assert.deepEqual(calls, [['rev-parse', 'HEAD'], ['rev-parse', `${sourceSha}^1`], ['show', `${priorSha}:backend/quality/spotbugs-suppression-policy.json`]]);
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[0] === 'show' ? `${raw}\n` : exec(args) }), /canonical/);
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[0] === 'show' ? '{' : exec(args) }), /JSON/);
  const invalidRaw = `{\n  "findings": [\n    ${JSON.stringify({ identity: 'a', disposition: 'INVALID' })}\n  ]\n}\n`;
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[0] === 'show' ? invalidRaw : exec(args) }), /disposition/);
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[1] === 'HEAD' ? 'c'.repeat(40) : exec(args) }), /checked out/);
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[1] === `${sourceSha}^1` ? 'not-a-sha' : exec(args) }), /first parent/);
  assert.throws(() => resolvePriorPolicy({ root: '/repo', sourceSha, current, exec: (args) => args[1] === `${sourceSha}^1` ? (() => { throw new Error('shallow'); })() : exec(args) }), /first parent/);
});

test('suppressed findings bind to current captured source, class, and member evidence', () => {
  const finding = { sourcePath, sourceSha256: digest('a\nb\nc\n'), className: 'com.example.Example', methodName: '<init>', methodSignature: '()V', suppression: {} };
  const sourceEntries = [{ repositoryPath: sourcePath, sha256: digest('a\nb\nc\n') }], classEntries = [{ repositoryPath: 'backend/build/classes/java/main/com/example/Example.class' }];
  const bindings = { classDirs: ['/classes'], auxClassPaths: [], javapPath: '/jdk/bin/javap', javaInstallationPath: '/jdk', memberInspector: () => new Map([['<init>\u0000()V', 1]]) };
  assert.equal(validateSuppressedBindings({ findings: [finding], sourceEntries, classEntries, ...bindings }), true);
  assert.throws(() => validateSuppressedBindings({ findings: [{ ...finding, sourceSha256: 'b'.repeat(64) }], sourceEntries, classEntries, ...bindings }), /source/);
  assert.throws(() => validateSuppressedBindings({ findings: [finding], sourceEntries, classEntries: [], ...bindings }), /class/);
  assert.throws(() => validateSuppressedBindings({ findings: [finding], sourceEntries, classEntries, ...bindings, memberInspector: () => new Map() }), /missing|ambiguous/);
  assert.throws(() => validateSuppressedBindings({ findings: [finding], sourceEntries, classEntries, ...bindings, memberInspector: () => new Map([['<init>\u0000()V', 2]]) }), /missing|ambiguous/);
});

test('Phase 2 member binding is exact, once per class, and fails closed', () => {
  const findings = [
    { className: 'com.example.Example', methodName: '<init>', methodSignature: '()V' },
    { className: 'com.example.Example', methodName: 'run', methodSignature: '()V' },
    { className: 'com.example.Future', methodName: null, methodSignature: null }
  ];
  let calls = 0;
  const inspector = ({ className, classDirs, auxClassPaths }) => { calls += 1; assert.equal(className, 'com.example.Example'); assert.deepEqual(classDirs, ['/classes']); assert.deepEqual(auxClassPaths, ['/aux']); return new Map([['<init>\u0000()V', 1], ['run\u0000()V', 1]]); };
  assert.equal(validateMemberBindings({ findings, classDirs: ['/classes'], auxClassPaths: ['/aux'], memberInspector: inspector }), true);
  assert.equal(calls, 1);
  assert.throws(() => validateMemberBindings({ findings: [findings[0]], classDirs: ['/classes'], auxClassPaths: [], memberInspector: () => new Map() }), /missing|ambiguous/);
  assert.throws(() => validateMemberBindings({ findings: [findings[0]], classDirs: ['/classes'], auxClassPaths: [], memberInspector: () => new Map([['<init>\u0000()V', 2]]) }), /missing|ambiguous/);
  assert.throws(() => validateMemberBindings({ findings: [findings[0]], classDirs: ['/classes'], auxClassPaths: [], memberInspector: () => { throw new Error('javap unavailable'); } }), /javap unavailable/);
});

test('closed phase-one policy has empty findings and rejects reviewed or expired states', () => {
  assert.equal(validatePolicy(policy(), { today: '2027-02-05' }), true);
  assert.throws(() => validatePolicy(policy(), { today: '2026-02-30' }), /clock|invalid/);
  const invalid = policy(); invalid.transition.phase = 'FOUNDATION_REVIEWED_FINDINGS';
  assert.throws(() => validatePolicy(invalid), /phase/);
});

test('Gradle evidence is authoritative and internal paths are rehashed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spotbugs-evidence-'));
  try {
    writeFileSync(join(dir, 'plugin.jar'), 'plugin'); writeFileSync(join(dir, 'engine.jar'), 'engine'); writeFileSync(join(dir, 'aux.jar'), 'aux'); writeFileSync(join(dir, 'detector.jar'), 'detector'); mkdirSync(join(dir, 'bin')); writeFileSync(join(dir, 'bin/java'), 'java'); mkdirSync(join(dir, 'backend/src/main/java/com/example'), { recursive: true }); mkdirSync(join(dir, 'backend/build/classes/java/main/com/example'), { recursive: true }); writeFileSync(join(dir, sourcePath), 'a\nb\nc\n'); writeFileSync(join(dir, 'backend/build/classes/java/main/com/example/Example.class'), 'class'); writeFileSync(join(dir, 'backend/build/classes/java/main/com/example/Example$Nested.class'), 'nested');
    assert.equal(validateEvidence(evidence(dir), policy(), dir), true);
    const nestedClass = evidence(dir); nestedClass.task.classes.push({ path: join(dir, 'backend/build/classes/java/main/com/example/Example$Nested.class'), repositoryPath: 'backend/build/classes/java/main/com/example/Example$Nested.class', sha256: digest('nested') });
    assert.equal(validateEvidence(nestedClass, policy(), dir), true);
    const traversal = evidence(dir); traversal.task.classes[0].repositoryPath = '../outside.class';
    assert.throws(() => validateEvidence(traversal, policy(), dir), /repository-relative/);
    const absolute = evidence(dir); absolute.task.classes[0].repositoryPath = '/tmp/outside.class';
    assert.throws(() => validateEvidence(absolute, policy(), dir), /repository-relative/);
    const mismatchedPath = evidence(dir); mismatchedPath.task.classes[0].repositoryPath = 'backend/build/classes/java/main/com/example/Other.class';
    assert.throws(() => validateEvidence(mismatchedPath, policy(), dir), /escapes repository/);
    const wrongVendor = evidence(dir); wrongVendor.java.vendorMatchesRequestedSpec = false;
    assert.throws(() => validateEvidence(wrongVendor, policy(), dir), /Adoptium/);
    const wrongTaskType = evidence(dir); wrongTaskType.task.runtimeTypeAssignableToDeclared = false;
    assert.throws(() => validateEvidence(wrongTaskType, policy(), dir), /task evidence mismatch/);
    const missingDetector = evidence(dir); rmSync(join(dir, 'detector.jar'));
    assert.throws(() => validateEvidence(missingDetector, policy(), dir), /external plugins is missing/);
    writeFileSync(join(dir, 'detector.jar'), 'detector');
    const missingEngine = evidence(dir); missingEngine.engine.classpath = [];
    assert.throws(() => validateEvidence(missingEngine, policy(), dir), /engine classpath inventory is missing/);
    const conflictingDetector = evidence(dir); conflictingDetector.task.pluginJarFiles.push({ ...conflictingDetector.task.pluginJarFiles[0], component: 'x:other-detector:1', artifact: 'other-detector.jar' });
    assert.throws(() => validateEvidence(conflictingDetector, policy(), dir), /duplicate SpotBugs external plugins/);
    const sharedEngineAndAuxiliary = evidence(dir); sharedEngineAndAuxiliary.task.auxClassPaths = [{ ...sharedEngineAndAuxiliary.engine.classpath[0] }];
    assert.equal(validateEvidence(sharedEngineAndAuxiliary, policy(), dir), true);
    mkdirSync(join(dir, 'engine-role'), { recursive: true }); mkdirSync(join(dir, 'auxiliary-role'), { recursive: true }); writeFileSync(join(dir, 'engine-role/shared.jar'), 'engine-role'); writeFileSync(join(dir, 'auxiliary-role/shared.jar'), 'auxiliary-role');
    const sameFilenameDifferentRoleIdentity = evidence(dir); sameFilenameDifferentRoleIdentity.engine.classpath = [{ component: 'x:engine:1', artifact: 'shared.jar', path: join(dir, 'engine-role/shared.jar'), sha256: digest('engine-role') }]; sameFilenameDifferentRoleIdentity.task.auxClassPaths = [{ component: 'x:auxiliary:1', artifact: 'shared.jar', path: join(dir, 'auxiliary-role/shared.jar'), sha256: digest('auxiliary-role') }];
    assert.equal(validateEvidence(sameFilenameDifferentRoleIdentity, policy(), dir), true);
    writeFileSync(join(dir, 'plugin.jar'), 'tampered');
    assert.throws(() => validateEvidence(evidence(dir), policy(), dir), /stale/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('XML accepts direct children only, nullable line locations, and makes phase one canonically red', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spotbugs-report-'));
  try {
    const file = join(dir, sourcePath); mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, 'a\nb\nc\n');
    const clazz = join(dir, 'backend/build/classes/java/main/com/example/Example.class'); mkdirSync(join(clazz, '..'), { recursive: true }); writeFileSync(clazz, 'class');
    const sourceEntry = { path: file, repositoryPath: sourcePath, sha256: digest(readFileSync(file)) };
    const classEntry = { path: clazz, repositoryPath: 'backend/build/classes/java/main/com/example/Example.class', sha256: digest('class') };
    const report = validateReport({ policy: policy(), xml: xml(), html: '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "https://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><html><body>human evidence</body></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] });
    assert.equal(report.outcome, 'FAIL'); assert.equal(report.summary.unclassified, 1); assert.equal(report.findings[0].methodName, '<init>'); assert.equal(report.findings[0].analyzerInstanceHash, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    const distinctAnalyzerInstances = xml().replace('<Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/>', '<BugInstance type="EI_EXPOSE_REP" category="MALICIOUS_CODE" priority="2" rank="18" instanceHash="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" instanceOccurrenceNum="1" instanceOccurrenceMax="1"><Class classname="com.example.Example"/><Method classname="com.example.Example" name="&lt;init&gt;" signature="()V"/><SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2"/></BugInstance><Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="2"/>');
    assert.equal(validateReport({ policy: policy(), xml: distinctAnalyzerInstances, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).summary.reported, 2);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace(' instanceHash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"', ''), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /instanceHash/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('instanceHash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"', 'instanceHash=""'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /instanceHash/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /instanceHash/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('instanceOccurrenceNum="0"', 'instanceOccurrenceNum="01"'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /instanceOccurrenceNum/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace(' instanceOccurrenceMax="0"', ''), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /instanceOccurrenceMax/);
    const hashCollisionWithChangedSelectedFields = xml().replace('<Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/>', '<BugInstance type="OTHER" category="OTHER" priority="1" rank="1" instanceHash="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" instanceOccurrenceNum="99" instanceOccurrenceMax="100"><Class classname="com.example.Example"/><Method classname="com.example.Example" name="other" signature="()V"/><SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="1" end="1" primary="true"/><SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2" role="SECONDARY"/></BugInstance><Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="2"/>');
    assert.throws(() => validateReport({ policy: policy(), xml: hashCollisionWithChangedSelectedFields, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /duplicate analyzer instance hash/);
    const cdata = xml().replace('<SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2"/>', '<SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2"/><Details><![CDATA[official details <!DOCTYPE opaque><!ENTITY opaque> <p><code>path\\value &unknown;</code></p><BugInstance><Class/></BugInstance></BugCollection>]]></Details>');
    const cdataReport = validateReport({ policy: policy(), xml: cdata, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] });
    assert.equal(cdataReport.summary.reported, 1); assert.equal(cdataReport.findings.length, 1);
    const quotedGreaterThan = xml().replace('rank="18"', 'rank="18" note="a > b"');
    assert.equal(validateReport({ policy: policy(), xml: quotedGreaterThan, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).summary.reported, 1);
    const commentGreaterThan = xml().replace('<!-- current SpotBugs report -->', '<!-- current > SpotBugs report -->');
    assert.equal(validateReport({ policy: policy(), xml: commentGreaterThan, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).summary.reported, 1);
    for (const [label, malformed] of [
      ['unclosed CDATA', cdata.replace(']]></Details>', '</Details>')],
      ['CDATA before root', cdata.replace('<BugCollection>', '<![CDATA[outside]]><BugCollection>')],
      ['CDATA after root', cdata.replace(/<\/BugCollection>$/, '</BugCollection><![CDATA[outside]]>')],
      ['ordinary text CDATA terminator', xml().replace('</BugCollection>', ']]></BugCollection>')],
      ['unclosed quoted attribute', xml().replace('rank="18"', 'rank="unterminated>')]
    ]) assert.throws(() => validateReport({ policy: policy(), xml: malformed, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /XML/, label);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('</BugCollection>', '&unknown;</BugCollection>'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /entity/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('<BugCollection>', '<!DOCTYPE root><BugCollection>'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /XML/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('<BugCollection>', '<!ENTITY x "y"><BugCollection>'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /XML/);
    const nested = xml().replace('<Class classname="com.example.Example"/>', '<Detail><Class classname="com.example.Example"/></Detail>');
    assert.throws(() => validateReport({ policy: policy(), xml: nested, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /direct Class/);
    const oneSided = xml().replace(' signature="()V"', '');
    assert.throws(() => validateReport({ policy: policy(), xml: oneSided, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /Method/);
    const methodPrimary = xml().replace('<Method classname="com.example.Example" name="&lt;init&gt;" signature="()V"/>', '<Method classname="com.example.Example" name="secondary" signature="()V" role="SECONDARY"/><Method classname="com.example.Example" name="&lt;init&gt;" signature="()V" primary="true"/>');
    assert.equal(validateReport({ policy: policy(), xml: methodPrimary, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).findings[0].methodName, '<init>');
    const sourcePrimary = xml().replace('<SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2"/>', '<SourceLine classname="com.example.Example" sourcepath="com/example/Other.java" start="1" end="1" role="SECONDARY"/><SourceLine classname="com.example.Example" sourcepath="com/example/Example.java" start="2" end="2" primary="true"/>');
    assert.equal(validateReport({ policy: policy(), xml: sourcePrimary, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).findings[0].sourcePath, sourcePath);
    const soleWithoutPrimary = xml().replace('<Class classname="com.example.Example"/>', '<Class classname="com.example.Example" role="PRIMARY"/>');
    assert.equal(validateReport({ policy: policy(), xml: soleWithoutPrimary, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).summary.reported, 1);
    for (const [label, invalid] of [
      ['no direct Class', xml().replace('<Class classname="com.example.Example"/>', '')],
      ['multiple Class without primary', xml().replace('<Class classname="com.example.Example"/>', '<Class classname="com.example.Example"/><Class classname="com.example.Example" role="SECONDARY"/>')],
      ['multiple Method primary', xml().replace('<Method classname="com.example.Example" name="&lt;init&gt;" signature="()V"/>', '<Method classname="com.example.Example" name="one" signature="()V" primary="true"/><Method classname="com.example.Example" name="two" signature="()V" primary="true"/>')],
      ['classname mismatch', xml().replace('<SourceLine classname="com.example.Example"', '<SourceLine classname="com.example.Other"')]
    ]) assert.throws(() => validateReport({ policy: policy(), xml: invalid, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /direct|primary|classname/, label);
    const nestedLookalike = xml().replace('</BugInstance>', '<Details><Method classname="com.example.Other" name="ignored" signature="()V"/><SourceLine classname="com.example.Other" sourcepath="com/example/Other.java"/></Details></BugInstance>');
    assert.equal(validateReport({ policy: policy(), xml: nestedLookalike, html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }).findings[0].methodName, '<init>');
    assert.throws(() => validateReport({ policy: policy(), xml: xml(), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [] }), /classes inventory/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('errors="0"', 'errors="1"'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /Errors/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('start="2" end="2"', 'start="4" end="4"'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /outside/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('<Errors', '<MissingClass/><Errors'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /Errors/);
    assert.throws(() => validateReport({ policy: policy(), xml: xml().replace('<Errors errors="0" missingClasses="0"/>', '<Errors errors="0" missingClasses="0"><MissingClass/></Errors>'), html: '<html></html>', repositoryRoot: dir, sourceEntries: [sourceEntry], classEntries: [classEntry] }), /Errors/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('exclude filter is empty without policy-owned exclusions', () => {
  assert.equal(validateExcludeFilter(policy(), '<?xml version="1.0"?><FindBugsFilter/>'), true);
  const trackedPolicy = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const tracked = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.equal(validateExcludeFilter(trackedPolicy, tracked), true);
  assert.deepEqual(trackedPolicy.exclusions, []);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Match><Class name="com.easysubway.EasySubwayBackendApplication"/></Match></FindBugsFilter>'), /Match inventory/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Match><Class name="com.other.Unapproved"/></Match></FindBugsFilter>'), /Match inventory/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Or><Class name="com.other.Unapproved"/></Or></FindBugsFilter>'), /Match inventory/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Match><Package name="com.easysubway"/></Match></FindBugsFilter>'), /Match inventory/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Match><Class name="&unknown;"/></Match></FindBugsFilter>'), /entity|malformed/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><!-- broken -- comment --><Match><Class name="com.easysubway.EasySubwayBackendApplication"/></Match></FindBugsFilter>'), /comment/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter><Match><Class name="com.easysubway.EasySubwayBackendApplication"/></Match></FindBugsFilter>garbage'), /unconsumed/);
  assert.throws(() => validateExcludeFilter(policy(), '<FindBugsFilter/><FindBugsFilter/>'), /malformed/);
});

test('terminal suppression filters require one ordered exact method Match', () => {
  const terminal = JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
  const filter = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  assert.equal(validatePolicy(terminal, { today: '2026-08-10' }), true);
  assert.equal(validateExcludeFilter(terminal, filter), true);
  assert.deepEqual(reconcileLedger(terminal, terminal.findings.filter(({ disposition }) => disposition === 'FIX_REQUIRED')), { ledgerTotal: 195, reported: 0, fixRequired: 0, fixed: 195, falsePositiveExactSuppression: 0, acceptedBoundedRisk: 0, generatedOrNonOwnedExclusion: 0, unclassified: 0, missing: 0, duplicate: 0, stale: 0 });
  const activeTerminal = structuredClone(terminal);
  const finding = activeTerminal.findings.find(({ identity }) => identity === 'e71e9cdfa2a3cab9116c7073ac9fd2d1872d19e5479a9121e6a34f5bf46a48f3');
  finding.disposition = 'FALSE_POSITIVE_EXACT_SUPPRESSION';
  finding.suppression = {
    kind: 'EXCLUDE_FILTER_EXACT_METHOD',
    bugPattern: finding.bugPattern,
    className: finding.className,
    methodName: finding.methodName,
    params: 'com.easysubway.datapack.adapter.out.persistence.JdbcAliasQuarantineQueueRepository,org.springframework.beans.factory.ObjectProvider',
    returns: 'void',
    reason: 'Backend #110 exact injected-collaborator identity contract.',
  };
  const selectedMethod = `<Method name="${finding.suppression.methodName === '<init>' ? '&lt;init&gt;' : finding.suppression.methodName}" params="${finding.suppression.params}" returns="${finding.suppression.returns}"/>`;
  const activeFilter = filter.replace(
    '</FindBugsFilter>',
    `\t<Match>\n\t\t<Bug pattern="${finding.suppression.bugPattern}"/>\n\t\t<Class name="${finding.suppression.className}"/>\n\t\t${selectedMethod}\n\t</Match>\n</FindBugsFilter>`,
  );
  assert.equal(validatePolicy(activeTerminal, { today: '2026-08-10' }), true);
  assert.equal(validateExcludeFilter(activeTerminal, activeFilter), true);
  for (const mutate of [
    (value) => { value.suppression.params = 'java.lang.String,java.util.List'; },
    (value) => { value.suppression.returns = 'java.lang.Void'; }
  ]) { const invalid = structuredClone(activeTerminal); mutate(invalid.findings.find(({ identity }) => identity === finding.identity)); assert.throws(() => validatePolicy(invalid, { today: '2026-08-10' }), /descriptor mismatch/); }
  const selectedMatch = `<Match><Bug pattern="${finding.suppression.bugPattern}"/><Class name="${finding.suppression.className}"/>${selectedMethod}</Match>`;
  for (const [index, invalid] of [
    activeFilter.replace(finding.suppression.bugPattern, `${finding.suppression.bugPattern},OTHER`),
    activeFilter.replace(finding.suppression.bugPattern, `~${finding.suppression.bugPattern}`),
    activeFilter.replace(finding.suppression.className, `${finding.suppression.className}*`),
    activeFilter.replace(/\t<Match>\n\t\t<Bug[\s\S]*?\n\t<\/Match>\n/, ''),
    activeFilter.replace('</FindBugsFilter>', `${selectedMatch}</FindBugsFilter>`),
    activeFilter.replace('</FindBugsFilter>', '<Match><Class name="com.easysubway.EasySubwayBackendApplication"/></Match></FindBugsFilter>'),
    activeFilter.replace(selectedMethod, ''),
    activeFilter.replace(selectedMethod, selectedMethod.replace(/ name="[^"]+"/, '')),
    activeFilter.replace(selectedMethod, selectedMethod.replace(/ params="[^"]+"/, '')),
    activeFilter.replace(selectedMethod, selectedMethod.replace(/ returns="[^"]+"/, '')),
    activeFilter.replace(`returns="${finding.suppression.returns}"`, 'returns="java.lang.Void"')
  ].entries()) assert.throws(
    () => validateExcludeFilter(activeTerminal, invalid),
    index >= 6 && index <= 9 ? /exclude filter terminal Match/ : /XML|exact|Match/,
    `invalid filter mutation ${index}`,
  );
});

test('workflow preserves #87 and uploads exactly four Phase-1 files before final enforcement', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/backend-ci.yml', import.meta.url), 'utf8');
  assert.equal(validateWorkflow(workflow), true);
  assert.throws(() => validateWorkflow(workflow.replace('          fetch-depth: 0\n', '          fetch-depth: 1\n')), /prior-policy checkout history/);
  const composite = '        uses: ./.github/actions/backend-setup\n';
  assert.ok(workflow.includes(composite));
  for (const mutant of ['        uses: ./.github/actions/evil\n', '        uses: ./.github/actions/backend-setup-x\n', `${composite}        with:\n          gradle-cache: "false"\n`]) {
    assert.throws(() => validateWorkflow(workflow.replace(composite, mutant)), /pinned backend-setup composite/, mutant);
  }
  assert.match(workflow, /name: Run SpotBugs main analysis\n        id: spotbugs_main\n        working-directory: backend\n        env:\n          EASYSUBWAY_CONTRACTS_BUNDLE: \$\{\{ runner\.temp \}\}\/backend-contracts\.json\n        run: \.\/gradlew --init-script \.\.\/tools\/ci\/gradle\/backend-ci\.init\.gradle spotbugsMain --no-daemon/);
  assert.match(workflow, /name: Capture SpotBugs main evidence\n        id: spotbugs_inputs\n        if: always\(\) && !cancelled\(\) && \(steps\.spotbugs_main\.outcome == 'success' \|\| steps\.spotbugs_main\.outcome == 'failure'\)\n        shell: bash\n        working-directory: backend\n        env:\n          EASYSUBWAY_CONTRACTS_BUNDLE: \$\{\{ runner\.temp \}\}\/backend-contracts\.json/);
  assert.match(workflow, /test -s build\/reports\/spotbugs\/spotbugsMain\.xml\n          test -s build\/reports\/spotbugs\/spotbugsMain\.html\n          \.\/gradlew --init-script \.\.\/tools\/ci\/gradle\/backend-ci\.init\.gradle writeSpotbugsMainEvidence --no-daemon -x spotbugsMain\n/);
  assert.match(workflow, /name: Validate SpotBugs report and policy\n        id: spotbugs_validate\n        if: always\(\) && !cancelled\(\) && steps\.spotbugs_inputs\.outcome == 'success'\n/);
  assert.ok(workflow.includes('test "${{ steps.spotbugs_main.outcome }}" = success'));
  assert.match(workflow, /cp build\/spotbugs\/spotbugsMain-evidence\.json/);
});

test('Gradle binds SpotBugs 6.2.2 public launcher and keeps engine, auxiliary, and detector-plugin artifact ownership separate', () => {
  const build = readFileSync(new URL('../../backend/build.gradle', import.meta.url), 'utf8');
  assert.match(build, /\blauncher = javaToolchains\.launcherFor/);
  assert.match(build, /task\.launcher\.get\(\)\.metadata/);
  assert.match(build, /spotbugs\.toolVersion\.get\(\)/);
  assert.match(build, /artifactMap\(configurations\.spotbugs, 'SpotBugs engine'\)/);
  assert.match(build, /artifactMap\(configurations\.spotbugsSlf4j, 'SpotBugs SLF4J provider'\)/);
  assert.match(build, /mergeArtifactMaps\('SpotBugs task engine'/);
  assert.match(build, /existing != null && existing != identity/);
  assert.match(build, /artifactMap\(configurations\.compileClasspath, 'SpotBugs auxiliary classpath'\)/);
  assert.match(build, /artifactMap\(configurations\.spotbugsPlugins, 'SpotBugs external plugins'\)/);
  assert.match(build, /task\.spotbugsClasspath\.files, engineArtifacts/);
  assert.match(build, /task\.auxClassPaths\.files, auxiliaryArtifacts/);
  assert.match(build, /task\.pluginJarFiles\.files, pluginArtifacts/);
  assert.match(build, /exactArtifactFiles\(task\.spotbugsClasspath\.files, engineArtifacts/);
  assert.match(build, /exactArtifactFiles\(task\.auxClassPaths\.files, auxiliaryArtifacts/);
  assert.match(build, /exactArtifactFiles\(task\.pluginJarFiles\.files, pluginArtifacts/);
  assert.doesNotMatch(build, /assertDisjoint|input graphs overlap/);
  assert.match(build, /def declaredTaskType = com\.github\.spotbugs\.snom\.SpotBugsTask/);
  assert.match(build, /declaredTaskType\.isAssignableFrom\(task\.class\)/);
  assert.doesNotMatch(build, /SpotBugsTask\$/);
  assert.match(build, /def taskClasses = task\.classes/);
  assert.match(build, /taskClasses\.asFileTree\.files/);
  assert.doesNotMatch(build, /task\.javaLauncher/);
});

test('sanitized analyzer projection preserves exact Java proof and source identities', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spotbugs-projection-'));
  try {
    writeFileSync(join(dir, 'plugin.jar'), 'plugin'); writeFileSync(join(dir, 'engine.jar'), 'engine'); writeFileSync(join(dir, 'aux.jar'), 'aux'); writeFileSync(join(dir, 'detector.jar'), 'detector'); mkdirSync(join(dir, 'bin')); writeFileSync(join(dir, 'bin/java'), 'java'); mkdirSync(join(dir, 'backend/src/main/java/com/example'), { recursive: true }); mkdirSync(join(dir, 'backend/build/classes/java/main/com/example'), { recursive: true }); writeFileSync(join(dir, sourcePath), 'a\nb\nc\n'); writeFileSync(join(dir, 'backend/build/classes/java/main/com/example/Example.class'), 'class');
    const current = evidence(dir); assert.equal(validateEvidence(current, policy(), dir), true);
    const projected = safeProject(current);
    assert.deepEqual(Object.keys(projected.java), ['requestedVendor', 'vendorMatchesRequestedSpec', 'vendor', 'languageVersion', 'runtimeVersion', 'jvmVersion', 'launcherSha256']);
    assert.deepEqual(Object.keys(projected.task), ['name', 'path', 'declaredType', 'runtimeType', 'runtimeTypeAssignableToDeclared', 'ignoreFailures', 'sourceDirs', 'classDirs', 'sources', 'classes', 'auxClassPaths', 'pluginJarFiles', 'excludeFilter', 'xmlOutput', 'htmlOutput']);
    assert.deepEqual(projected.task.sources, [{ path: sourcePath, sha256: digest('a\nb\nc\n') }]);
    const missingJavaProof = evidence(dir); delete missingJavaProof.java.requestedVendor;
    assert.throws(() => validateEvidence(missingJavaProof, policy(), dir), /Java evidence key order/);
    const missingSources = evidence(dir); delete missingSources.task.sources;
    assert.throws(() => validateEvidence(missingSources, policy(), dir), /task evidence key order/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('PR-head provenance binds a distinct synthetic checkout head and rejects missing, malformed, or tampered values', () => {
  const dir = mkdtempSync(join(tmpdir(), 'spotbugs-pr-head-'));
  const write = (relativePath, value) => { const target = join(dir, relativePath); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, value); };
  const gate = new URL('./backend-spotbugs-gate.mjs', import.meta.url).pathname;
  const run = (args) => spawnSync(process.execPath, [gate, ...args], { cwd: dir, encoding: 'utf8' });
  try {
    const buildScript = readFileSync(new URL('../../backend/build.gradle', import.meta.url));
    const fixturePolicy = policy(); fixturePolicy.toolchain.spotbugsGradlePlugin.buildScriptSha256 = digest(buildScript); const fixturePolicyBytes = `${JSON.stringify(fixturePolicy, null, 2)}\n`;
    const setupComposite = readFileSync(new URL('../../.github/actions/backend-setup/action.yml', import.meta.url));
    write('.github/actions/backend-setup/action.yml', setupComposite);
    write('backend/build.gradle', buildScript);
    write('backend/quality/spotbugs-suppression-policy.json', fixturePolicyBytes);
    write('backend/quality/spotbugs-exclude.xml', '<?xml version="1.0"?><FindBugsFilter/>');
    write(sourcePath, 'a\nb\nc\n'); write('backend/build/classes/java/main/com/example/Example.class', 'class'); write('backend/build/classes/java/main/com/example/Example$Nested.class', 'nested'); write('plugin.jar', 'plugin'); write('engine.jar', 'engine'); write('aux.jar', 'aux'); write('detector.jar', 'detector'); write('java-home/bin/java', 'java'); const currentEvidence = evidence(dir); currentEvidence.task.classes.push({ path: join(dir, 'backend/build/classes/java/main/com/example/Example$Nested.class'), repositoryPath: 'backend/build/classes/java/main/com/example/Example$Nested.class', sha256: digest('nested') }); currentEvidence.java.installationPath = join(dir, 'java-home'); currentEvidence.java.launcherPath = join(dir, 'java-home/bin/java'); currentEvidence.java.launcherSha256 = digest('java'); const rawXml = xml().replace('<BugCollection>', `<BugCollection><Project projectName="${currentEvidence.task.classes[1].path}"/>`), rawHtml = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "https://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><html><body>${currentEvidence.engine.classpath[0].path}</body></html>`; assert.doesNotMatch(sanitizeReports({ rawXml, rawHtml, evidence: currentEvidence, root: dir }).xml, /\/tmp\//); for (const suffix of ['-extra', '/child', '.extra']) assert.throws(() => sanitizeReports({ rawXml, rawHtml: `<html>${currentEvidence.engine.classpath[0].path}${suffix}</html>`, evidence: currentEvidence, root: dir }), /partial token/); assert.throws(() => sanitizeReports({ rawXml, rawHtml: `<html>x${currentEvidence.engine.classpath[0].path}</html>`, evidence: currentEvidence, root: dir }), /partial token/); assert.throws(() => sanitizeReports({ rawXml, rawHtml: '<html>/home/unknown</html>', evidence: currentEvidence, root: dir }), /unmapped host path/); const sameIdentity = structuredClone(currentEvidence); sameIdentity.task.auxClassPaths = [{ ...sameIdentity.engine.classpath[0] }]; assert.equal(sanitizeReports({ rawXml, rawHtml, evidence: sameIdentity, root: dir }).html.includes('evidence-path:['), false); const crossRole = structuredClone(currentEvidence); crossRole.plugin.implementationPath = crossRole.engine.classpath[0].path; crossRole.plugin.implementationSha256 = digest('engine'); assert.equal(validateEvidence(crossRole, policy(), dir), true); assert.match(sanitizeReports({ rawXml, rawHtml, evidence: crossRole, root: dir }).html, new RegExp(`evidence-path:\\[dependency:x:y:1/engine\\.jar\\|gradle-plugin:com\\.github\\.spotbugs/${digest('engine')}\\]`)); write('raw.xml', rawXml); write('raw.html', rawHtml); write('evidence.json', JSON.stringify(currentEvidence));
    execFileSync('git', ['init', '-q'], { cwd: dir }); execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir }); execFileSync('git', ['config', 'user.name', 'SpotBugs fixture'], { cwd: dir }); execFileSync('git', ['add', '.'], { cwd: dir }); execFileSync('git', ['commit', '-qm', 'prior fixture'], { cwd: dir }); execFileSync('git', ['commit', '--allow-empty', '-qm', 'current fixture'], { cwd: dir });
    const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(), prHeadSha = 'b'.repeat(40), output = join(dir, 'result.json'), summary = join(dir, 'summary.md');
    const options = ['--repo-root', dir, '--policy', join(dir, 'backend/quality/spotbugs-suppression-policy.json'), '--raw-xml', join(dir, 'raw.xml'), '--raw-html', join(dir, 'raw.html'), '--xml', join(dir, 'staged.xml'), '--html', join(dir, 'staged.html'), '--evidence', join(dir, 'evidence.json'), '--source-sha', sourceSha, '--pull-request-head-sha', prHeadSha, '--output', output, '--summary', summary];
    const validated = run(['validate', ...options]); assert.equal(validated.status, 0, validated.stderr);
    write('.github/actions/backend-setup/action.yml', `${setupComposite}# tampered\n`); const tamperedComposite = run(['validate', ...options]); assert.equal(tamperedComposite.status, 1); assert.match(tamperedComposite.stderr, /setup composite digest is stale/); write('.github/actions/backend-setup/action.yml', setupComposite);
    const result = JSON.parse(readFileSync(output, 'utf8')); assert.deepEqual(Object.keys(result), ['schemaVersion', 'artifactKind', 'sourceSha', 'pullRequestHeadSha', 'analyzer', 'inputs', 'reports', 'findings', 'summary', 'outcome']); assert.equal(result.sourceSha, sourceSha); assert.equal(result.pullRequestHeadSha, prHeadSha); assert.deepEqual(Object.keys(result.inputs), ['sourceDigest', 'classDigest', 'classpathDigest', 'pluginClasspathDigest', 'pluginImplementationDigest', 'engineClasspathDigest', 'javaLauncherDigest', 'policyDigest', 'priorPolicyDigest', 'excludeFilterDigest']); assert.equal(result.inputs.priorPolicyDigest, digest(fixturePolicyBytes)); assert.deepEqual(Object.keys(result.reports), ['transform', 'xml', 'html']); assert.equal(result.reports.transform.id, 'spotbugs-report-sanitizer-v1'); assert.doesNotMatch(readFileSync(join(dir, 'staged.xml'), 'utf8'), /\/tmp\//); assert.doesNotMatch(readFileSync(join(dir, 'staged.html'), 'utf8'), /\/tmp\//);
    const final = run(['validate-final', ...options]); assert.equal(final.status, 1); assert.match(final.stderr, /DISCOVERY_REMOTE_RED/);
    writeFileSync(join(dir, 'staged.xml'), '<BugCollection/>'); const stagedTamper = run(['validate-final', ...options]); assert.equal(stagedTamper.status, 1); assert.match(stagedTamper.stderr, /sanitized report tamper/); assert.equal(run(['validate', ...options]).status, 0);
    writeFileSync(output, '{}\n'); const tampered = run(['validate-final', ...options]); assert.equal(tampered.status, 1); assert.match(tampered.stderr, /artifact tamper/);
    const noneOutput = join(dir, 'none-result.json'), noneSummary = join(dir, 'none-summary.md'), noneOptions = [...options.slice(0, options.indexOf('--pull-request-head-sha') + 1), 'none', '--output', noneOutput, '--summary', noneSummary];
    const none = run(['validate', ...noneOptions]); assert.equal(none.status, 0, none.stderr); assert.equal(JSON.parse(readFileSync(noneOutput, 'utf8')).pullRequestHeadSha, null);
    const missing = run(['validate', ...options.filter((value) => value !== '--pull-request-head-sha' && value !== prHeadSha)]); assert.equal(missing.status, 1); assert.match(missing.stderr, /pull-request-head-sha/);
    const malformed = run(['validate', ...options.map((value) => value === prHeadSha ? 'invalid' : value)]); assert.equal(malformed.status, 1); assert.match(malformed.stderr, /pull-request-head-sha/);
    const missingRawXml = run(['validate', ...options.filter((value) => value !== '--raw-xml' && value !== join(dir, 'raw.xml'))]); assert.equal(missingRawXml.status, 1); assert.match(missingRawXml.stderr, /raw-xml/);
    const overlappingRawAndStaged = run(['validate', ...options.map((value) => value === join(dir, 'staged.xml') ? join(dir, 'raw.xml') : value)]); assert.equal(overlappingRawAndStaged.status, 1); assert.match(overlappingRawAndStaged.stderr, /distinct/);
    const sameSourceAndPrHead = run(['validate', ...options.map((value) => value === prHeadSha ? sourceSha : value)]); assert.equal(sameSourceAndPrHead.status, 1); assert.match(sameSourceAndPrHead.stderr, /head SHA must differ/);
    assert.equal(pullRequestHeadSha('none'), null); assert.equal(pullRequestHeadSha(prHeadSha), prHeadSha); assert.throws(() => pullRequestHeadSha('invalid'), /pull-request-head-sha/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('writeSpotbugsMainEvidence declares stable task, report, and classpath inputs for deterministic freshness (Backend #101)', () => {
  const build = readFileSync(new URL('../../backend/build.gradle', import.meta.url), 'utf8');
  assert.match(build, /inputs\.file\(spotbugsMain\.flatMap \{ it\.reports\.xml\.outputLocation \}\)/);
  assert.match(build, /inputs\.file\(spotbugsMain\.flatMap \{ it\.reports\.html\.outputLocation \}\)/);
  assert.match(build, /inputs\.file\(spotbugsMain\.flatMap \{ it\.excludeFilter \}\)/);
  assert.match(build, /inputs\.files\(spotbugsMain\.map \{ it\.classes \}\)/);
  assert.match(build, /inputs\.files\(spotbugsMain\.map \{ it\.sourceDirs \}\)/);
  assert.match(build, /inputs\.files\(configurations\.spotbugs\)/);
  assert.match(build, /inputs\.files\(configurations\.spotbugsSlf4j\)/);
  assert.match(build, /inputs\.files\(configurations\.compileClasspath\)/);
  assert.match(build, /inputs\.files\(configurations\.spotbugsPlugins\)/);
  assert.match(build, /inputs\.file\(spotbugsMain\.flatMap \{ it\.launcher\.map \{ it\.executablePath \} \}\)/);
  assert.match(build, /inputs\.property\('spotbugsToolVersion', spotbugs\.toolVersion\)/);
  assert.match(build, /inputs\.property\('spotbugsIgnoreFailures', spotbugsMain\.flatMap \{ task -> provider \{ task\.ignoreFailures \} \}\)/);
  assert.doesNotMatch(build, /writeSpotbugsMainEvidence[^{]*\{[^}]*upToDateWhen/);
});

const REBINDING_IDENTITY_FIELDS = ['bugPattern', 'category', 'priority', 'rank', 'className', 'methodName', 'methodSignature', 'sourcePath', 'startLine', 'endLine', 'sourceSha256', 'analyzerInstanceHash'];
const REBINDING_REVIEW_ISSUE = 'https://github.com/AquilaXk/easysubway-backend/issues/413';
const REBINDING_TARGET = 'a338e67f09b056b501e29154008c977d019cddd7422a2657afad30d0717b8426';
const REBINDING_TODAY = { today: '2026-08-10' };
const rebindingIdentity = (finding) => digest(`${JSON.stringify(Object.fromEntries(REBINDING_IDENTITY_FIELDS.map((field) => [field, finding[field]])))}\n`);
const trackedLedger = () => JSON.parse(readFileSync(new URL('../../backend/quality/spotbugs-suppression-policy.json', import.meta.url), 'utf8'));
const ledgerFoundation = (finding) => finding.rebinding?.foundationIdentity ?? finding.identity;
const rebindingFixtureLedger = () => {
  const ledger = trackedLedger();
  const index = ledger.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  const target = ledger.findings[index];
  target.disposition = 'FALSE_POSITIVE_EXACT_SUPPRESSION';
  target.reason = 'Backend #110 verified that this constructor intentionally retains the injected collaborator identity; it is behavior infrastructure, not caller-owned value data.';
  target.removalCondition = 'Remove this exact suppression when the constructor no longer retains this collaborator or the dependency becomes a copyable value contract.';
  target.reviewTrigger = 'Review this decision on collaborator type/identity/mutability, constructor wiring, source/member, analyzer, or Backend #110 owner-state change.';
  target.suppression = {
    kind: 'EXCLUDE_FILTER_EXACT_METHOD',
    bugPattern: target.bugPattern,
    className: target.className,
    methodName: target.methodName,
    params: 'com.easysubway.datapack.adapter.out.persistence.JdbcAliasQuarantineQueueRepository,org.springframework.beans.factory.ObjectProvider',
    returns: 'void',
    reason: 'Backend #110 exact injected-collaborator identity contract.',
  };
  return ledger;
};
const rebindingFixtureFilter = () => {
  const base = readFileSync(new URL('../../backend/quality/spotbugs-exclude.xml', import.meta.url), 'utf8');
  return base.replace(
    '</FindBugsFilter>',
    '\t<Match>\n\t\t<Bug pattern="EI_EXPOSE_REP2"/>\n\t\t<Class name="com.easysubway.datapack.application.service.DatapackAliasQuarantineCommandService"/>\n\t\t<Method name="&lt;init&gt;" params="com.easysubway.datapack.adapter.out.persistence.JdbcAliasQuarantineQueueRepository,org.springframework.beans.factory.ObjectProvider" returns="void"/>\n\t</Match>\n</FindBugsFilter>',
  );
};
const rebindEntry = (entry, changes, rebinding = {}) => {
  const next = { ...structuredClone(entry), ...changes };
  delete next.rebinding;
  next.identity = rebindingIdentity(next);
  next.rebinding = {
    foundationIdentity: entry.rebinding?.foundationIdentity ?? entry.identity,
    previousIdentity: entry.identity,
    reviewIssueUrl: REBINDING_REVIEW_ISSUE,
    reason: 'Backend #413 reviewed that the source edit keeps the exact fail-fast constructor finding and its suppression rationale unchanged.',
    ...rebinding,
  };
  return next;
};
const reboundLedger = (prior, index, changes, rebinding) => {
  const current = structuredClone(prior);
  current.findings[index] = rebindEntry(prior.findings[index], changes, rebinding);
  return current;
};
const canonicalLedgerBytes = (policy) => `${JSON.stringify({ ...policy, findings: [] }, null, 2).replace('"findings": []', `"findings": [\n${policy.findings.map((finding) => `    ${JSON.stringify(finding)}`).join(',\n')}\n  ]`)}\n`;

test('Backend #413 reviewed rebinding keeps the frozen foundation lineage and passes the prior ledger', () => {
  const prior = rebindingFixtureLedger();
  const index = prior.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  assert.equal(index, 40);
  const current = reboundLedger(prior, index, { sourceSha256: 'e'.repeat(64), startLine: 63, endLine: 63 });
  assert.notEqual(current.findings[index].identity, REBINDING_TARGET);
  assert.equal(current.findings[index].rebinding.foundationIdentity, REBINDING_TARGET);
  assert.equal(current.findings.length, 195);
  assert.equal(validatePolicy(current, REBINDING_TODAY), true);
  assert.equal(validatePriorLedger(current, prior), true);
  assert.equal(validatePriorLedger(current, current), true);
  const second = reboundLedger(current, index, { sourceSha256: 'd'.repeat(64) });
  assert.equal(second.findings[index].rebinding.foundationIdentity, REBINDING_TARGET);
  assert.equal(second.findings[index].rebinding.previousIdentity, current.findings[index].identity);
  assert.equal(validatePolicy(second, REBINDING_TODAY), true);
  assert.equal(validatePriorLedger(second, current), true);
  assert.equal(validateExcludeFilter(current, rebindingFixtureFilter()), true);
});

test('Backend #413 source binding change without a reviewed rebinding fails closed', () => {
  const prior = rebindingFixtureLedger();
  const index = prior.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  const bare = structuredClone(prior);
  delete bare.findings[index].rebinding;
  bare.findings[index].sourceSha256 = 'e'.repeat(64);
  bare.findings[index].identity = rebindingIdentity(bare.findings[index]);
  assert.throws(() => validatePolicy(bare, REBINDING_TODAY), /foundation finding identity inventory mismatch/);
  assert.throws(() => validatePriorLedger(bare, prior), /prior policy identity ledger mismatch/);
  const unchangedIdentity = structuredClone(prior);
  unchangedIdentity.findings[index].rebinding = { foundationIdentity: REBINDING_TARGET, previousIdentity: prior.findings[index].identity, reviewIssueUrl: REBINDING_REVIEW_ISSUE, reason: 'no source change' };
  assert.throws(() => validatePolicy(unchangedIdentity, REBINDING_TODAY), /rebinding previousIdentity must differ from identity/);
  assert.throws(() => validatePriorLedger(unchangedIdentity, prior), /rebinding cannot change without a source rebinding/);
});

test('Backend #413 rebinding is limited to suppression dispositions and FIXED preserves prior rebinding fail-closed', () => {
  const prior = rebindingFixtureLedger();
  const fixedIndex = prior.findings.findIndex(({ disposition }) => disposition === 'FIXED');
  const fixed = reboundLedger(prior, fixedIndex, { sourceSha256: 'e'.repeat(64) });
  assert.throws(() => validatePriorLedger(fixed, prior), /rebinding requires a suppression disposition/);

  const fixRequired = structuredClone(prior);
  fixRequired.transition.phase = 'REMEDIATION_IN_PROGRESS';
  fixRequired.analysis.gradleIgnoreFailures = true;
  const reboundIndex = fixRequired.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  fixRequired.findings[reboundIndex].disposition = 'FIX_REQUIRED';
  fixRequired.findings[reboundIndex].ownerIssueUrl = 'https://github.com/AquilaXk/easysubway-backend/issues/4';
  fixRequired.findings[reboundIndex].ownerIssueTitle = '[Build][Backend][P1] current SpotBugs findings 정리·enforcement 전환';
  fixRequired.findings[reboundIndex].reason = 'Exact current SpotBugs finding requires source-level review and remediation in Backend #4.';
  fixRequired.findings[reboundIndex].removalCondition = 'Remove this entry when the finding disappears or Backend #4 records a root-approved exact terminal disposition.';
  fixRequired.findings[reboundIndex].reviewTrigger = 'Review on any finding identity, source byte, analyzer toolchain, classpath, report schema, or owner-state change.';
  fixRequired.findings[reboundIndex].expiresAt = '2027-02-05';
  fixRequired.findings[reboundIndex].suppression = null;
  assert.throws(() => validatePolicy(fixRequired, REBINDING_TODAY), /rebinding requires a suppression or fixed disposition/);

  const generated = structuredClone(prior);
  generated.findings[reboundIndex].disposition = 'GENERATED_OR_NON_OWNED_EXCLUSION';
  assert.throws(() => validatePolicy(generated, REBINDING_TODAY), /rebinding requires a suppression or fixed disposition/);

  const remediated = structuredClone(prior);
  remediated.findings[reboundIndex].disposition = 'FIXED';
  remediated.findings[reboundIndex].reason = 'Backend #116 removed this exact finding while preserving its prior rebinding lineage.';
  remediated.findings[reboundIndex].removalCondition = 'Reopen Backend #116 if this exact finding or a source-equivalent replacement reappears.';
  remediated.findings[reboundIndex].reviewTrigger = 'Review this terminal decision when the exact source, contract, analyzer, or Backend #116 evidence changes.';
  remediated.findings[reboundIndex].suppression = null;
  assert.equal(validatePolicy(remediated, REBINDING_TODAY), true);
  assert.equal(validatePriorLedger(remediated, prior), true);
  assert.equal(validatePriorLedger(remediated, remediated), true);

  const droppedLineage = structuredClone(remediated);
  delete droppedLineage.findings[reboundIndex].rebinding;
  assert.throws(() => validatePolicy(droppedLineage, REBINDING_TODAY), /foundation finding identity inventory mismatch/);
  assert.throws(() => validatePriorLedger(droppedLineage, prior), /rebinding cannot change without a source rebinding/);

  const mutatedLineage = structuredClone(remediated);
  mutatedLineage.findings[reboundIndex].rebinding.reason = 'mutated while fixing';
  assert.throws(() => validatePriorLedger(mutatedLineage, prior), /rebinding cannot change without a source rebinding/);

  const simultaneousRebindAndFix = reboundLedger(prior, reboundIndex, { sourceSha256: 'e'.repeat(64) });
  simultaneousRebindAndFix.findings[reboundIndex].disposition = 'FIXED';
  simultaneousRebindAndFix.findings[reboundIndex].suppression = null;
  assert.throws(() => validatePriorLedger(simultaneousRebindAndFix, prior), /rebinding requires a suppression disposition/);

  const reopenedToSuppression = structuredClone(prior);
  assert.throws(() => validatePriorLedger(reopenedToSuppression, remediated), /prior fixed finding cannot reopen/);

  const fixedWithSuppression = structuredClone(remediated);
  fixedWithSuppression.findings[reboundIndex].suppression = structuredClone(prior.findings[reboundIndex].suppression);
  assert.throws(() => validatePolicy(fixedWithSuppression, REBINDING_TODAY), /rebinding requires a suppression or fixed disposition/);
});

test('Backend #413 rebinding cannot change the reviewed member, pattern, disposition, or suppression', () => {
  const prior = rebindingFixtureLedger();
  const index = prior.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  const entry = prior.findings[index];
  for (const changes of [
    { bugPattern: 'EI_EXPOSE_REP' },
    { className: 'com.easysubway.route.adapter.out.persistence.OtherRepository' },
    { methodName: 'other' },
    { methodSignature: '(Ljavax/sql/DataSource;)V' },
    { sourcePath: 'backend/src/main/java/com/easysubway/route/adapter/out/persistence/OtherRepository.java' },
    { category: 'STYLE' },
    { priority: 1 },
    { rank: 1 },
    { disposition: 'ACCEPTED_BOUNDED_RISK' },
    { suppression: { ...entry.suppression, reason: 'Different reviewed suppression.' } },
  ]) {
    assert.throws(() => validatePriorLedger(reboundLedger(prior, index, { sourceSha256: 'e'.repeat(64), ...changes }), prior), /rebinding changes the reviewed finding/, JSON.stringify(changes));
  }
  assert.throws(() => validatePriorLedger(reboundLedger(prior, index, { startLine: entry.startLine + 1, endLine: entry.endLine + 1 }), prior), /rebinding requires a changed sourceSha256/);
});

test('Backend #413 rebinding lineage fields are exact', () => {
  const prior = rebindingFixtureLedger();
  const index = prior.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
  const changes = { sourceSha256: 'e'.repeat(64) };
  assert.throws(() => validatePriorLedger(reboundLedger(prior, index, changes, { previousIdentity: 'a'.repeat(64) }), prior), /rebinding previousIdentity does not match the prior ledger/);
  const movedFoundation = reboundLedger(prior, index, changes, { foundationIdentity: 'a'.repeat(64) });
  assert.throws(() => validatePolicy(movedFoundation, REBINDING_TODAY), /foundation finding identity inventory mismatch/);
  assert.throws(() => validatePriorLedger(movedFoundation, prior), /rebinding foundationIdentity breaks the prior lineage/);
  const current = reboundLedger(prior, index, changes);
  const secondMoved = reboundLedger(current, index, { sourceSha256: 'd'.repeat(64) }, { foundationIdentity: current.findings[index].identity });
  assert.throws(() => validatePriorLedger(secondMoved, current), /rebinding foundationIdentity breaks the prior lineage/);
  const carriedEdited = structuredClone(current);
  carriedEdited.findings[index].rebinding.reason = 'rewritten review reason';
  assert.throws(() => validatePriorLedger(carriedEdited, current), /rebinding cannot change without a source rebinding/);
  for (const reason of ['', '   ']) assert.throws(() => validatePolicy(reboundLedger(prior, index, changes, { reason }), REBINDING_TODAY), /rebinding reason must be non-empty text/);
  for (const reviewIssueUrl of ['https://github.com/AquilaXk/other/issues/1', 'https://github.com/AquilaXk/easysubway-backend/pull/409', 'https://github.com/AquilaXk/easysubway-backend/issues/0', 'http://github.com/AquilaXk/easysubway-backend/issues/1']) {
    assert.throws(() => validatePolicy(reboundLedger(prior, index, changes, { reviewIssueUrl }), REBINDING_TODAY), /rebinding review issue URL is invalid/);
  }
  const extraKey = reboundLedger(prior, index, changes);
  extraKey.findings[index].rebinding.approvedBy = 'someone';
  assert.throws(() => validatePolicy(extraKey, REBINDING_TODAY), /rebinding key order is invalid/);
  const reordered = reboundLedger(prior, index, changes);
  const { rebinding, ...rest } = reordered.findings[index];
  reordered.findings[index] = { rebinding, ...rest };
  assert.throws(() => validatePolicy(reordered, REBINDING_TODAY), /finding policy key order is invalid/);
});

test('Backend #413 rebind command recomputes the binding with the gate identity and writes a canonical ledger', () => {
  const directory = mkdtempSync(join(tmpdir(), 'spotbugs-rebind-'));
  try {
    const policyPath = join(directory, 'backend/quality/spotbugs-suppression-policy.json');
    mkdirSync(dirname(policyPath), { recursive: true });
    const base = rebindingFixtureLedger();
    const baseBytes = canonicalLedgerBytes(base);
    writeFileSync(policyPath, baseBytes);
    const git = (...args) => execFileSync('git', ['-c', 'user.email=ci@example.invalid', '-c', 'user.name=ci', ...args], { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    git('init', '-q');
    git('add', 'backend/quality/spotbugs-suppression-policy.json');
    git('commit', '-q', '-m', 'base');
    const index = base.findings.findIndex((finding) => ledgerFoundation(finding) === REBINDING_TARGET);
    const entry = base.findings[index];
    const sourceFile = join(directory, entry.sourcePath);
    mkdirSync(dirname(sourceFile), { recursive: true });
    const sourceText = `${Array.from({ length: 80 }, (_, line) => `// line ${line + 1}`).join('\n')}\n`;
    writeFileSync(sourceFile, sourceText);
    const relativeSource = entry.sourcePath.replace('backend/src/main/java/', '');
    const bug = (type, signature) => `<BugInstance type="${type}" category="${entry.category}" priority="${entry.priority}" rank="${entry.rank}" instanceHash="${entry.analyzerInstanceHash}" instanceOccurrenceNum="0" instanceOccurrenceMax="0"><Class classname="${entry.className}"/><Method classname="${entry.className}" name="&lt;init&gt;" signature="${signature}"/><SourceLine classname="${entry.className}" sourcepath="${relativeSource}" start="64" end="64"/></BugInstance>`;
    const xmlPath = join(directory, 'spotbugsMain.xml');
    writeFileSync(xmlPath, `<?xml version="1.0" encoding="UTF-8"?><BugCollection>${bug(entry.bugPattern, entry.methodSignature)}<Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/></BugCollection>`);
    const gate = new URL('./backend-spotbugs-gate.mjs', import.meta.url).pathname;
    const run = (identity, extra = []) => spawnSync(process.execPath, [gate, 'rebind', '--repo-root', directory, '--policy', policyPath, '--raw-xml', xmlPath, '--base-ref', 'HEAD', '--identity', identity, '--review-issue', REBINDING_REVIEW_ISSUE, '--reason', 'Backend #413 reviewed the unchanged constructor finding after a source edit.', ...extra], { encoding: 'utf8' });
    const fixed = base.findings.find(({ disposition }) => disposition === 'FIXED');
    const rejectedFixed = run(fixed.identity);
    assert.notEqual(rejectedFixed.status, 0);
    assert.match(rejectedFixed.stderr, /rebinding requires a suppression disposition/);
    assert.equal(readFileSync(policyPath, 'utf8'), baseBytes);
    const unknown = run('a'.repeat(64));
    assert.notEqual(unknown.status, 0);
    assert.match(unknown.stderr, /rebind identity is not in the base ledger/);
    const result = run(entry.identity);
    assert.equal(result.status, 0, result.stderr);
    const writtenBytes = readFileSync(policyPath, 'utf8');
    const written = JSON.parse(writtenBytes);
    assert.equal(writtenBytes, canonicalLedgerBytes(written));
    const expected = rebindEntry(entry, { startLine: 64, endLine: 64, sourceSha256: digest(sourceText) }, { reason: 'Backend #413 reviewed the unchanged constructor finding after a source edit.' });
    assert.deepEqual(written.findings[index], expected);
    assert.deepEqual(written.findings.filter((_, position) => position !== index), base.findings.filter((_, position) => position !== index));
    assert.equal(validatePolicy(written, REBINDING_TODAY), true);
    assert.equal(validatePriorLedger(written, base), true);
    const rerun = run(entry.identity);
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(readFileSync(policyPath, 'utf8'), writtenBytes);
    writeFileSync(xmlPath, `<?xml version="1.0" encoding="UTF-8"?><BugCollection>${bug(entry.bugPattern, '()V')}<Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/></BugCollection>`);
    const missing = run(entry.identity);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /rebind requires exactly one matching BugInstance/);
    assert.equal(readFileSync(policyPath, 'utf8'), writtenBytes);
    const localFixed = structuredClone(base);
    localFixed.findings[index].disposition = 'FIXED';
    localFixed.findings[index].suppression = null;
    writeFileSync(policyPath, canonicalLedgerBytes(localFixed));
    writeFileSync(xmlPath, `<?xml version="1.0" encoding="UTF-8"?><BugCollection>${bug(entry.bugPattern, entry.methodSignature)}<Errors errors="0" missingClasses="0"/><FindBugsSummary total_bugs="1"/></BugCollection>`);
    const rejectedLocalFixed = run(entry.identity);
    assert.notEqual(rejectedLocalFixed.status, 0);
    assert.match(rejectedLocalFixed.stderr, /rebinding requires a suppression disposition/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('Backend #413 rebound suppressed findings keep line bindings inside the current source', () => {
  const directory = mkdtempSync(join(tmpdir(), 'spotbugs-rebound-lines-'));
  try {
    const path = join(directory, 'Example.java');
    writeFileSync(path, 'a\nb\nc\n');
    const rebinding = { foundationIdentity: 'a'.repeat(64), previousIdentity: 'b'.repeat(64), reviewIssueUrl: REBINDING_REVIEW_ISSUE, reason: 'reviewed' };
    const finding = { sourcePath, sourceSha256: digest('a\nb\nc\n'), className: 'com.example.Example', methodName: '<init>', methodSignature: '()V', startLine: 2, endLine: 3, suppression: {}, rebinding };
    const sourceEntries = [{ path, repositoryPath: sourcePath, sha256: digest('a\nb\nc\n') }], classEntries = [{ repositoryPath: 'backend/build/classes/java/main/com/example/Example.class' }];
    const bindings = { classDirs: ['/classes'], auxClassPaths: [], javapPath: '/jdk/bin/javap', javaInstallationPath: '/jdk', memberInspector: () => new Map([['<init>\u0000()V', 1]]) };
    assert.equal(validateSuppressedBindings({ findings: [finding], sourceEntries, classEntries, ...bindings }), true);
    assert.equal(validateSuppressedBindings({ findings: [{ ...finding, startLine: null, endLine: null }], sourceEntries, classEntries, ...bindings }), true);
    for (const lines of [{ startLine: 4, endLine: 4 }, { startLine: 0, endLine: 1 }, { startLine: 3, endLine: 2 }, { startLine: 1.5, endLine: 2 }]) {
      assert.throws(() => validateSuppressedBindings({ findings: [{ ...finding, ...lines }], sourceEntries, classEntries, ...bindings }), /rebound finding line binding is outside source/, JSON.stringify(lines));
    }
    assert.equal(validateSuppressedBindings({ findings: [{ ...finding, startLine: 9, endLine: 9, rebinding: undefined }].map(({ rebinding: _, ...rest }) => rest), sourceEntries, classEntries, ...bindings }), true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
