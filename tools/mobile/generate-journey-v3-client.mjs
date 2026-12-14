import { spawnSync } from 'node:child_process';
import { constants, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  canonicalJson,
  duplicateFreeJson,
  exactKeys,
  expectedSchemasProjectionSha256,
  fail,
  pendingContractAdditions,
  regular,
  resourcePaths,
  sha256,
  validateContractInput,
} from './lib/journey-v3-client-contract.mjs';
import {
  assertJourneyV3KeyCoverage,
  journeyV3KeyCoverageMismatches,
  renderClosedErrors,
  renderDartContract,
  renderDartEnums,
  renderResponseModels,
  renderStrictModels,
  renderStrictValidation,
  renderValidatedRequestModels,
  renderWalkingPaceResponseModels,
  undeployedRequiredFields,
} from './lib/journey-v3-client-renderers.mjs';

const repositoryRoot = resolve(import.meta.dirname, '..', '..');
const generatorSourcePath = fileURLToPath(import.meta.url);
const trackedLock = join(repositoryRoot, 'contracts/mobile/journey-v3-client.lock.json');
const generatedDartPaths = Object.freeze(['journey_v3_contract.dart', 'journey_v3_enums.dart', 'journey_v3_error.dart', 'journey_v3_models.dart', 'journey_v3_validation.dart']);
const generationReceiptName = 'journey_v3_generation_receipt.json';
const formatterIdentity = Object.freeze({ command: 'dart format', sdkVersion: '3.12.0' });
const generatorIdentity = Object.freeze({ id: 'easysubway-mobile-journey-v3-client', version: '2.0.0' });
const mobileRepository = 'AquilaXk/easysubway';
const nodeRuntime = Object.freeze({ command: 'node', majorVersion: 24 });
const mobileSourcePaths = Object.freeze([
  'contracts/mobile/journey-v3-client.lock.json',
  'tools/mobile/generate-journey-v3-client.mjs',
  'tools/mobile/lib/journey-v3-client-contract.mjs',
  'tools/mobile/lib/journey-v3-client-renderers.mjs',
]);
const contractModulePath = join(repositoryRoot, mobileSourcePaths[2]);
const rendererModulePath = join(repositoryRoot, mobileSourcePaths[3]);
const logicalCommand = Object.freeze({
  program: 'node',
  script: 'tools/mobile/generate-journey-v3-client.mjs',
  arguments: ['--contract-root', '<staged-contract-root>', '--lock', 'contracts/mobile/journey-v3-client.lock.json', '--output-root', '<absent-output-root>', '--receipt', '<output-root>/journey_v3_generation_receipt.json'],
});
const supportedFeatures = Object.freeze(['array', 'boolean', 'closed-object', 'enum', 'integer-bounds', 'json-post', 'local-ref', 'nullable', 'openapi-3.0.3', 'request-response-security', 'strict-yaml-subset', 'string-constraints', 'tagged-one-of']);

function configSha256() {
  return sha256(Buffer.from(canonicalJson({
    schemaProjectionSha256: expectedSchemasProjectionSha256,
    resourcePaths,
    mobileSourcePaths,
    generatedDartPaths,
    generationReceiptName,
    supportedFeatures,
    formatterIdentity,
  }), 'utf8'));
}

function validateNodeRuntime(nodeMajorVersion = Number(process.versions.node.split('.')[0])) {
  if (Number(nodeMajorVersion) !== nodeRuntime.majorVersion) fail(`Node ${nodeRuntime.majorVersion} is required`);
}

function mobileSourceIdentity(snapshot) {
  const sourceFiles = Object.freeze([
    Object.freeze({ path: mobileSourcePaths[0], sha256: sha256(snapshot.lockBytes) }),
    Object.freeze({ path: mobileSourcePaths[1], sha256: sha256(snapshot.generatorBytes) }),
    Object.freeze({ path: mobileSourcePaths[2], sha256: sha256(snapshot.contractModuleBytes) }),
    Object.freeze({ path: mobileSourcePaths[3], sha256: sha256(snapshot.rendererModuleBytes) }),
  ]);
  return Object.freeze({
    repository: mobileRepository,
    sourceFiles,
    generationSourceTreeSha256: sha256(Buffer.from(sourceFiles.map(({ path, sha256: digest }) => `${path}\0${digest}\n`).join(''), 'utf8')),
  });
}

function snapshotGenerationInput({ contractRoot, lockPath }, enforceTrackedLock) {
  if (enforceTrackedLock && resolve(lockPath) !== trackedLock) fail('lock must be the tracked journey-v3-client lock');
  return Object.freeze({
    generatorBytes: regular(generatorSourcePath, 'generator source'),
    contractModuleBytes: regular(contractModulePath, 'contract module source'),
    rendererModuleBytes: regular(rendererModulePath, 'renderer module source'),
    lockBytes: regular(lockPath, 'lock'),
    stageReceiptBytes: regular(join(contractRoot, 'journey-v3-contract-stage-receipt.json'), 'stage receipt'),
    resourceBytes: Object.freeze(Object.fromEntries(resourcePaths.map((path) => [path, regular(join(contractRoot, path), path)]))),
  });
}

function assertSnapshotUnchanged({ contractRoot, lockPath }, snapshot) {
  const entries = [
    [generatorSourcePath, 'generator source', snapshot.generatorBytes],
    [contractModulePath, 'contract module source', snapshot.contractModuleBytes],
    [rendererModulePath, 'renderer module source', snapshot.rendererModuleBytes],
    [lockPath, 'lock', snapshot.lockBytes],
    [join(contractRoot, 'journey-v3-contract-stage-receipt.json'), 'stage receipt', snapshot.stageReceiptBytes],
    ...resourcePaths.map((path) => [join(contractRoot, path), path, snapshot.resourceBytes[path]]),
  ];
  for (const [path, label, expected] of entries) {
    if (!regular(path, label).equals(expected)) fail(`${label} changed during generation`);
  }
}

function validate(options) {
  return validateContractInput({ ...options, trackedLock });
}

export function renderJourneyV3ValidationAndEnumsForTest(options) {
  const ir = validate({ ...options, enforceTrackedLock: false });
  return Object.freeze({ validation: renderStrictValidation(), enums: renderDartEnums(ir) });
}

export function renderJourneyV3RequestModelsForTest(options) {
  validate({ ...options, enforceTrackedLock: false });
  return renderValidatedRequestModels();
}

export function renderJourneyV3ResponseModelsForTest(options) {
  validate({ ...options, enforceTrackedLock: false });
  return renderWalkingPaceResponseModels(renderResponseModels());
}

export function renderJourneyV3ModelsForTest(options) {
  const ir = validate({ ...options, enforceTrackedLock: false });
  return renderStrictModels(ir);
}

export function renderJourneyV3ErrorsAndBarrelForTest(options) {
  const ir = validate({ ...options, enforceTrackedLock: false });
  const lock = duplicateFreeJson(regular(options.lockPath, 'lock').toString('utf8'), 'lock');
  return Object.freeze({ error: renderClosedErrors(ir), contract: renderDartContract(lock, ir.sessionIntegrity) });
}

export function renderJourneyV3DartLiteralSeamForTest({ enumToken, lock }) {
  return Object.freeze({
    enums: renderDartEnums({ schemas: { SpecialWire: { type: 'string', enum: [enumToken] } }, errorDispositions: [{ semanticCategory: 'TEST', primaryActionKey: 'test.action' }] }),
    contract: renderDartContract(lock),
  });
}

// Test seam: replace the transition tables or mutate the rendered models to
// prove which drifts the gate catches.
export function journeyV3KeyCoverageMismatchesForTest(options, { pendingAdditions = pendingContractAdditions, undeployed = undeployedRequiredFields, transformModels = (source) => source } = {}) {
  const ir = validate({ ...options, enforceTrackedLock: false, pendingAdditions });
  return journeyV3KeyCoverageMismatches(ir, [transformModels(renderStrictModels(ir)), renderClosedErrors(ir)], undeployed);
}

export function journeyV3TransitionTablesForTest() {
  return Object.freeze({ pendingAdditions: [...pendingContractAdditions], undeployed: new Map(undeployedRequiredFields) });
}

function renderFiles(options, enforceTrackedLock, snapshot) {
  const ir = validate({ ...options, enforceTrackedLock, enforceSchemasProjection: enforceTrackedLock || options.enforceSchemasProjection === true, snapshot });
  const lockBytes = snapshot?.lockBytes ?? regular(options.lockPath, 'lock');
  const lock = duplicateFreeJson(lockBytes.toString('utf8'), 'lock');
  const generatedHeader = (source) => {
    const generated = source.replace(/^\/\/ Test-only [^\n]+\n/, '// Generated from the locked Journey V3 contract.\n');
    const firstLineEnd = generated.indexOf('\n');
    if (!generated.startsWith('// Generated ') || firstLineEnd < 0) fail('generated Dart header is not canonical');
    return `// GENERATED CODE - DO NOT MODIFY BY HAND\n// dart format width=200\n${generated}`;
  };
  const files = Object.freeze({
    'journey_v3_contract.dart': generatedHeader(renderDartContract(lock, ir.sessionIntegrity)),
    'journey_v3_enums.dart': generatedHeader(renderDartEnums(ir)),
    'journey_v3_error.dart': generatedHeader(renderClosedErrors(ir)),
    'journey_v3_models.dart': generatedHeader(renderStrictModels(ir)),
    'journey_v3_validation.dart': generatedHeader(renderStrictValidation()),
  });
  assertJourneyV3KeyCoverage(ir, [files['journey_v3_models.dart'], files['journey_v3_error.dart']]);
  return files;
}

export function renderJourneyV3FilesForTest(options) {
  return renderFiles(options, false);
}

function formatRenderedDart(rendered, dartExecutable = 'dart') {
  const version = spawnSync(dartExecutable, ['--version'], { encoding: 'utf8', timeout: 10_000 });
  const versionText = `${version.stdout ?? ''}${version.stderr ?? ''}`.trim();
  if (version.error || version.status !== 0 || !versionText.startsWith(`Dart SDK version: ${formatterIdentity.sdkVersion} `)) {
    fail(`Dart formatter is required at exact SDK ${formatterIdentity.sdkVersion}`);
  }
  const formatRoot = mkdtempSync(join(tmpdir(), 'journey-v3-dart-format-'));
  try {
    const paths = generatedDartPaths.map((path) => join(formatRoot, path));
    for (let index = 0; index < paths.length; index += 1) writeFileSync(paths[index], rendered[generatedDartPaths[index]], { flag: 'wx', mode: 0o600 });
    const result = spawnSync(dartExecutable, ['format', ...paths], { encoding: 'utf8', timeout: 10_000 });
    if (result.error || result.status !== 0) fail('Dart formatter failed');
    return Object.freeze(Object.fromEntries(generatedDartPaths.map((path, index) => [path, regular(paths[index], `formatted ${path}`)])));
  } finally {
    rmSync(formatRoot, { recursive: true, force: true });
  }
}

function buildGeneration(options, enforceTrackedLock) {
  const snapshot = snapshotGenerationInput(options, enforceTrackedLock);
  if (enforceTrackedLock) validateNodeRuntime(options.nodeMajorVersion);
  const lock = duplicateFreeJson(snapshot.lockBytes.toString('utf8'), 'lock');
  const rendered = renderFiles(options, enforceTrackedLock, snapshot);
  const formatted = formatRenderedDart(rendered, options.dartExecutable);
  const files = generatedDartPaths.map((path) => Object.freeze({ path, sha256: sha256(formatted[path]) }));
  const treeSha256 = sha256(Buffer.from(files.map(({ path, sha256: digest }) => `${path}\0${digest}\n`).join(''), 'utf8'));
  const receipt = Object.freeze({
    schemaVersion: 2,
    generator: Object.freeze({ ...generatorIdentity, sourceSha256: sha256(snapshot.generatorBytes), formatter: formatterIdentity }),
    mobileRepository: mobileSourceIdentity(snapshot),
    runtime: Object.freeze({ node: nodeRuntime }),
    command: logicalCommand,
    configSha256: configSha256(),
    lockSha256: sha256(snapshot.lockBytes),
    producer: lock.producer,
    artifact: lock.artifact,
    payload: lock.payload,
    publicationReceiptSha256: lock.publicationReceiptSha256,
    resources: lock.resources,
    supportedFeatures,
    files,
    treeSha256,
  });
  const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
  assertSnapshotUnchanged(options, snapshot);
  return Object.freeze({
    files: Object.freeze(Object.fromEntries([
      ...generatedDartPaths.map((path) => [path, formatted[path]]),
      [generationReceiptName, receiptBytes],
    ])),
    receipt,
    snapshot,
  });
}

export function buildJourneyV3GenerationForDrift(options) {
  const generation = buildGeneration(options, true);
  assertSnapshotUnchanged(options, generation.snapshot);
  return Object.freeze({ files: generation.files, receipt: generation.receipt });
}

export function selectJourneyV3GenerationReceiptForDrift(receiptBytes) {
  const receipt = duplicateFreeJson(Buffer.from(receiptBytes).toString('utf8'), 'generation receipt');
  exactKeys(receipt, ['schemaVersion', 'generator', 'mobileRepository', 'runtime', 'command', 'configSha256', 'lockSha256', 'producer', 'artifact', 'payload', 'publicationReceiptSha256', 'resources', 'supportedFeatures', 'files', 'treeSha256'], 'generation receipt');
  exactKeys(receipt.generator, ['id', 'version', 'sourceSha256', 'formatter'], 'generation receipt.generator');
  exactKeys(receipt.mobileRepository, ['repository', 'sourceFiles', 'generationSourceTreeSha256'], 'generation receipt.mobileRepository');
  exactKeys(receipt.runtime, ['node'], 'generation receipt.runtime');
  exactKeys(receipt.runtime.node, ['command', 'majorVersion'], 'generation receipt.runtime.node');
  exactKeys(receipt.command, ['program', 'script', 'arguments'], 'generation receipt.command');
  const sourceFiles = receipt.mobileRepository.sourceFiles;
  if (Array.isArray(sourceFiles)) sourceFiles.forEach((sourceFile, index) => exactKeys(sourceFile, ['path', 'sha256'], `generation receipt.mobileRepository.sourceFiles ${index}`));
  if (receipt.schemaVersion !== 2 || receipt.generator.id !== generatorIdentity.id || receipt.generator.version !== generatorIdentity.version || !/^[a-f0-9]{64}$/.test(receipt.generator.sourceSha256) || JSON.stringify(receipt.generator.formatter) !== JSON.stringify(formatterIdentity) || receipt.mobileRepository.repository !== mobileRepository || !Array.isArray(sourceFiles) || sourceFiles.length !== mobileSourcePaths.length || sourceFiles.some(({ path, sha256: digest }, index) => path !== mobileSourcePaths[index] || !/^[a-f0-9]{64}$/.test(digest)) || !/^[a-f0-9]{64}$/.test(receipt.mobileRepository.generationSourceTreeSha256) || receipt.mobileRepository.generationSourceTreeSha256 !== sha256(Buffer.from(sourceFiles.map(({ path, sha256: digest }) => `${path}\0${digest}\n`).join(''), 'utf8')) || JSON.stringify(receipt.runtime.node) !== JSON.stringify(nodeRuntime) || JSON.stringify(receipt.command) !== JSON.stringify(logicalCommand) || receipt.configSha256 !== configSha256()) {
    fail('generation receipt has unsupported v2 generator identity');
  }
  return Object.freeze(receipt);
}

export function journeyV3ReceiptV2ContractForTest(snapshot) {
  return Object.freeze({
    generator: Object.freeze({ ...generatorIdentity, formatter: formatterIdentity }),
    mobileRepository: mobileSourceIdentity(snapshot),
    runtime: Object.freeze({ node: nodeRuntime }),
    command: logicalCommand,
    configSha256: configSha256(),
  });
}

export function validateJourneyV3NodeRuntimeForTest(nodeMajorVersion) {
  return validateNodeRuntime(nodeMajorVersion);
}

function assertOutputParent(outputRoot) {
  const parent = dirname(outputRoot);
  let stat;
  try { stat = lstatSync(parent); } catch { fail('output parent must be an existing directory'); }
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail('output parent must be a real non-symlink directory');
}

function createExclusive(path, bytes, createdPaths) {
  let fd;
  try {
    fd = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    createdPaths.push(path);
    writeFileSync(fd, bytes);
  } catch (error) {
    if (error.message.startsWith('generate-journey-v3-client:')) throw error;
    fail(`cannot create ${path}`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function publishGeneration(options, generation) {
  const outputRoot = resolve(options.outputRoot);
  const receiptPath = resolve(options.receiptPath);
  if (receiptPath !== join(outputRoot, generationReceiptName)) fail('receipt must be the exact output-root generation receipt');
  assertOutputParent(outputRoot);
  try { mkdirSync(outputRoot, { mode: 0o700 }); } catch { fail('output root must be absent'); }
  const createdPaths = [];
  try {
    for (const path of generatedDartPaths) createExclusive(join(outputRoot, path), generation.files[path], createdPaths);
    if (options.beforeReceiptForTest !== undefined) options.beforeReceiptForTest();
    assertSnapshotUnchanged(options, generation.snapshot);
    createExclusive(receiptPath, generation.files[generationReceiptName], createdPaths);
  } catch (error) {
    for (const path of createdPaths.reverse()) { try { unlinkSync(path); } catch {} }
    try { rmdirSync(outputRoot); } catch {}
    throw error;
  }
  return Object.freeze({ outputRoot, receiptPath, receipt: generation.receipt });
}

export function generateJourneyV3ClientForTest(options) {
  return publishGeneration(options, buildGeneration(options, false));
}

function parseArguments(argv) {
  if (argv.length !== 8 || argv[0] !== '--contract-root' || argv[2] !== '--lock' || argv[4] !== '--output-root' || argv[6] !== '--receipt') {
    fail('usage is --contract-root <root> --lock <lock> --output-root <absent> --receipt <output>/journey_v3_generation_receipt.json');
  }
  return { contractRoot: argv[1], lockPath: argv[3], outputRoot: argv[5], receiptPath: argv[7] };
}

export function validateJourneyV3ClientInputForTest(options) {
  return validate({ ...options, enforceTrackedLock: false, enforceSchemasProjection: options.enforceSchemasProjection === true });
}

if (process.argv[1] === generatorSourcePath) {
  try {
    const options = parseArguments(process.argv.slice(2));
    publishGeneration(options, buildGeneration(options, true));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
