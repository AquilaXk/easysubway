import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { canonicalJson } from "../datapack/lib/manifest-validation.mjs";
import { sha256 } from "../lib/hash.mjs";
import { buildReleaseRequestBinding } from "../datapack/build-release-request-binding.mjs";
import { evaluateGithubExpression } from "./github-expression.mjs";
import { repositoryWorkflows } from "./workflow-secret-classification.mjs";
import {
  MODE_ARGS_KEYS,
  assertExecutableProductionDecision,
  assertReleaseBuildSpecContent,
  extractMapCatalogSourceSqlite,
  parseAndValidateServerRouteDescriptor,
  parseModeArgs,
  prepareNoChangeReleaseIdentity,
  readScheduledReleaseRequestId,
  reusePublishedReleaseRequestBinding,
  validateReleaseBuildSpecAndRequest,
  verifyMapCatalogPublicationHandoff,
  verifyRemoteValidationSummary,
  writeObservabilityMetadata,
  writePublishedReleaseOutputs,
  writeReleaseDecisionSummary,
} from "./datapack-release-steps.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const yml = readFileSync(path.join(root, ".github/workflows/datapack-release.yml"), "utf8");
const stepsSource = readFileSync(path.join(root, "tools/ci/datapack-release-steps.mjs"), "utf8");

test("release workflow는 owned deterministic-release subset만 실행한다", () => {
  const step = yml.match(
    /- name: Data Pack Release \/ Validate ITX-청춘 coverage contract[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(step, "ITX coverage contract 검증 스텝을 찾지 못함");
  assert.match(
    step,
    /node tools\/ci\/data-test-discovery\.mjs run --class deterministic-release/,
  );
  assert.doesNotMatch(step, /node\s+--test|\.test\.mjs/);
});

test("nationwide candidate binding은 candidate effects 전에 release 경계에서 검증한다", () => {
  assert.match(yml, /EASYSUBWAY_DATAPACK_SCOPE_POLICY: release\/product-gates\/production-datapack-scope\.json/);
  const step = yml.match(
    /- name: Data Pack Release \/ Validate nationwide candidate binding[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(step, "nationwide candidate binding 검증 스텝을 찾지 못함");
  assert.match(step, /mode == 'release-candidate' \|\| steps\.release-mode\.outputs\.mode == 'candidate-create'/);
  assert.match(step, /node tools\/datapack\/validate-candidate-source-set\.mjs --build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}" --scope "\$\{EASYSUBWAY_DATAPACK_SCOPE_POLICY\}"/);
  assert.ok(
    yml.indexOf("Data Pack Release / Stage product contracts")
      < yml.indexOf("Data Pack Release / Validate nationwide candidate binding")
      && yml.indexOf("Data Pack Release / Validate nationwide candidate binding")
        < yml.indexOf("Data Pack Release / Validate source snapshot freshness"),
    "candidate binding은 contracts 뒤, freshness와 credential effects 전에 있어야 한다",
  );
  assert.ok(
    yml.indexOf("Data Pack Release / Validate nationwide candidate binding")
      < yml.indexOf("Data Pack Release / Restore candidate signing credentials"),
  );
});

test("current release freshness gate는 deterministic-release와 같은 조건에서 evidence generation 전에 실행된다", () => {
  const step = (name) => yml.match(
    new RegExp(`- name: ${name}[\\s\\S]*?\\n\\s+- name:`),
  )?.[0];
  const deterministicRelease = step("Data Pack Release / Validate ITX-청춘 coverage contract");
  const currentFreshness = step("Data Pack Release / Verify current ITX-청춘 release freshness");
  assert.ok(deterministicRelease, "deterministic-release step을 찾지 못함");
  assert.ok(currentFreshness, "current release freshness step을 찾지 못함");
  const condition = "steps.release-mode.outputs.is-pointer-only != 'true' && steps.release-mode.outputs.mode != 'production-publish'";
  assert.match(deterministicRelease, new RegExp(condition));
  assert.match(currentFreshness, new RegExp(condition));
  assert.match(currentFreshness, /node tools\/datapack\/apply-itx-topology-to-bundled-pack\.mjs --check/);
  assert.doesNotMatch(currentFreshness, /--require-fresh/u, "current-only 계약은 freshness 우회 플래그를 거부한다");
  assert.ok(
    yml.indexOf("Data Pack Release / Validate ITX-청춘 coverage contract")
      < yml.indexOf("Data Pack Release / Verify current ITX-청춘 release freshness"),
    "current release freshness는 deterministic-release 뒤에 실행되어야 한다",
  );
  assert.ok(
    yml.indexOf("Data Pack Release / Verify current ITX-청춘 release freshness")
      < yml.indexOf("Data Pack Release / Write release evidence bundle"),
    "current release freshness는 release evidence 생성 전에 실행되어야 한다",
  );
});

test("candidate pin currency 검사는 release-candidate 전용 class로 evidence 생성 전에 실행한다", () => {
  const step = yml.match(
    /- name: Data Pack Release \/ Validate candidate pin currency[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(step, "candidate pin currency 검증 스텝을 찾지 못함");
  assert.match(step, /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'release-candidate' \}\}/);
  assert.match(step, /node tools\/ci\/data-test-discovery\.mjs run --class release-candidate-currency --max-workers 1/);
  assert.doesNotMatch(step, /continue-on-error:\s*true|node\s+--test|\.test\.mjs/);
  assert.ok(
    yml.indexOf("Data Pack Release / Validate candidate pin currency")
      < yml.indexOf("Data Pack Release / Write release evidence bundle"),
    "candidate pin currency 검사는 release evidence 생성 전에 실행되어야 한다",
  );
});

test("observability metadata는 active pack만 식별하고 첫 pack으로 대체하지 않는다", () => {
  const metadata = yml.match(
    /- name: Data Pack Release \/ Write observability metadata[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(metadata, "observability metadata 스텝을 찾지 못함");
  assert.match(metadata, /node tools\/ci\/datapack-release-steps\.mjs write-observability-metadata/);
  const observabilityFn = stepsSource.match(
    /export function writeObservabilityMetadata\([\s\S]*?\n\}\n/,
  )?.[0];
  assert.ok(observabilityFn, "writeObservabilityMetadata 함수를 찾지 못함");
  assert.match(observabilityFn, /const activePack = manifest\.activePack;/);
  assert.match(observabilityFn, /packVersion = "unselected";/);
  assert.match(observabilityFn, /if \(activePack\?\.id && activePack\?\.version\) \{/);
  assert.doesNotMatch(observabilityFn, /fallbackPack/);
  assert.doesNotMatch(observabilityFn, /manifest\.packs\?\.\[0\]/);
});

test("candidate-create는 홈 릴레이 자격증명과 descriptor-last writer만 사용한다", () => {
  const relay = yml.match(/- name: Data Pack Release \/ Open home object storage relay[\s\S]*?\n\s+- name:/)?.[0];
  const credentials = yml.match(/- name: Data Pack Release \/ Validate candidate home object storage env[\s\S]*?\n\s+- name:/)?.[0];
  const publish = yml.match(/- name: Data Pack Release \/ Publish OCI candidate descriptor[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(relay); assert.ok(credentials); assert.ok(publish);
  assert.match(relay, /mode == 'production-publish' \|\| steps\.release-mode\.outputs\.mode == 'candidate-create'/);
  assert.match(relay, /uses: \.\/\.github\/actions\/home-minio-relay/);
  assert.match(relay, /access-key: \$\{\{ secrets\.HOME_MINIO_ACCESS_KEY \}\}/);
  assert.match(relay, /secret-key: \$\{\{ secrets\.HOME_MINIO_SECRET_KEY \}\}/);
  assert.match(credentials, /mode == 'candidate-create'/);
  for (const name of ["HOME_MINIO_RELAY_ENDPOINT", "EASYSUBWAY_OBJECT_STORAGE_ENDPOINT", "EASYSUBWAY_OBJECT_STORAGE_REGION", "EASYSUBWAY_DATAPACK_BUCKET", "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY", "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY"]) assert.match(credentials, new RegExp(name));
  assert.doesNotMatch(yml, /EASYSUBWAY_CANDIDATE_OCI_/);
  assert.doesNotMatch(yml, /compat\.objectstorage/);
  assert.match(publish, /build-datapack-candidate-tuple\.mjs/);
  assert.match(publish, /--root "\$\{EASYSUBWAY_DATAPACK_STAGE\}" --repo-root "\$\{GITHUB_WORKSPACE\}" --build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}"/);
  assert.match(publish, /build-candidate-oci-artifact-descriptor\.mjs/);
  assert.match(publish, /--namespace home --bucket "\$\{EASYSUBWAY_DATAPACK_BUCKET\}"/);
  assert.match(publish, /publish-candidate-oci-artifact\.mjs/);
  assert.doesNotMatch(publish, /actions\/upload-artifact|publish-object-storage|catalog\/current\.json.*PUT/);
  assert.match(yml, /GITHUB_RUN_ATTEMPT.*!= "1"/);
  for (const matched of yml.matchAll(/- name:.*?[\s\S]*?uses: actions\/upload-artifact@[\s\S]*?(?=\n\s+- name:|$)/g)) {
    assert.match(matched[0], /if:.*mode != 'candidate-create'/, "candidate-create must not upload Actions artifacts");
  }
});

test("route-final candidate parity는 runtime receipts를 canonical stage 밖 companion artifact로 분리한다", () => {
  const step = (name) => yml.indexOf(`- name: ${name}`);
  const coverage = yml.slice(step("Data Pack Release / Validate accessibility source coverage"), step("Data Pack Release / Write coverage gap evidence"));
  assert.match(coverage, /buildSpec\.publishedAt/);
  assert.doesNotMatch(coverage, /date -u/);
  const override = yml.slice(step("Data Pack Release / Configure candidate execution evidence"), step("Data Pack Release / Write release evidence bundle"));
  assert.match(override, /mode == 'release-candidate'/);
  assert.match(override, /EASYSUBWAY_RELEASE_EVIDENCE_BUNDLE=\$\{EASYSUBWAY_DATAPACK_EXECUTION_EVIDENCE_DIR\}/);
  assert.match(override, /EASYSUBWAY_DATAPACK_RELEASE_DECISION=\$\{EASYSUBWAY_DATAPACK_EXECUTION_EVIDENCE_DIR\}/);
  assert.match(yml, /EASYSUBWAY_DATAPACK_EXECUTION_EVIDENCE_DIR=.*execution-evidence/);
  const metadata = step("Data Pack Release / Build candidate promotion metadata");
  const companion = step("Data Pack Release / Upload candidate execution evidence");
  const canonical = step("Data Pack Release / Upload candidate promotion artifact");
  assert.ok(metadata < canonical && metadata < companion);
  const companionText = yml.slice(companion, step("Data Pack Release / Publish staged data packs to object storage"));
  assert.match(companionText, /release-evidence-bundle\.json/);
  assert.match(companionText, /release-decision\.json/);
  assert.doesNotMatch(yml.slice(step("Data Pack Release / Configure temp directories"), step("Data Pack Release / Configure candidate execution evidence")), /execution-evidence\/release-evidence-bundle/);
  assert.ok(step("Data Pack Release / Stage current server route bundle candidate") < metadata);
  const productionMetadata = yml.slice(step("Data Pack Release / Validate production artifact metadata"), step("Data Pack Release / Download exact production artifacts"));
  assert.match(productionMetadata, /easysubway-datapack-candidate-execution-evidence-\$\{EASYSUBWAY_DATAPACK_CANDIDATE_RUN_ID\}/);
  assert.match(productionMetadata, /require-workflow-artifact\.mjs/);
  const download = yml.slice(step("Data Pack Release / Download exact candidate execution evidence"), step("Data Pack Release / Download exact promotion artifact"));
  assert.match(download, /name: easysubway-datapack-candidate-execution-evidence-\$\{\{ steps\.release-mode\.outputs\.candidate_run_id \}\}/);
  assert.match(download, /run-id: \$\{\{ steps\.release-mode\.outputs\.candidate_run_id \}\}/);
  assert.doesNotMatch(download, /EASYSUBWAY_DATAPACK_STAGE/);
  const verify = yml.slice(step("Data Pack Release / Verify attested promotion and candidate bytes"), step("Data Pack Release / Stage verified candidate artifact"));
  assert.match(verify, /execution_entries[\s\S]*== 2/);
  assert.match(verify, /release-evidence-bundle\.json release-decision\.json/);
  assert.match(verify, /execution_root="\$\{RUNNER_TEMP\}\/downloaded-candidate-execution-evidence"/);
  assert.match(verify, /EASYSUBWAY_RELEASE_EVIDENCE_BUNDLE=\$\{execution_root\}\/release-evidence-bundle\.json/);
  assert.doesNotMatch(verify, /EASYSUBWAY_DATAPACK_RELEASE_DECISION=/);
  const lateDecision = yml.slice(step("Data Pack Release / Upload release decision artifact"), step("Data Pack Release / Upload staged data packs"));
  assert.match(lateDecision, /always\(\) && steps\.release-mode\.outputs\.mode != 'release-candidate' && (?:steps\.release-mode\.outputs\.mode != 'candidate-create' && )?steps\.release-decision\.outputs\.outcome != ''/);
});

test("release-candidate parity는 runtime GO와 분리되고 production publish는 GO를 유지한다", () => {
  const validation = yml.match(
    /- name: Data Pack Release \/ Validate release evidence bundle[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(validation, "release evidence validation 스텝을 찾지 못함");
  assert.match(
    validation,
    /if \[\[ "\$\{EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "production-publish" \]\]; then\s*\n\s*bundle_args\+=\(--require-pass\)/,
  );
  assert.doesNotMatch(validation, /\^\(release-candidate\|production-publish\)\$/);
  const publishValidation = yml.match(
    /- name: Data Pack Release \/ Publish staged data packs to object storage[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(publishValidation, "production publish evidence validation 스텝을 찾지 못함");
  assert.match(publishValidation, /--require-pass/);
});

test("candidate-create는 생성 입력만 받고 release·provider credential 경로와 격리된다", () => {
  const step = (name) => {
    const start = yml.indexOf(`- name: ${name}`);
    assert.notEqual(start, -1, `${name} 스텝을 찾지 못함`);
    const next = yml.indexOf("\n      - name:", start + 1);
    return yml.slice(start, next === -1 ? undefined : next);
  };
  assert.match(yml, /options: \[exploratory, candidate-create, release-candidate, production-publish, rollback, rollout-update, map-catalog-publish\]/);
  const mode = step("Data Pack Release / Validate release mode inputs");
  assert.match(mode, /mode\}" == "candidate-create"/);
  assert.match(mode, /GITHUB_EVENT_NAME\}" != "workflow_dispatch"/);
  assert.match(mode, /target_channel\}" != "production"/);
  assert.match(mode, /allow_gaps\}" != "false"/);
  assert.match(mode, /repo-relative non-fixture build spec/);
  assert.match(mode, /assert_release_build_spec_content\(\) \{/);
  assert.match(mode, /node tools\/ci\/datapack-release-steps\.mjs assert-release-build-spec-content "\$1"/);
  assert.match(stepsSource, /buildSpec\.fixturePath/);
  assert.match(stepsSource, /\(fixture\|debug\|demo\|sample\)\/i/);
  assert.match(stepsSource, /fixtures/);
  const buildSpecContentGuards = mode.match(/assert_release_build_spec_content "\$\{build_spec\}"/g) ?? [];
  assert.equal(buildSpecContentGuards.length, 2, "candidate-create와 release mode는 같은 build spec content gate를 사용해야 한다");
  assert.ok(
    mode.indexOf('assert_release_build_spec_content "${build_spec}"') < yml.indexOf("Data Pack Release / Validate candidate home object storage env"),
    "candidate-create build spec content gate는 홈 저장소 credential 검증 전에 있어야 한다",
  );
  assert.ok(
    yml.indexOf("Data Pack Release / Open home object storage relay") < yml.indexOf("Data Pack Release / Validate candidate home object storage env"),
    "candidate-create 홈 저장소 env 검증은 릴레이 뒤에 있어야 한다",
  );
  assert.match(mode, /candidate-create forbids release and execution inputs/);
  assert.match(mode, /release_request_id="\$\{RELEASE_REQUEST_ID_INPUT:-\}"/);
  assert.match(mode, /mode\}" == "exploratory" && -z "\$\{release_request_id\}"/);
  assert.doesNotMatch(mode, /candidate-create.*release-candidate|release-candidate.*candidate-create/);

  const dotenv = step("Data Pack Release / Restore GitHub Actions dotenv secret");
  assert.match(dotenv, /mode != 'release-candidate' && steps\.release-mode\.outputs\.mode != 'candidate-create'/);
  const freshness = step("Data Pack Release / Validate source snapshot freshness");
  assert.match(freshness, /mode == 'release-candidate'/);
  assert.doesNotMatch(freshness, /candidate-create/);
  const signing = step("Data Pack Release / Restore candidate signing credentials");
  assert.match(signing, /mode == 'release-candidate'/);
  assert.doesNotMatch(signing, /candidate-create/);
  const fixture = step("Data Pack Release / Prepare release fixture");
  assert.match(fixture, /release-candidate" \|\| "\$\{EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "candidate-create"/);
  assert.doesNotMatch(fixture.match(/candidate-create[\s\S]*?(?:elif|else)/)?.[0] ?? "", /import-official-sources|apply-admin-review-overrides/);
  const build = step("Data Pack Release / Build data packs");
  assert.match(build, /\^\(release-candidate\|candidate-create\|production-publish\)\$/);
  assert.match(build, /--build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}"/);
  assert.doesNotMatch(build.match(/candidate-create[\s\S]*?(?:else|fi)/)?.[0] ?? "", /--fixture "\$\{EASYSUBWAY_DATAPACK_BUILD_FIXTURE\}"/);
  for (const name of [
    "Data Pack Release / Validate generated data packs",
    "Data Pack Release / Verify uploaded pack checksums before manifest publish",
    "Data Pack Release / Stage manifest",
  ]) {
    const validation = step(name);
    assert.match(validation, /release-candidate" \|\| "\$\{EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "candidate-create/);
    assert.match(validation, /--require-production/);
  }
  assert.match(step("Data Pack Release / Validate generated data packs"), /manifest channel must match targetChannel/);
  const coverage = step("Data Pack Release / Write coverage gap evidence");
  assert.match(coverage, /\^\(release-candidate\|candidate-create\|production-publish\)\$/);
  assert.match(coverage, /--manifest "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.json"/);
  assert.match(coverage, /--provenance "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.provenance\.json"/);
  assert.match(coverage, /--release-scope "\$\{EASYSUBWAY_DATAPACK_SCOPE_POLICY\}"/);
  for (const name of [
    "Data Pack Release / Validate remote object storage publish env",
    "Data Pack Release / Write release evidence bundle",
    "Data Pack Release / Validate release evidence bundle",
    "Data Pack Release / Create manifest-last publish preflight plan",
    "Data Pack Release / Validate object storage publish executor dry run",
    "Data Pack Release / Download current production manifest for change detection",
    "Data Pack Release / Decide conditional publish",
  ]) assert.match(step(name), /mode != 'candidate-create'/, `${name}는 candidate-create에서 실행되면 안 됨`);
  const webhook = yml.slice(yml.indexOf("  notify-slack-datapack-result:"));
  assert.match(webhook, /if: \$\{\{ always\(\) && needs\.data-pack-release\.result != 'skipped' && github\.event\.inputs\.mode != 'candidate-create' && github\.event\.inputs\.mode != 'map-catalog-publish' \}\}/);
  assert.match(webhook, /SLACK_RELEASE_WEBHOOK_URL: \$\{\{ secrets\.SLACK_RELEASE_WEBHOOK_URL \}\}/);
});

function assertRouteCoveragePair(source) {
  assert.match(source, /--require-production/);
  assert.match(source, /--server-route-coverage-evidence "\$\{EASYSUBWAY_DATAPACK_ROUTE_COVERAGE_AUTHORITY\}"/);
  assert.match(source, /--server-route-coverage-provenance "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/current\.provenance\.json"/);
}

test("route-final candidate는 authority·strict validation·signed route stage를 candidate 경계에서 순서대로 결속한다", () => {
  const step = (name) => yml.indexOf(`- name: ${name}`);
  const prepare = yml.slice(step("Data Pack Release / Prepare release fixture"), step("Data Pack Release / Audit route map coordinate coverage"));
  assert.match(prepare, /EASYSUBWAY_DATAPACK_ROUTE_COVERAGE_AUTHORITY/);
  assert.match(yml, /EASYSUBWAY_DATAPACK_CANDIDATE_FIXTURE=.*candidate-fixture\.json/);
  assert.match(prepare, /build-current-release-candidate-accessibility-input\.mjs/);
  assert.match(prepare, /--fixture "\$\{build_fixture\}"/);
  assert.match(prepare, /--station-line-output "\$\{EASYSUBWAY_DATAPACK_STATION_LINE_INPUT\}"/);
  assert.match(prepare, /--route-edge-output "\$\{EASYSUBWAY_DATAPACK_ROUTE_EDGE_INPUT\}"/);
  assert.doesNotMatch(prepare, /--station-line-input|--route-edge-input/);
  assert.match(prepare, /--fixture-output "\$\{EASYSUBWAY_DATAPACK_CANDIDATE_FIXTURE\}"/);
  assert.match(prepare, /--authority-output "\$\{EASYSUBWAY_DATAPACK_ROUTE_COVERAGE_AUTHORITY\}"/);
  assert.match(prepare, /build_fixture="\$\{EASYSUBWAY_DATAPACK_CANDIDATE_FIXTURE\}"/);
  assert.doesNotMatch(prepare.match(/release-candidate[\s\S]*?(?:elif|else)/)?.[0] ?? "", /import-official-sources|apply-admin-review-overrides/);
  const build = yml.slice(step("Data Pack Release / Build data packs"), step("Data Pack Release / Validate source inventory"));
  assert.match(build, /--build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}"/);
  assert.match(build, /--candidate-fixture-override "\$\{EASYSUBWAY_DATAPACK_CANDIDATE_FIXTURE\}"/);
  assert.match(build, /--server-route-coverage-authority "\$\{EASYSUBWAY_DATAPACK_ROUTE_COVERAGE_AUTHORITY\}"/);
  assert.match(build, /--current-capital-station-line-input "\$\{EASYSUBWAY_DATAPACK_STATION_LINE_INPUT\}"/);
  assert.match(build, /--current-capital-route-edge-input "\$\{EASYSUBWAY_DATAPACK_ROUTE_EDGE_INPUT\}"/);
  assert.doesNotMatch(prepare, /writeFile|cp .*candidate-build-spec|EASYSUBWAY_DATAPACK_EPHEMERAL_BUILD_SPEC/);
  const validate = yml.slice(step("Data Pack Release / Validate generated data packs"), step("Data Pack Release / Validate accessibility source coverage"));
  assertRouteCoveragePair(validate);
  const stager = step("Data Pack Release / Stage current server route bundle candidate");
  const metadata = step("Data Pack Release / Build candidate promotion metadata");
  assert.ok(stager > step("Data Pack Release / Validate generated data packs") && stager < metadata);
  const stagerText = yml.slice(stager, step("Data Pack Release / Validate accessibility source coverage"));
  assert.match(stagerText, /mode == 'release-candidate'/);
  assert.doesNotMatch(stagerText, /candidate-create/);
  assert.match(stagerText, /stage-current-server-route-bundle-candidate\.mjs/);
  assert.match(stagerText, /--station-line-input "\$\{EASYSUBWAY_DATAPACK_STATION_LINE_INPUT\}"/);
  assert.match(stagerText, /--route-edge-input "\$\{EASYSUBWAY_DATAPACK_ROUTE_EDGE_INPUT\}"/);
  assert.match(stagerText, /--output "\$\{EASYSUBWAY_DATAPACK_STAGE\}"/);
  assert.match(stagerText, /--candidate-preparation tools\/datapack\/release\/nationwide-candidate-preparation\.json/);
  assert.doesNotMatch(stagerText, /--output "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/server-route-bundle"/);
  assert.ok(stager < step("Data Pack Release / Publish OCI candidate descriptor"));
  const evidenceBundle = yml.slice(step("Data Pack Release / Write release evidence bundle"), step("Data Pack Release / Validate release evidence bundle"));
  assert.match(evidenceBundle, /node tools\/ci\/datapack-release-steps\.mjs write-release-evidence-bundle/);
  assert.match(stepsSource, /candidateServerRouteEvidence/);
  assert.match(stepsSource, /releaseMode,/);
  assert.match(stepsSource, /server-route-bundle-evidence\/route-accessibility-eligibility\.json/);
  assert.match(stepsSource, /server-route-bundle-evidence\/server-route-bundle-final\.json/);
  const evidenceValidation = yml.slice(step("Data Pack Release / Validate release evidence bundle"), step("Data Pack Release / Build candidate promotion metadata"));
  assert.match(evidenceValidation, /--candidate-server-route-root "\$\{EASYSUBWAY_DATAPACK_STAGE\}"/);
  const metadataText = yml.slice(metadata, step("Data Pack Release / Upload candidate promotion artifact"));
  assert.match(metadataText, /--candidate-server-route-only/);
  assert.match(metadataText, /--candidate-artifact-inventory "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/data-artifact-inventory\.json"/);
  assert.match(metadataText, /--candidate-component-manifest "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/data-component-manifest\.json"/);
  const checksums = yml.slice(step("Data Pack Release / Verify uploaded pack checksums before manifest publish"), step("Data Pack Release / Stage manifest"));
  assertRouteCoveragePair(checksums);
  const stagedManifest = yml.slice(step("Data Pack Release / Stage manifest"), step("Data Pack Release / Write route graph topology evidence"));
  assertRouteCoveragePair(stagedManifest);
  const publish = yml.slice(step("Data Pack Release / Publish staged data packs to object storage"), step("Data Pack Release / Prepare no-change release identity"));
  assert.match(publish, /--candidate-server-route-root "\$\{EASYSUBWAY_DATAPACK_STAGE\}"/);
  assert.match(publish, /--server-route-coverage-evidence "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/server-route-coverage-authority\.json"/);
  assert.match(publish, /--server-route-coverage-provenance "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/current\.provenance\.json"/);
  assert.match(publish, /--max-public-catalog-user-version 19/);
  const remote = yml.slice(step("Data Pack Release / Validate published remote artifact"), step("Data Pack Release / Upload remote validation artifact"));
  assert.match(remote, /--server-route-coverage-evidence "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/server-route-coverage-authority\.json"/);
  assert.match(remote, /--server-route-coverage-provenance "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/current\.provenance\.json"/);
  assert.match(prepare, /elif \[\[ "\$\{EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "release-candidate" \|\| "\$\{EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "candidate-create" \]\]; then/);
});

test("고정된 hub 계약은 mode 해석 뒤 pointer가 아닌 release에서만 stage한다", () => {
  // trigger 범위만 검사한다. jobs의 정상적인 정책 입력까지 포함하지 않는다.
  const push = yml.match(/^  push:\n(?:[ \t]*\n| {4}[^\n]*\n)*/m)?.[0];
  assert.ok(push, "push trigger 블록을 찾지 못함");
  assert.match(push, /paths:[\s\S]*contracts\.lock\.json/);
  assert.match(push, /paths:[\s\S]*"!tools\/datapack\/sources\/\*\*"/);
  assert.match(push, /paths:[\s\S]*"!tools\/datapack\/release\/\*\*"/);
  assert.match(push, /paths:[\s\S]*"!tools\/datapack\/reports\/\*\*"/);
  assert.doesNotMatch(push, /paths:[\s\S]*release\/product-gates/);
  assert.match(yml, /^permissions: \{\}$/mu);
  assert.match(yml, /data-pack-release:\n    name: Data Pack Release\n    if: [^\n]+\n    runs-on: ubuntu-latest\n    timeout-minutes: 90\n/u);
  const stage = yml.match(/- name: Data Pack Release \/ Stage product contracts[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(stage, "product contract stage 스텝을 찾지 못함");
  assert.match(stage, /if:\s*\$\{\{ steps\.release-mode\.outputs\.is-pointer-only != 'true' \}\}/);
  assert.match(stage, /node tools\/datapack\/stage-contracts\.mjs/);
  assert.ok(
    yml.indexOf("Data Pack Release / Stage product contracts")
      > yml.indexOf("Data Pack Release / Validate release mode inputs"),
    "contract stage는 pointer-only 여부가 확정된 뒤여야 한다",
  );
});

// 외부 yaml 의존성 없이(리포는 node 내장 --test만 사용) workflow_dispatch 입력 이름을
// 들여쓰기로 추출한다: "    inputs:" 다음, 4칸 이하 들여쓰기로 블록이 끝나기 전까지의 6칸 키.
function workflowDispatchInputNames(source) {
  const lines = source.split("\n");
  const start = lines.findIndex((l) => /^ {4}inputs:\s*$/.test(l));
  assert.notEqual(start, -1, "workflow_dispatch.inputs 블록을 찾지 못함");
  const names = [];
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() === "") continue;
    if (/^ {0,4}\S/.test(l)) break; // 들여쓰기 4칸 이하 = inputs 블록 종료
    const m = l.match(/^ {6}(\w+):/); // 6칸 들여쓰기 = 입력 이름
    if (m) names.push(m[1]);
  }
  return names;
}

test("workflow_dispatch 입력은 mode·targetChannel·modeArgs 3개로 통합돼 한도(10) 이하다", () => {
  const names = workflowDispatchInputNames(yml);
  assert.ok(names.length <= 10, `입력 ${names.length}개 — 한도 초과`);
  assert.deepEqual([...names].sort(), ["mode", "modeArgs", "targetChannel"]);
  // modeArgs는 required이고 description에 복붙용 예시(buildSpecPath 포함)를 담는다.
  assert.match(yml, /modeArgs:[\s\S]*?required:\s*true/);
  assert.match(yml, /modeArgs:[\s\S]*?buildSpecPath/);
});

test("map-catalog production publication은 current main·검증된 server-route descriptor만으로 홈서버 MinIO에 단발 게시한다", () => {
  const jobStart = yml.indexOf("  map-catalog-publication:");
  assert.notEqual(jobStart, -1, "map-catalog publication 전용 job을 찾지 못함");
  const jobEnd = yml.indexOf("\n  notify-slack-datapack-result:", jobStart);
  const job = yml.slice(jobStart, jobEnd === -1 ? undefined : jobEnd);
  const step = (name) => {
    const start = job.indexOf(`- name: ${name}`);
    assert.notEqual(start, -1, `${name} 스텝을 찾지 못함`);
    const next = job.indexOf("\n      - name:", start + 1);
    return { start, text: job.slice(start, next === -1 ? undefined : next) };
  };
  const mapCatalogStepsSource = stepsSource.slice(
    stepsSource.indexOf("export async function validateMapCatalogInputs"),
  );

  assert.match(yml, /options: \[exploratory, candidate-create, release-candidate, production-publish, rollback, rollout-update, map-catalog-publish\]/);
  assert.match(yml, /data-pack-release:[\s\S]*?if: \$\{\{ github\.event\.inputs\.mode != 'map-catalog-publish' && \(github\.event_name != 'schedule' \|\| vars\.MONOREPO_SCHEDULED_AUTOMATION_ENABLED == 'true'\) \}\}/);
  const releaseIf = /data-pack-release:\n    name: Data Pack Release\n    if: (\$\{\{[^\n]+\}\})/.exec(yml)?.[1];
  assert.ok(releaseIf, "data-pack-release job if를 찾지 못함");
  assert.equal(evaluateGithubExpression(releaseIf, { github: { event_name: "schedule", event: { inputs: {} } }, vars: {} }), false);
  assert.equal(evaluateGithubExpression(releaseIf, { github: { event_name: "schedule", event: { inputs: {} } }, vars: { MONOREPO_SCHEDULED_AUTOMATION_ENABLED: "true" } }), true);
  assert.equal(evaluateGithubExpression(releaseIf, { github: { event_name: "push", event: { inputs: {} } }, vars: {} }), true);
  assert.equal(evaluateGithubExpression(releaseIf, { github: { event_name: "workflow_dispatch", event: { inputs: { mode: "exploratory" } } }, vars: {} }), true);
  assert.equal(evaluateGithubExpression(releaseIf, { github: { event_name: "workflow_dispatch", event: { inputs: { mode: "map-catalog-publish" } } }, vars: {} }), false);
  assert.match(job, /if: \$\{\{ github\.event_name == 'workflow_dispatch' && github\.event\.inputs\.mode == 'map-catalog-publish' \}\}/);
  assert.match(job, /environment:\s*\n\s+name: production-deploy/);
  assert.match(job, /contents: read/);
  assert.match(job, /TARGET_CHANNEL_INPUT.*github\.event\.inputs\.targetChannel/);
  assert.match(job, /GITHUB_RUN_ATTEMPT.*== "1"/);
  assert.match(job, /AquilaXk\/easysubway/);
  assert.doesNotMatch(job, /AquilaXk\/easysubway-data/);
  assert.match(job, /refs\/heads\/main/);
  assert.match(job, /fetch-depth: 0/);
  assert.match(mapCatalogStepsSource, /allowGaps/);
  assert.match(mapCatalogStepsSource, /buildSpecPath/);
  assert.match(mapCatalogStepsSource, /serverRouteDescriptorSha256/);
  assert.match(mapCatalogStepsSource, /tracked non-symlink regular file/);
  assert.match(mapCatalogStepsSource, /execFileSync\(GIT_EXECUTABLE, \["ls-files", "--error-unmatch", "--", value\]/);
  assert.match(mapCatalogStepsSource, /execFileSync\(GIT_EXECUTABLE, \["show", `\$\{process\.env\.GITHUB_SHA\}:\$\{value\}`\]\)/);
  assert.match(mapCatalogStepsSource, /bytes must equal GITHUB_SHA:path/);
  assert.match(job, /OCI_SERVER_ROUTE_PUBLIC_BASE_URL.*vars\.OCI_SERVER_ROUTE_PUBLIC_BASE_URL/);
  assert.match(mapCatalogStepsSource, /objectstorage\\\.\[a-z0-9\]/);
  assert.match(mapCatalogStepsSource, /datapack\\\.aquilaxk\\\.site/);
  assert.match(mapCatalogStepsSource, /server-route-bundle-publication-descriptors\/v2\/\$\{args\.serverRouteDescriptorSha256\}\.json/);
  assert.match(stepsSource, /readCredentialFreeObject/);
  assert.match(mapCatalogStepsSource, /await readCredentialFreeObject\(serverRouteDescriptorUrl, 1_048_576\)/);
  assert.match(mapCatalogStepsSource, /statusCode !== 200/);
  assert.match(mapCatalogStepsSource, /server route descriptor SHA mismatch/);
  assert.match(mapCatalogStepsSource, /unsafe for GITHUB_ENV/);
  assert.doesNotMatch(job, /for path in "\$\{MAP_CATALOG_BUILD_SPEC_PATH\}"/);
  assert.doesNotMatch(mapCatalogStepsSource, /for path in "\$\{MAP_CATALOG_BUILD_SPEC_PATH\}"/);
  assert.doesNotMatch(job, /serverRouteDescriptorPath/);
  assert.doesNotMatch(mapCatalogStepsSource, /serverRouteDescriptorPath/);
  assert.doesNotMatch(job, /AWS_|_READER|PAR_|dotenv|upload-artifact|download-artifact|retry|fallback/i);
  assert.doesNotMatch(mapCatalogStepsSource, /AWS_|_READER|PAR_|dotenv|upload-artifact|download-artifact|retry|fallback/i);
  assert.match(stepsSource, /validateServerRouteBundlePublicationDescriptor/);
  assert.match(mapCatalogStepsSource, /descriptor\.release\.result !== "GO"/);
  assert.match(mapCatalogStepsSource, /descriptor\.producer\.repository !== process\.env\.GITHUB_REPOSITORY/);
  assert.doesNotMatch(mapCatalogStepsSource, /descriptor\.producer\.gitSha !== process\.env\.GITHUB_SHA/);
  assert.match(mapCatalogStepsSource, /descriptor\.producer\.gitSha === process\.env\.GITHUB_SHA/);
  assert.match(mapCatalogStepsSource, /execFileSync\(\s*GIT_EXECUTABLE,\s*\["merge-base", "--is-ancestor", descriptor\.producer\.gitSha, process\.env\.GITHUB_SHA\]/);
  assert.match(mapCatalogStepsSource, /buildSpec\.releaseSequence !== descriptor\.manifest\.releaseSequence/);
  assert.match(mapCatalogStepsSource, /buildSpec\.sourceSnapshotSetHash !== descriptor\.sourceSnapshotSetHash/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.stationSetSha256/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.releaseSequence/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.activeFrom/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.freshUntil/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.bundleId/);
  assert.match(mapCatalogStepsSource, /descriptor\.manifest\.keyId/);
  // #866 PR-B(D3): map-catalog도 전국 후보 입력·nationwide@1·RC stage와 같은 식별자를 쓴다.
  assert.match(mapCatalogStepsSource, /active\?\.id !== "nationwide" \|\| active\.version !== "1"\) throw new Error\("current build must select nationwide@1"\)/);
  assert.match(job, /--map-pack-id "nationwide-map-1"/);
  assert.match(job, /--catalog-pack-id "nationwide-catalog-1"/);
  assert.doesNotMatch(job, /capital@1|capital-map-1|capital-catalog-1/);
  assert.doesNotMatch(mapCatalogStepsSource, /capital@1|capital-map-1|capital-catalog-1/);
  assert.match(job, /build-datapack\.mjs/);
  assert.match(stepsSource, /gunzipSync/);
  assert.match(job, /emit-artifact-components\.mjs/);
  assert.match(stepsSource, /buildMapCatalogSignedCurrentPublication/);
  assert.match(mapCatalogStepsSource, /mapCatalog\.stationSetSha256 !== serverRoute\.stationSetSha256/);

  const buildText = step("Map catalog publication / Build signed current publication").text;
  const binding = buildText.indexOf("node tools/datapack/nationwide-candidate-input-binding.mjs");
  const emit = buildText.indexOf("node tools/datapack/emit-artifact-components.mjs");
  assert.ok(binding !== -1 && binding < emit, "map-catalog은 emit 전에 preparation sha 결속을 확인한다");
  assert.match(buildText, /nationwide-candidate-input-binding\.mjs \\\n\s+--build-spec "\$\{MAP_CATALOG_BUILD_SPEC_PATH\}" \\\n\s+--candidate-preparation tools\/datapack\/release\/nationwide-candidate-preparation\.json \\\n\s+--station-line-input tools\/datapack\/release\/nationwide-station-line-input\.json \\\n\s+--route-edge-input tools\/datapack\/release\/nationwide-route-edge-input\.json/);
  assert.match(buildText, /--station-line-input tools\/datapack\/release\/nationwide-station-line-input\.json \\\n\s+--route-edge-input tools\/datapack\/release\/nationwide-route-edge-input\.json\n/);
  assert.match(buildText, /node tools\/ci\/datapack-release-steps\.mjs extract-map-catalog-source-sqlite "\$\{datapack_root\}" "\$\{source_sqlite\}"/);
  assert.match(buildText, /node tools\/ci\/datapack-release-steps\.mjs build-map-catalog-signed-publication "\$\{artifact_root\}" "\$\{RUNNER_TEMP\}\/map-catalog-signed-current-publication\.json"/);

  const preflight = step("Map catalog publication / Validate immutable inputs");
  const build = step("Map catalog publication / Build signed current publication");
  const currentMain = step("Map catalog publication / Recheck current main");
  const connect = step("Map catalog publication / Connect to Tailscale");
  const ssh = step("Map catalog publication / Configure SSH credentials");
  const publish = step("Map catalog publication / Publish immutable home server objects");
  const handoff = step("Map catalog publication / Write safe handoff");
  assert.ok(preflight.start < build.start && build.start < currentMain.start && currentMain.start < connect.start && connect.start < ssh.start && ssh.start < publish.start && publish.start < handoff.start);
  assert.match(preflight.text, /for var_name in HOME_TAILSCALE_HOST TS_OAUTH_CLIENT_ID TS_OAUTH_SECRET HOME_SSH_USER HOME_SSH_KEY HOME_KNOWN_HOSTS HOME_SERVER_ENV; do/);
  assert.match(preflight.text, /missing required home server publication input/);
  assert.match(preflight.text, /HOME_TAILSCALE_HOST must be a full MagicDNS FQDN ending in \.ts\.net/);
  assert.doesNotMatch(job, /OCI_MAP_CATALOG/);
  assert.match(preflight.text, /node tools\/ci\/datapack-release-steps\.mjs validate-map-catalog-inputs/);
  assert.ok(mapCatalogStepsSource.includes("const serverRoutePublicBasePattern = /^https:\\/\\/(?:objectstorage\\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.oraclecloud\\.com\\/n\\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\\/b\\/[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?\\/o|datapack\\.aquilaxk\\.site)$/;"));
  assert.match(mapCatalogStepsSource, /!serverRoutePublicBasePattern\.test\(serverRoutePublicBaseUrl\) \|\| new URL\(serverRoutePublicBaseUrl\)\.toString\(\) !== serverRoutePublicBaseUrl/);
  assert.match(mapCatalogStepsSource, /descriptor\.descriptorSha256 !== args\.serverRouteDescriptorSha256/);
  assert.match(currentMain.text, /gh api repos\/AquilaXk\/easysubway\/git\/ref\/heads\/main/);
  assert.match(currentMain.text, /GITHUB_SHA/);
  assert.match(connect.text, /uses: tailscale\/github-action@[0-9a-f]{40}/u);
  assert.match(connect.text, /secrets\.TS_OAUTH_CLIENT_ID/);
  assert.match(connect.text, /secrets\.TS_OAUTH_SECRET/);
  assert.match(ssh.text, /SSH_DIR="\$\{RUNNER_TEMP\}\/ssh"/);
  assert.match(publish.text, /HOME_SERVER_ENV/);
  assert.match(publish.text, /EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: http:\/\/127\.0\.0\.1:19000/);
  assert.match(publish.text, /EASYSUBWAY_MAP_CATALOG_BUCKET: easysubway-map-catalog/);
  assert.match(publish.text, /EASYSUBWAY_MAP_CATALOG_OBJECT_PREFIX: map-catalog/);
  assert.match(publish.text, /kubectl -n easysubway port-forward --address 127\.0\.0\.1 svc\/object-storage 19000:9000/);
  assert.match(publish.text, /node --env-file="\$\{env_file\}" tools\/datapack\/publish-map-catalog-signed-current-publication\.mjs/);
  assert.match(publish.text, /node tools\/ci\/datapack-release-steps\.mjs verify-map-catalog-handoff "\$\{handoff\}"/);
  assert.doesNotMatch(publish.text, /AWS_|READER|CANDIDATE|PAR|dotenv|upload-artifact|download-artifact|retry|fallback/i);
  assert.match(handoff.text, /DESCRIPTOR_SHA/);
  assert.match(handoff.text, /DESCRIPTOR_LOCATOR/);
  assert.match(handoff.text, /RECEIPT_SHA/);
  assert.match(handoff.text, /RECEIPT_LOCATOR/);
  assert.doesNotMatch(handoff.text, /upload-artifact|receipt\.json|descriptor\.json/i);
  const slack = yml.slice(yml.indexOf("  notify-slack-datapack-result:"));
  assert.match(slack, /mode != 'candidate-create' && github\.event\.inputs\.mode != 'map-catalog-publish'/);
});

test("퇴역한 OCI map-catalog 저장소 변수는 어떤 workflow에서도 참조하지 않는다", () => {
  for (const [file, text] of Object.entries(repositoryWorkflows())) {
    assert.doesNotMatch(text, /OCI_MAP_CATALOG_/, `${file} must not reference retired OCI_MAP_CATALOG_* variables`);
  }
});

test("modeArgs 파싱 스텝이 개별 인자를 output으로 펼친다", () => {
  const parseStep = yml.match(/- name: Data Pack Release \/ Parse modeArgs[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(parseStep, "Parse modeArgs 스텝을 찾지 못함");
  assert.match(parseStep, /id:\s*args/);
  assert.match(parseStep, /modeArgs/);
  assert.match(parseStep, /node tools\/ci\/datapack-release-steps\.mjs parse-mode-args/);
  assert.match(stepsSource, /buildSpecPath/);
  assert.match(stepsSource, /releaseRequestId/);
  assert.match(stepsSource, /sourceGovernanceEvaluationAt/);
});

test("modeArgs 파싱 스텝은 비-JSON·개행 주입을 방어한다", () => {
  // JSON.parse 실패·비객체 입력 → 명확한 실패(try/catch + object 검증)
  assert.match(stepsSource, /modeArgs must be a JSON object/);
  // GITHUB_OUTPUT 개행 주입 차단 — 값에 개행이 있으면 거부
  assert.match(stepsSource, /must not contain newlines/);
});

test("production-publish는 파일 전용 release request 입력과 !cancelled() 콜백 스텝을 가진다", () => {
  // release request의 단일 원본은 리포 파일이다(오너 결정 2026-07-26, #2565) — backend 조회 GET은 없어야 한다.
  assert.doesNotMatch(yml, /release-requests\/\$\{?\{?.*releaseRequestId/);
  assert.match(yml, /release-callbacks/); // 콜백 POST
  assert.match(yml, /build-release-callback\.mjs/);
  assert.match(yml, /!cancelled\(\)\s*&&/); // 콜백 조건에 !cancelled()
  assert.match(yml, /manifestSha256/);
  // 콜백 조건은 production-publish 스텝 출력 기준이어야 한다 — 비-production 모드에선 빈값
  assert.match(yml, /steps\.production-publish\.outputs\.manifestSha256/);
  // evidence-bundle 출력을 콜백 게이트로 사용하면 release-candidate에서도 발사 → 금지
  assert.doesNotMatch(yml, /steps\.evidence-bundle\.outputs\.manifestSha256/);
});

test("production-publish injects dedicated callback secrets into the temporary dotenv before OCI publication", () => {
  const step = yml.match(
    /- name: Data Pack Release \/ Inject production callback secrets[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(step, "production callback secret injection step was not found");
  assert.match(
    step,
    /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'production-publish' && github\.ref == 'refs\/heads\/main' \}\}/,
  );
  for (const key of ["EASYSUBWAY_DATAPACK_WORKFLOW_TOKEN", "EASYSUBWAY_DATAPACK_CALLBACK_HMAC_KEY"]) {
    assert.match(step, new RegExp(`${key}:\\s*\\$\\{\\{ secrets\\.${key} \\}\\}`));
  }
  assert.match(step, /node tools\/datapack\/inject-production-callback-secrets\.mjs/);
  assert.doesNotMatch(step, /EASYSUBWAY_ENV_SECRET|EASYSUBWAY_ENV_FILE|--env-file/);
  assert.ok(
    yml.indexOf("Data Pack Release / Restore GitHub Actions dotenv secret")
      < yml.indexOf("Data Pack Release / Inject production callback secrets"),
    "callback secrets must follow dotenv restoration",
  );
  assert.ok(
    yml.indexOf("Data Pack Release / Inject production callback secrets")
      < yml.indexOf("Data Pack Release / Publish staged data packs to object storage"),
    "callback secrets must be injected before OCI publication",
  );
  const tokenUses = yml.match(/EASYSUBWAY_DATAPACK_WORKFLOW_TOKEN/g) ?? [];
  assert.equal(tokenUses.length, 3, "token must be injected exactly once and remain available to rollback approval only");
});

test("production-publish는 current-head server route OCI·GO FINAL·v2 descriptor를 generic publish 전에 닫는다", () => {
  const step = (name) => {
    const value = yml.match(new RegExp(`- name: ${name}[\\s\\S]*?\\n\\s+- name:`))?.[0];
    assert.ok(value, `${name} 스텝을 찾지 못함`);
    return value;
  };
  const candidate = step("Data Pack Release / Validate production candidate and promotion runs");
  const verifyManifest = step("Data Pack Release / Verify candidate artifact digest manifest");
  const checkoutCandidate = step("Data Pack Release / Checkout verified candidate commit");
  const publish = step("Data Pack Release / Publish current server route bundle and descriptor");
  const production = step("Data Pack Release / Publish staged data packs to object storage");
  const standaloneValidation = step("Data Pack Release / Validate release evidence bundle");
  assert.ok(yml.indexOf("Data Pack Release / Validate production candidate and promotion runs") < yml.indexOf("Data Pack Release / Verify candidate artifact digest manifest"));
  assert.ok(yml.indexOf("Data Pack Release / Verify candidate artifact digest manifest") < yml.indexOf("Data Pack Release / Checkout verified candidate commit"));
  assert.ok(yml.indexOf("Data Pack Release / Checkout verified candidate commit") < yml.indexOf("Data Pack Release / Publish current server route bundle and descriptor"));
  assert.match(candidate, /echo "CANDIDATE_HEAD_SHA=\$\{candidate_head_sha\}" >> "\$\{GITHUB_ENV\}"/);
  assert.doesNotMatch(candidate, /\[\[ "\$\{candidate_head_sha\}" == "\$\{GITHUB_SHA\}" \]\]/);
  assert.match(verifyManifest, /tools\/datapack\/candidate-artifact-manifest\.mjs verify/);
  assert.match(verifyManifest, /--root "\$\{RUNNER_TEMP\}\/downloaded-candidate"/);
  assert.match(verifyManifest, /--build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}"/);
  assert.match(verifyManifest, /--candidate-commit-sha "\$\{CANDIDATE_HEAD_SHA\}"/);
  assert.match(verifyManifest, /--github-env "\$\{GITHUB_ENV\}"/);
  // GITHUB_ENV는 step 종료 후 적용되므로 verify CLI와 checkout은 별도 step이어야 한다.
  assert.doesNotMatch(verifyManifest, /git (?:checkout|fetch|cat-file)/u);
  assert.match(checkoutCandidate, /candidate_commit_sha="\$\{EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA:-\}"/u);
  assert.match(checkoutCandidate, /\[\[ "\$\{candidate_commit_sha\}" =~ \^\[a-f0-9\]\{40\}\$ \]\]/u);
  assert.match(checkoutCandidate, /\[\[ "\$\{candidate_commit_sha\}" == "\$\{CANDIDATE_HEAD_SHA\}" \]\]/u);
  assert.match(checkoutCandidate, /git checkout --detach "\$\{candidate_commit_sha\}"/u);
  // 후보 커밋은 RC run head(GITHUB_SHA)로 고정하고 last-touch git log 추정을 쓰지 않는다.
  const resolveCandidate = step("Data Pack Release / Resolve candidate commit");
  assert.match(resolveCandidate, /head_sha="\$\(git rev-parse HEAD\)"/u);
  assert.match(resolveCandidate, /\[\[ "\$\{head_sha\}" == "\$\{GITHUB_SHA\}" \]\]/u);
  assert.match(resolveCandidate, /EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA=\$\{GITHUB_SHA\}/u);
  assert.doesNotMatch(resolveCandidate, /git log -1|git checkout --detach/u);
  assert.match(yml, /--candidate-commit-sha "\$\{CANDIDATE_HEAD_SHA\}"/u);
  assert.ok(yml.indexOf("Data Pack Release / Verify candidate artifact digest manifest") < yml.indexOf("Data Pack Release / Verify attested promotion and candidate bytes"));
  assert.ok(yml.indexOf("Data Pack Release / Publish current server route bundle and descriptor") < yml.indexOf("Data Pack Release / Publish staged data packs to object storage"));
  assert.ok(yml.indexOf("Data Pack Release / Publish current server route bundle and descriptor") < yml.indexOf("Data Pack Release / Finalize production decision"));
  assert.match(publish, /steps\.release-mode\.outputs\.mode == 'production-publish'/);
  assert.match(publish, /steps\.remote-publish-env\.outputs\.enabled == 'true'/);
  assert.match(publish, /steps\.release-decision\.outputs\.outcome == 'PUBLISH_REQUIRED'/);
  assert.match(publish, /steps\.release-decision\.outputs\.productionWriteAllowed == 'true'/);
  assert.match(publish, /github\.ref == 'refs\/heads\/main'/);
  assert.doesNotMatch(publish, /steps\.final-release-decision\.outputs/);
  assert.match(standaloneValidation, /steps\.release-mode\.outputs\.mode != 'production-publish'/);
  assert.match(production, /validate-release-evidence-bundle\.mjs/);
  assert.match(production, /--require-pass/);
  assert.doesNotMatch(publish, /CANDIDATE_HEAD_SHA.*GITHUB_SHA/);
  assert.match(publish, /git checkout --detach "\$\{EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA\}"/);
  assert.ok(publish.indexOf('git checkout --detach "${EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA}"') < publish.indexOf("publish-server-route-bundle.mjs"));
  for (const name of ["EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM", "EASYSUBWAY_DATAPACK_SIGNING_KEY_ID"]) assert.match(publish, new RegExp(name));
  for (const name of ["OCI_SERVER_ROUTE_NAMESPACE", "OCI_SERVER_ROUTE_BUCKET", "OCI_SERVER_ROUTE_REGION", "OCI_SERVER_ROUTE_COMPAT_ENDPOINT", "OCI_SERVER_ROUTE_PUBLIC_BASE_URL", "OCI_SERVER_ROUTE_PUBLISHER_ACCESS_KEY", "OCI_SERVER_ROUTE_PUBLISHER_SECRET_KEY"]) assert.match(publish, new RegExp(name));
  assert.match(publish, /publish-server-route-bundle\.mjs/);
  assert.match(publish, /deriveCurrentReleaseCandidateObservedAt/);
  assert.match(publish, /build-server-route-bundle-final\.mjs/);
  assert.match(publish, /--eligibility-report "\$\{route_evidence\}\/route-accessibility-eligibility\.json"/);
  assert.match(publish, /--candidate-execution-evidence-root "\$\{execution_root\}"/);
  assert.doesNotMatch(publish, /--rebuild-parity-evidence/);
  assert.doesNotMatch(publish, /--route-accessibility-eligibility/);
  assert.match(publish, /build-server-route-bundle-publication-descriptor\.mjs/);
  assert.match(publish, /publish-server-route-bundle-publication-descriptor\.mjs/);
  assert.ok(publish.indexOf("publish-server-route-bundle.mjs") < publish.indexOf("build-server-route-bundle-final.mjs"));
  assert.ok(publish.indexOf("build-server-route-bundle-final.mjs") < publish.indexOf("build-server-route-bundle-publication-descriptor.mjs"));
  assert.ok(publish.indexOf("build-server-route-bundle-publication-descriptor.mjs") < publish.indexOf("publish-server-route-bundle-publication-descriptor.mjs"));
  assert.match(publish, /staged_descriptor="\$\{EASYSUBWAY_DATAPACK_STAGE\}\/server-route-bundle-publication-descriptor\.json"/);
  assert.match(publish, /cp -- "\$\{descriptor\}" "\$\{staged_descriptor\}"/);
  assert.match(publish, /cmp -s -- "\$\{descriptor\}" "\$\{staged_descriptor\}"/);
  assert.match(publish, /mapfile -d '' -t staged_descriptors < <\(find "\$\{EASYSUBWAY_DATAPACK_STAGE\}" -type f -name 'server-route-bundle-publication-descriptor\.json' -print0\)/);
  assert.match(publish, /\[\[ "\$\{#staged_descriptors\[@\]\}" -eq 1 \]\]/);
  assert.match(publish, /\[\[ "\$\{staged_descriptors\[0\]\}" == "\$\{staged_descriptor\}" \]\]/);
  assert.ok(publish.indexOf("publish-server-route-bundle-publication-descriptor.mjs") < publish.indexOf('cp -- "${descriptor}" "${staged_descriptor}"'));
  assert.ok(yml.indexOf('cp -- "${descriptor}" "${staged_descriptor}"') < yml.indexOf("Data Pack Release / Upload staged data packs"));
  assert.doesNotMatch(publish, /AWS_|fallback|retry|upload-artifact|download-artifact/i);
});

test("production-publish NO_CHANGE_VALID validates standalone evidence while PUBLISH_REQUIRED waits for GO FINAL", () => {
  const step = (name) => {
    const value = yml.match(new RegExp(`- name: ${name}[\\s\\S]*?\\n\\s+- name:`))?.[0];
    assert.ok(value, `${name} step was not found`);
    return value;
  };
  const decision = step("Data Pack Release / Decide conditional publish");
  const standaloneValidation = step("Data Pack Release / Validate release evidence bundle");
  const route = step("Data Pack Release / Publish current server route bundle and descriptor");
  const genericPublication = step("Data Pack Release / Publish staged data packs to object storage");
  assert.ok(yml.indexOf("Data Pack Release / Decide conditional publish") < yml.indexOf("Data Pack Release / Validate release evidence bundle"));
  assert.match(decision, /id:\s*release-decision/);
  assert.match(standaloneValidation, /steps\.release-mode\.outputs\.mode != 'production-publish'/);
  assert.match(standaloneValidation, /steps\.release-decision\.outputs\.outcome == 'NO_CHANGE_VALID'/);
  assert.doesNotMatch(standaloneValidation, /PUBLISH_REQUIRED/);
  assert.match(standaloneValidation, /--require-pass/);
  assert.ok(yml.indexOf("Data Pack Release / Publish current server route bundle and descriptor") < yml.indexOf("Data Pack Release / Publish staged data packs to object storage"));
  assert.match(genericPublication, /validate-release-evidence-bundle\.mjs/);
  assert.match(genericPublication, /--require-pass/);
  assert.doesNotMatch(route, /steps\.production-publish\.outputs|steps\.final-release-decision\.outputs/);
});

test("production-publish는 pack 빌드 전에 release request ↔ build spec 결속을 확인한다", () => {
  const verifyStep = yml.match(
    /- name: Data Pack Release \/ Verify release request binding[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(verifyStep, "release request binding 검증 스텝을 찾지 못함");
  // #931 F1: release request를 쓰는 RC도 같은 결속(정기 역할이면 GitHub run 기록 대조)을 거친다.
  assert.match(verifyStep, /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'production-publish' \|\| \(steps\.release-mode\.outputs\.mode == 'release-candidate' && env\.EASYSUBWAY_DATAPACK_RELEASE_REQUEST_PATH != ''\) \}\}/);
  assert.match(verifyStep, /\[\[ "\$\{gate_run_id\}" =~ \^\[1-9\]\[0-9\]\*\$ \]\]/);
  assert.match(verifyStep, /gh api "repos\/\$\{GITHUB_REPOSITORY\}\/actions\/runs\/\$\{gate_run_id\}" > "\$\{RUNNER_TEMP\}\/release-request-gate-run\.json"/);
  assert.match(verifyStep, /gate_run_args=\(--gate-run-record "\$\{RUNNER_TEMP\}\/release-request-gate-run\.json"\)/);
  assert.match(verifyStep, /"\$\{gate_run_args\[@\]\}"/);
  assert.match(verifyStep, /verify-release-request-binding\.mjs/);
  assert.match(verifyStep, /--build-spec "\$\{EASYSUBWAY_DATAPACK_BUILD_SPEC_PATH\}"/);
  assert.match(verifyStep, /--release-request/);
  // release request 경로는 리포 파일 하나로만 해석한다(#2565) — API 조회 경로 fallback은 없어야 한다.
  assert.match(verifyStep, /release_request_path="\$\{EASYSUBWAY_DATAPACK_RELEASE_REQUEST_PATH:-\}"/);
  assert.doesNotMatch(verifyStep, /RELEASE_REQUEST_PATH:-\$\{EASYSUBWAY_DATAPACK_RELEASE_REQUEST_PATH:-\}/);
  // approvalId ↔ 요청 ID 대조는 인라인 검사가 파일 입력 경로에만 걸어 두었던 항목이다.
  assert.match(verifyStep, /--expected-approval-id "\$\{EASYSUBWAY_DATAPACK_RELEASE_REQUEST_ID\}"/);
  // 사전 조건 실패는 exit code만 남기지 말고 원인을 로그에 남겨야 한다.
  assert.match(verifyStep, /production-publish requires a release request file path[^\n]*>&2/);
  assert.match(verifyStep, /release request not found: \$\{release_request_path\}"? >&2/);
  // release request 경로가 확정된 뒤, 그러나 pack을 빌드하고 판정하기 전에 놓여야 앞당긴 fail-closed가 된다.
  const stepAt = (name) => yml.indexOf(`- name: ${name}`);
  const resolveRequest = stepAt("Data Pack Release / Validate release mode inputs");
  const verify = stepAt("Data Pack Release / Verify release request binding");
  const buildPacks = stepAt("Data Pack Release / Build data packs");
  const decide = stepAt("Data Pack Release / Decide conditional publish");
  assert.ok(resolveRequest >= 0, "release mode 해석 스텝을 찾지 못함");
  assert.ok(verify > resolveRequest, "결속 검증은 release request 경로 확정 뒤여야 한다");
  assert.ok(buildPacks > verify, "결속 검증은 pack 빌드 전이어야 한다");
  assert.ok(decide > buildPacks, "판정은 pack 빌드 뒤여야 한다");
  // 삭제된 `Fetch release request`를 앵커로 쓸 수 없게 되면서 위 `verify > resolveRequest`는
  // 느슨해졌다(release-mode는 job 앞쪽 스텝). 인접성 대신 "결속 검증이 release request 경로의
  // 첫 소비자"라는 성질로 원래 계약 강도를 되살린다 — 이게 앞당긴 fail-closed의 실제 내용이다.
  const consumers = [...yml.matchAll(/release_request_path="\$\{EASYSUBWAY_DATAPACK_RELEASE_REQUEST_PATH:-\}"/g)]
    .map((m) => m.index);
  assert.equal(consumers.length, 3, "release request 경로 소비 지점은 결속 검증·판정·최종 판정 3곳이다");
  assert.ok(
    consumers[0] > verify && consumers[0] < buildPacks,
    "release request 경로의 첫 소비자는 결속 검증 스텝이어야 한다",
  );
  assert.ok(consumers[1] > buildPacks, "나머지 소비 지점은 pack 빌드 뒤에 있어야 한다");
});

test("production-publish의 release request 입력은 리포 파일 전용이고 API 조회 경로가 없다", () => {
  // #2565: backend 레코드는 승인 권위가 아니다(오너 결정 2026-07-26). git 파일과 갈라진 레코드가
  // release 입력이 될 수 없도록 조회 스텝·ID-only 분기를 workflow에서 제거했다.
  assert.doesNotMatch(yml, /- name: Data Pack Release \/ Fetch release request/);
  assert.doesNotMatch(yml, /admin\/api\/datapack\/release-requests/);
  assert.doesNotMatch(yml, /ID만 있으면 release request는 API에서 조회한다/);
  // 조회 스텝이 GITHUB_ENV에 심던 RELEASE_REQUEST_PATH fallback도 모든 소비 지점에서 사라져야 한다.
  assert.doesNotMatch(yml, /\$\{RELEASE_REQUEST_PATH:-/);

  const releaseModeStep = yml.match(
    /- name: Data Pack Release \/ Validate release mode inputs[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(releaseModeStep, "release mode 해석 스텝을 찾지 못함");
  // 경로 부재는 exit code만 남기지 말고 원인을 지목하며 fail-closed여야 한다.
  assert.match(
    releaseModeStep,
    /production-publish requires a release request file path \(modeArgs\.releaseRequestPath\)[^\n]*>&2/,
  );
  assert.match(releaseModeStep, /if \[\[ -z "\$\{release_request_path\}" \]\]; then[\s\S]*?exit 1/);
  // 경로는 있고 파일이 없는 경우도 침묵으로 죽지 않는다(스케줄 분기·결속 검증 스텝과 대칭).
  // `scheduled release request not found:`의 부분 일치로 공허해지지 않도록 echo까지 묶어 대조한다.
  assert.match(releaseModeStep, /echo "release request not found: \$\{release_request_path\}" >&2/);
  assert.doesNotMatch(releaseModeStep, /^\s*test -f "\$\{release_request_path\}"\s*$/m);

  // build spec과 대칭인 release request 경로 가드: 리포 상대 경로 강제 + fixture 마커 금지.
  // 스케줄 변수 경로(파일을 읽기 전)와 dispatch 입력 양쪽에 걸려야 한다.
  assert.match(releaseModeStep, /assert_release_request_path\(\) \{/);
  assert.match(releaseModeStep, /release request path must be a repo-relative path: \$1"? >&2/);
  assert.match(releaseModeStep, /\$1" == \/\* \|\| "\$1" == \*\.\.\*/);
  assert.match(releaseModeStep, /"\$1" =~ \(fixture\|debug\|demo\|sample\) \|\| "\$1" == tools\/datapack\/fixtures\/\*/);
  const guardCalls = releaseModeStep.match(/assert_release_request_path "\$\{release_request_path\}"/g) ?? [];
  assert.equal(guardCalls.length, 1, "경로 가드는 release 모드 입력 검증에서 호출돼야 한다");
  // 정기 schedule 분기는 release request를 읽거나 쓰지 않는다(자동 발행은 후보 체인 소관).
  assert.doesNotMatch(releaseModeStep, /scheduled release request not found/);
  assert.doesNotMatch(releaseModeStep, /SCHEDULED_RELEASE_REQUEST_PATH/);

  // Dedicated token은 production callback dotenv 주입과 rollback approval 조회에만 남는다.
  const tokenUses = yml.match(/EASYSUBWAY_DATAPACK_WORKFLOW_TOKEN/g) ?? [];
  assert.equal(tokenUses.length, 3, "workflow token은 production injection과 rollback approval에만 남아야 한다");
  const rollbackApprovalStep = yml.match(
    /- name: Data Pack Release \/ Fetch rollback approval[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(rollbackApprovalStep, "rollback approval 조회 스텝을 찾지 못함");
  assert.match(rollbackApprovalStep, /EASYSUBWAY_DATAPACK_WORKFLOW_TOKEN/);

  // 판정·최종 판정 스텝도 같은 단일 env만 해석한다.
  for (const stepName of [
    "Data Pack Release / Decide conditional publish",
    "Data Pack Release / Finalize production decision",
  ]) {
    const step = yml.match(
      new RegExp(`- name: ${stepName.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}[\\s\\S]*?\\n\\s+- name:`),
    )?.[0];
    assert.ok(step, `${stepName} 스텝을 찾지 못함`);
    assert.match(
      step,
      /release_request_path="\$\{EASYSUBWAY_DATAPACK_RELEASE_REQUEST_PATH:-\}"/,
      `${stepName}는 파일 경로 env만 해석해야 한다`,
    );
  }
});

test("production callback은 bounded sender 증적을 항상 보존하고 실패를 fail-closed한다", () => {
  const productionPublishStep = yml.match(
    /- name: Data Pack Release \/ Publish staged data packs to object storage[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(productionPublishStep, "production publish 스텝을 찾지 못함");
  assert.match(productionPublishStep, /node tools\/ci\/datapack-release-steps\.mjs write-published-release-outputs/);
  assert.match(stepsSource, /validatorStatus=\$\{bundle\.validatorStatus\}/);
  assert.match(stepsSource, /routeRegressionStatus=\$\{bundle\.strictRouteRegressionStatus\}/);

  const callbackStep = yml.match(
    /- name: Data Pack Release \/ Send release callback[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(callbackStep, "release callback 스텝을 찾지 못함");
  assert.match(callbackStep, /id:\s*callback-delivery/);
  assert.match(callbackStep, /continue-on-error:\s*true/);
  assert.match(callbackStep, /timeout-minutes:\s*10\b/);
  assert.match(callbackStep, /EASYSUBWAY_DATAPACK_CALLBACK_RETRY_DELAYS_SECONDS:\s*"15,45,120"/);
  assert.match(callbackStep, /send-release-callback\.mjs/);
  assert.doesNotMatch(callbackStep, /--(?:payload|output|github-output)/);
  assert.doesNotMatch(
    callbackStep,
    /curl|Authorization|Bearer|set\s+-x|(?:echo|printf|printenv)[^\n]*(?:HMAC|TOKEN|PRIVATE_KEY)/i,
  );

  const uploadStep = yml.match(
    /- name: Data Pack Release \/ Upload callback delivery evidence[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(uploadStep, "callback delivery 증적 업로드 스텝을 찾지 못함");
  assert.match(uploadStep, /always\(\)/);
  assert.match(uploadStep, /EASYSUBWAY_DATAPACK_CALLBACK_DELIVERY/);

  const gateStep = yml.match(
    /- name: Data Pack Release \/ Require confirmed callback delivery[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(gateStep, "callback delivery 확인 gate를 찾지 못함");
  assert.match(gateStep, /steps\.callback-delivery\.outputs\.state/);
  assert.match(gateStep, /CALLBACK_RECONCILIATION_REQUIRED/);
  assert.match(gateStep, /exit\s+1/);
});

test("게시 workflow의 동시 실행은 기존 publish run을 취소하지 않는다", () => {
  assert.match(yml, /concurrency:\s*[\s\S]*?cancel-in-progress:\s*false/);
});

test("production request identity는 manifest 밖의 서명된 immutable binding으로 게시한다", () => {
  assert.match(yml, /build-release-request-binding\.mjs/);
  assert.match(yml, /--release-request-binding/);
  assert.match(yml, /EASYSUBWAY_DATAPACK_RELEASE_REQUEST_BINDING/);
  const buildStep = yml.match(
    /- name: Data Pack Release \/ Build data packs[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(buildStep, "data pack build 스텝을 찾지 못함");
  assert.doesNotMatch(buildStep, /--release-request-id/);
  const finalize = yml.indexOf("Data Pack Release / Finalize production decision");
  const publishBinding = yml.indexOf("Data Pack Release / Publish finalized release request binding");
  const callback = yml.indexOf("Data Pack Release / Send release callback");
  assert.ok(finalize >= 0 && publishBinding > finalize && callback > publishBinding);
  const bindingStep = yml.slice(publishBinding, callback);
  assert.match(bindingStep, /id:\s*release-request-binding/);
  assert.match(bindingStep, /--only release-request-binding/);
  assert.match(bindingStep, /--verify-only/);
  const verifiedBindingArtifact = yml.slice(publishBinding,
    yml.indexOf("Data Pack Release / Send release callback"));
  assert.match(verifiedBindingArtifact,
    /Data Pack Release \/ Upload verified release request binding/);
  assert.match(verifiedBindingArtifact,
    /if:\s*\$\{\{ (?:steps\.release-mode\.outputs\.mode != 'candidate-create' && )?steps\.release-request-binding\.outcome == 'success' \}\}/);
  assert.match(verifiedBindingArtifact,
    /name:\s*easysubway-published-release-request-binding-\$\{\{ github\.sha \}\}/);
  assert.match(verifiedBindingArtifact, /path:\s*\$\{\{ runner\.temp \}\}\/easysubway-datapack-stage\/catalog\/release-request-binding\.json/);
  const callbackStep = yml.slice(callback, yml.indexOf("Data Pack Release / Upload callback delivery evidence"));
  assert.match(callbackStep, /steps\.release-request-binding\.outcome == 'success'/);
  assert.match(callbackStep, /'BLOCKED_EXTERNAL'/);
  assert.match(callbackStep, /steps\.final-release-decision\.outputs\.outcome != 'PUBLISHED_AND_VERIFIED' && 'FAIL'/);
});

test("NO_CHANGE_VALID 재실행은 current manifest binding과 callback을 복구한다", () => {
  const noChangeIdentity = yml.match(
    /- name: Data Pack Release \/ Prepare no-change release identity[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(noChangeIdentity, "no-change release identity 스텝을 찾지 못함");
  assert.match(noChangeIdentity, /steps\.release-decision\.outputs\.outcome == 'NO_CHANGE_VALID'/);
  assert.match(noChangeIdentity, /node tools\/ci\/datapack-release-steps\.mjs prepare-no-change-release-identity/);
  assert.match(stepsSource, /EASYSUBWAY_DATAPACK_CURRENT_MANIFEST/);
  assert.match(stepsSource, /manifestSha256/);
  assert.match(stepsSource, /releaseSequence/);

  const remoteValidation = yml.match(
    /- name: Data Pack Release \/ Validate published remote artifact[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(remoteValidation, "remote validation 스텝을 찾지 못함");
  assert.match(remoteValidation, /steps\.no-change-release\.outputs\.manifestSha256/);

  const binding = yml.match(
    /- name: Data Pack Release \/ Publish finalized release request binding[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(binding, "release request binding 스텝을 찾지 못함");
  assert.match(binding, /steps\.final-release-decision\.outcome == 'success'/);
  assert.match(binding, /steps\.final-release-decision\.outputs\.outcome == 'NO_CHANGE_VALID'/);
  assert.match(binding, /FINAL_RELEASE_OUTCOME: \$\{\{ steps\.final-release-decision\.outputs\.outcome \}\}/);
  assert.match(binding, /if \[\[ "\$\{FINAL_RELEASE_OUTCOME\}" == "NO_CHANGE_VALID" \]\]/);
  assert.match(binding, /release_outcome="\$\{FINAL_RELEASE_OUTCOME\}"/);
  assert.doesNotMatch(binding.match(/run: \|[\s\S]*/)?.[0] ?? "", /\$\{\{ steps\.final-release-decision/);
  assert.match(binding, /EASYSUBWAY_DATAPACK_CURRENT_MANIFEST/);
  assert.match(binding, /--release-outcome/);
  assert.match(binding, /NO_CHANGE_VALID/);
  assert.match(binding, /reuse-published-release-request-binding/);

  const callback = yml.match(
    /- name: Data Pack Release \/ Send release callback[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(callback, "release callback 스텝을 찾지 못함");
  assert.match(callback, /steps\.no-change-release\.outputs\.releaseSequence/);
  assert.match(callback, /steps\.no-change-release\.outputs\.manifestSha256/);

  const noChangeValidationGate = yml.match(
    /- name: Data Pack Release \/ Require successful no-change remote validation[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(noChangeValidationGate, "no-change remote validation gate를 찾지 못함");
  assert.match(noChangeValidationGate, /steps\.remote-validation\.outcome != 'success'/);
  assert.match(noChangeValidationGate, /exit 1/);

  // NO_CHANGE_VALID 경로에서 remote-validation 또는 final-release-decision이 실패하면
  // PUBLISH_STATUS가 BLOCKED_EXTERNAL이 아니라 FAIL로 정확히 표기되어야 한다.
  const publishStatusExpr = callback.match(/PUBLISH_STATUS:\s*\$\{\{\s*([^\n]+?)\s*\}\}/)?.[1];
  assert.ok(publishStatusExpr, "PUBLISH_STATUS expression must exist in Send release callback");
  const evalPublishStatus = (steps) => {
    const jsExpr = publishStatusExpr
      .replaceAll("steps.release-decision.outputs.outcome", JSON.stringify(steps.releaseDecision))
      .replaceAll("steps.remote-validation.outcome", JSON.stringify(steps.remoteValidation))
      .replaceAll("steps.final-release-decision.outcome", JSON.stringify(steps.finalDecisionOutcome))
      .replaceAll("steps.final-release-decision.outputs.outcome", JSON.stringify(steps.finalDecisionOutput))
      .replaceAll("steps.release-request-binding.outcome", JSON.stringify(steps.bindingOutcome));
    assert.doesNotMatch(jsExpr, /steps\./, "unreplaced steps reference in PUBLISH_STATUS expression");
    return new Function(`return (${jsExpr});`)();
  };
  assert.equal(evalPublishStatus({
    releaseDecision: "NO_CHANGE_VALID",
    remoteValidation: "failure",
    finalDecisionOutcome: "failure",
    finalDecisionOutput: "NO_CHANGE_REMOTE_VALIDATION_FAILED",
    bindingOutcome: "skipped",
  }), "FAIL");
  assert.equal(evalPublishStatus({
    releaseDecision: "NO_CHANGE_VALID",
    remoteValidation: "success",
    finalDecisionOutcome: "failure",
    finalDecisionOutput: "BLOCKED",
    bindingOutcome: "skipped",
  }), "FAIL");
  assert.equal(evalPublishStatus({
    releaseDecision: "NO_CHANGE_VALID",
    remoteValidation: "success",
    finalDecisionOutcome: "success",
    finalDecisionOutput: "NO_CHANGE_VALID",
    bindingOutcome: "success",
  }), "PASS");
  assert.equal(evalPublishStatus({
    releaseDecision: "NO_CHANGE_VALID",
    remoteValidation: "success",
    finalDecisionOutcome: "success",
    finalDecisionOutput: "NO_CHANGE_VALID",
    bindingOutcome: "failure",
  }), "BLOCKED_EXTERNAL");
  assert.equal(evalPublishStatus({
    releaseDecision: "PUBLISH_REQUIRED",
    remoteValidation: "success",
    finalDecisionOutcome: "success",
    finalDecisionOutput: "PUBLISHED_AND_VERIFIED",
    bindingOutcome: "success",
  }), "PASS");
  assert.equal(evalPublishStatus({
    releaseDecision: "PUBLISH_REQUIRED",
    remoteValidation: "failure",
    finalDecisionOutcome: "failure",
    finalDecisionOutput: "PUBLISH_FAILED",
    bindingOutcome: "skipped",
  }), "FAIL");
});

test("coverage gap 스텝은 release 모드에서만 production provenance와 release-scope를 배선한다", () => {
  // release-scope 게이트는 게시 범위(pilot region/operator × capitalPilotTargets domains) 내 gap만 차단한다(#1999).
  assert.match(yml, /--release-scope "\$\{EASYSUBWAY_DATAPACK_SCOPE_POLICY\}"/);
  // release 모드에서만 production manifest/provenance와 --release-scope를 붙인다.
  // exploratory fixture는 inventory 기준으로 전량 MISSING을 기록하며 --allow-gaps로 통과해야 한다.
  assert.match(
    yml,
    /EASYSUBWAY_DATAPACK_RELEASE_MODE\}" =~ \^\(release-candidate\|candidate-create\|production-publish\)\$ \]\]; then\s*\n\s*coverage_args\+=\(\s*--manifest "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.json"\s*--provenance "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.provenance\.json"\s*--release-scope/,
  );
  // 전국 gap 산출은 유지 — nationwide-coverage-targets.json을 계속 targets로 쓴다.
  assert.match(yml, /--targets tools\/datapack\/nationwide-coverage-targets\.json/);
  const coverageStep = yml.match(/- name: Data Pack Release \/ Write coverage gap evidence[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(coverageStep, "coverage gap evidence 스텝을 찾지 못함");
  const baseArgs = coverageStep.match(/coverage_args=\([\s\S]*?\n\s*\)/)?.[0];
  assert.ok(baseArgs, "coverage_args 기본 배열을 찾지 못함");
  assert.doesNotMatch(baseArgs, /--manifest|--provenance|--release-scope/);
  // 게이트는 실행 시각으로 nextReviewAt 만료를 판정한다. --now는 테스트 전용 주입이라 workflow 스텝이 고정 시각을 넘기면 만료 판정이 멎는다.
  assert.doesNotMatch(coverageStep, /--now/);
  // release 모드 --allow-gaps 금지 로직은 불변이어야 한다.
  assert.match(yml, /release mode cannot use --allow-gaps/);
});

test("release evidence는 canonical launch denominator report identity와 decision을 소비한다", () => {
  const evidenceStep = yml.match(
    /- name: Data Pack Release \/ Write release evidence bundle[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(evidenceStep, "release evidence bundle 스텝을 찾지 못함");
  assert.match(evidenceStep, /node tools\/ci\/datapack-release-steps\.mjs write-release-evidence-bundle/);
  assert.match(stepsSource, /EASYSUBWAY_LAUNCH_DENOMINATOR_REPORT/);
  assert.match(stepsSource, /buildLaunchCandidateBinding/);
  assert.doesNotMatch(evidenceStep, /launchTemplate|launchDenominatorTemplatePath|android-v1-launch-denominator-20260715/);
  assert.doesNotMatch(stepsSource, /launchTemplate|launchDenominatorTemplatePath|android-v1-launch-denominator-20260715/);
  assert.match(stepsSource, /buildLaunchDenominatorReport/);
  assert.match(stepsSource, /launchDenominatorReportRaw/);
  assert.match(stepsSource, /verifiedAccessibilityScopeSha256:\s*launchReport\.scopes\.verifiedAccessibilityScope\.sha256/);
  assert.match(stepsSource, /launchScopeSha256:\s*launchReport\.scopes\.routingLaunchScope\.sha256/);
  assert.match(stepsSource, /nationwideRoadmapScopeSha256:\s*launchReport\.scopes\.nationwideRoadmapScope\.sha256/);
  assert.match(stepsSource, /nationwideTargetsSha256:\s*hashFile\("tools\/datapack\/nationwide-coverage-targets\.json"\)/);
  assert.match(stepsSource, /identityLinkageMatrixSha256:\s*launchReport\.identityLinkage\.matrixSha256/);
  assert.match(stepsSource, /launchDenominatorDecision:\s*launchReport\.decision/);
  assert.match(stepsSource, /launchDenominatorReportSha256:\s*sha256\(launchDenominatorReportRaw\)/);
  assert.match(stepsSource, /releaseSequence:\s*manifest\.releaseSequence/);
  assert.doesNotMatch(evidenceStep, /scopeId:\s*"capital_pilot_android_v1"/);
  assert.doesNotMatch(stepsSource, /scopeId:\s*"capital_pilot_android_v1"/);
  assert.match(yml, /--scope "\$\{EASYSUBWAY_DATAPACK_SCOPE_POLICY\}"/);
  const normalValidationStep = yml.match(
    /- name: Data Pack Release \/ Validate release evidence bundle[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(normalValidationStep, "normal release evidence validation 스텝을 찾지 못함");
  const publishValidationStep = yml.match(
    /- name: Data Pack Release \/ Publish staged data packs to object storage[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(publishValidationStep, "production publish validation 스텝을 찾지 못함");
  for (const [label, step] of [
    ["normal", normalValidationStep],
    ["publish", publishValidationStep],
  ]) {
    assert.match(step, /--scope "\$\{EASYSUBWAY_DATAPACK_SCOPE_POLICY\}"/, `${label} scope binding`);
    assert.match(step, /--launch-report "?\$\{EASYSUBWAY_LAUNCH_DENOMINATOR_REPORT\}"?/, `${label} report binding`);
    assert.match(step, /--build-spec/, `${label} build spec binding`);
    assert.match(step, /--manifest/, `${label} manifest binding`);
    assert.match(step, /--source-evidence/, `${label} source evidence binding`);
  }
});

test("워크플로는 rollout-update 모드·publish-rollout 스텝을 가지고 빌드 스텝을 pointer-only로 게이트한다", () => {
  assert.match(yml, /rollout-update/);
  assert.match(yml, /publish-rollout\.mjs/);
  assert.match(tagsAndOutputs(), /rolloutPercentage/);
  assert.match(tagsAndOutputs(), /rolloutTargetSequence/);
  assert.match(yml, /is-pointer-only/);            // 빌드 스텝 게이팅 output
  assert.doesNotMatch(yml, /mode != 'rollback'/);  // 구 게이트가 pointer-only로 통합됨
  const rolloutStep = yml.match(
    /- name: Data Pack Release \/ Rollout update pointer swap[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(rolloutStep, "rollout update 스텝을 찾지 못함");
  assert.match(rolloutStep, /CALLBACK_RECONCILIATION_REQUIRED/);
  assert.match(rolloutStep, /!\s*\[\[.*ROLLOUT_PERCENTAGE.*\^\[0-9\]\+\$/);
  assert.match(rolloutStep, /ROLLOUT_PERCENTAGE\s*>\s*10\b/);
});

function tagsAndOutputs() {
  return `${yml}\n${stepsSource}`;
}

test("rollback 모드는 trusted approval·원격 catalog inventory와 sanitized report를 강제한다", () => {
  const parseStep = yml.match(/- name: Data Pack Release \/ Parse modeArgs[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(parseStep, "Parse modeArgs 스텝을 찾지 못함");
  assert.match(parseStep, /node tools\/ci\/datapack-release-steps\.mjs parse-mode-args/);
  for (const field of [
    "rollbackFailedSequence",
    "rollbackPublishedAt",
    "rollbackExpiresAt",
  ]) {
    assert.equal(MODE_ARGS_KEYS.includes(field), true, field);
    assert.match(stepsSource, new RegExp(field));
  }
  for (const untrustedField of ["rollbackCatalogSequences", "rollbackApprovedByRole", "rollbackApprovedAt", "rollbackReasonCode"]) {
    assert.equal(MODE_ARGS_KEYS.includes(untrustedField), false, untrustedField);
    assert.doesNotMatch(parseStep, new RegExp(untrustedField));
    assert.doesNotMatch(stepsSource, new RegExp(untrustedField));
  }
  const approvalStep = yml.match(/- name: Data Pack Release \/ Fetch rollback approval[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(approvalStep, "trusted rollback approval 조회 스텝을 찾지 못함");
  assert.match(approvalStep, /rollback-approvals/);
  assert.match(approvalStep, /Authorization: Bearer/);
  const relayStep = yml.match(/- name: Data Pack Release \/ Open home object storage relay[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(relayStep, "home object storage relay 스텝을 찾지 못함");
  assert.match(relayStep, /mode == 'rollback'/);
  const remoteEnvStep = yml.match(/- name: Data Pack Release \/ Validate remote object storage publish env[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(remoteEnvStep, "remote publish env 검증 스텝을 찾지 못함");
  assert.match(remoteEnvStep, /mode \}\}" == "rollback" && -n "\$\{HOME_MINIO_RELAY_ENDPOINT:-\}"[\s\S]*?--require-home-minio/);
  const rollbackStep = yml.match(/- name: Data Pack Release \/ Publish monotonic rescue release[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(rollbackStep, "monotonic rescue publish 스텝을 찾지 못함");
  assert.match(rollbackStep, /--failed-sequence/);
  assert.match(rollbackStep, /--approval/);
  assert.match(rollbackStep, /--published-at/);
  assert.match(rollbackStep, /--expires-at/);
  assert.match(rollbackStep, /--manifest-output/);
  assert.match(rollbackStep, /--evidence-output/);
  assert.match(rollbackStep, /--execute/);
  assert.match(rollbackStep, /--storage-mode home-minio/);
  assert.match(rollbackStep, /--storage-mode oci-par --base-url "\$\{EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL\}"/);
  assert.doesNotMatch(rollbackStep, /--reason|--idempotency-key/);
  assert.doesNotMatch(rollbackStep, /--catalog-sequences/);
  assert.ok(yml.indexOf("Fetch rollback approval") < yml.indexOf("Publish monotonic rescue release"));
  assert.match(yml, /Data Pack Release \/ Upload rollback rescue evidence/);
  assert.match(yml, /easysubway-datapack-rollback-rescue-/);
  assert.match(yml, /EASYSUBWAY_DATAPACK_ROLLBACK_MANIFEST/);
});

test("production publish는 canonical decision의 write 허용 뒤에만 실행된다", () => {
  assert.match(yml, /id:\s*release-decision/);
  assert.match(yml, /node tools\/datapack\/decide-datapack-release\.mjs/);
  const publishStep = yml.match(/- name: Data Pack Release \/ Publish staged data packs to object storage[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(publishStep, "production publish 스텝을 찾지 못함");
  assert.match(publishStep, /steps\.release-decision\.outputs\.productionWriteAllowed == 'true'/);
  assert.match(yml, /node tools\/ci\/datapack-release-steps\.mjs assert-executable-production-decision "\$\{EASYSUBWAY_DATAPACK_RELEASE_DECISION\}"/);
  assert.match(stepsSource, /production decision did not authorize executable run/);
  assert.match(stepsSource, /production decision did not authorize executable run: \$\{decision\.outcome\} reasonCodes=\$\{decision\.reasonCodes\.join\(","\) \|\| "NONE"\}/);
  assert.match(stepsSource, /decision\.outcome === "NO_CHANGE_VALID"/);
  assert.match(stepsSource, /decision\.outcome === "PUBLISH_REQUIRED" && decision\.productionWriteAllowed === true/);
});

test("scheduled publish 스위치는 legacy 전환만 남기고 schedule은 exploratory로 돈다", () => {
  assert.match(yml, /DATAPACK_SCHEDULED_PUBLISH_ENABLED/);
  assert.doesNotMatch(yml, /github\.event_name == 'schedule' && vars\.DATAPACK_SCHEDULED_PUBLISH_ENABLED == 'true'/);
  assert.doesNotMatch(yml, /\bmode=production-publish\b/u);
  // 레거시 스케줄 입력 변수는 더 이상 읽지 않는다.
  for (const retired of [
    "SCHEDULED_BUILD_SPEC_PATH", "SCHEDULED_RELEASE_REQUEST_PATH", "SCHEDULED_ANDROID_EVIDENCE_PATH",
    "SCHEDULED_STRICT_ROUTE_REGRESSION_PATH", "SCHEDULED_CANDIDATE_RUN_ID", "SCHEDULED_PROMOTION_RUN_ID",
  ]) {
    assert.doesNotMatch(yml, new RegExp(`vars\\.DATAPACK_${retired}`, "u"), retired);
  }
  assert.doesNotMatch(yml, /vars\.EASYSUBWAY_DATAPACK_SCHEDULED_/);
  // schedule 실행은 production-datapack environment를 잡지 않는다.
  assert.match(
    yml,
    /name: \$\{\{ \(github\.event\.inputs\.mode == 'production-publish' \|\| github\.event\.inputs\.mode == 'rollback' \|\| github\.event\.inputs\.mode == 'rollout-update'\) && 'production-datapack' \|\| 'datapack-release-check' \}\}/u,
  );
  const releaseModeStep = yml.match(
    /- name: Data Pack Release \/ Validate release mode inputs[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(releaseModeStep, "release mode 해석 스텝을 찾지 못함");
  assert.ok(releaseModeStep.includes('if [[ "${GITHUB_EVENT_NAME}" == "schedule" && "${SCHEDULED_PUBLISH_ENABLED:-}" == "true" ]]; then'));
  assert.ok(releaseModeStep.includes("scheduled production publication runs through the attested release candidate chain; legacy scheduled branch stays exploratory"));
  // 정기 schedule은 exploratory로 남고, production-publish로 들어가더라도 steps 가 fail-closed로 거부한다.
  assert.match(stepsSource, /eventName === "schedule" && mode === "production-publish"/);
  assert.match(stepsSource, /scheduled data pack publication must run through the attested release candidate chain/);
});

test("release build는 source snapshot freshness를 build 전에 fail closed로 검증한다", () => {
  const freshnessStep = yml.match(
    /- name: Data Pack Release \/ Validate source snapshot freshness[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(freshnessStep, "source snapshot freshness 검증 스텝을 찾지 못함");
  assert.match(freshnessStep, /validate-source-snapshot-freshness\.mjs/);
  assert.match(freshnessStep, /--build-spec/);
  assert.doesNotMatch(freshnessStep, /--snapshots/);
  assert.match(freshnessStep, /--policy "\$\{EASYSUBWAY_DATAPACK_FRESHNESS_POLICY\}"/);
  assert.match(freshnessStep, /--governance-policy tools\/datapack\/source-governance-policy\.json/);
  assert.match(freshnessStep, /--inventory tools\/datapack\/source-inventory\.json/);
  assert.match(freshnessStep, /steps\.release-mode\.outputs\.is-nationwide != 'true'/);
  assert.match(yml, /is-nationwide=\$\{is_nationwide\}/);
  assert.match(
    freshnessStep,
    /EASYSUBWAY_SOURCE_RAW_PURGE_ATTESTATION_PUBLIC_KEY_SHA256: \$\{\{ secrets\.EASYSUBWAY_SOURCE_RAW_PURGE_ATTESTATION_PUBLIC_KEY_SHA256 \}\}/,
  );
  assert.match(freshnessStep, /--purge-evaluation-at "\$\{EASYSUBWAY_SOURCE_GOVERNANCE_EVALUATION_AT\}"/);
  assert.doesNotMatch(freshnessStep, /--evaluation-at/);
  assert.match(yml, /node tools\/ci\/datapack-release-steps\.mjs validate-release-build-spec-and-request/);
  assert.match(stepsSource, /sourceGovernanceEvaluationAt is required with sourceRawPurgeReportPath/);
  assert.match(stepsSource, /sourceRawPurgeAttestationPublicKey/);
  assert.match(stepsSource, /sourceRawPurgeJournal/);
  assert.match(stepsSource, /sourceRawPurgeLedger/);
  const inventoryStep = yml.match(
    /- name: Data Pack Release \/ Validate source inventory[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(inventoryStep, "source inventory 검증 스텝을 찾지 못함");
  assert.match(inventoryStep, /--governance-policy tools\/datapack\/source-governance-policy\.json/);
  assert.match(inventoryStep, /--freshness-policy "\$\{EASYSUBWAY_DATAPACK_FRESHNESS_POLICY\}"/);
  assert.ok(
    yml.indexOf("Validate source snapshot freshness") < yml.indexOf("Build data packs"),
    "source snapshot freshness는 build 전에 검증해야 함",
  );
});

test("current manifest 조회는 404만 initial release로 허용한다", () => {
  const downloadStep = yml.match(/- name: Data Pack Release \/ Download current production manifest[\s\S]*?\n\s+- name:/)?.[0];
  assert.ok(downloadStep, "current production manifest 다운로드 스텝을 찾지 못함");
  assert.match(downloadStep, /http_status/);
  assert.match(downloadStep, /404/);
  assert.match(downloadStep, /rm -f "\$\{EASYSUBWAY_DATAPACK_CURRENT_MANIFEST\}"/);
  assert.match(downloadStep, /exit 1/);
});

test("publish run은 remote artifact validation 뒤 최종 decision과 callback을 만든다", () => {
  assert.match(yml, /validate-remote-datapack-artifact\.mjs/);
  assert.match(yml, /id:\s*final-release-decision/);
  assert.match(yml, /PUBLISHED_AND_VERIFIED/);
  assert.match(yml, /Upload release decision artifact/);
  const remoteValidationArtifact = yml.match(
    /- name: Data Pack Release \/ Upload remote validation artifact[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(remoteValidationArtifact, "remote validation artifact 업로드 스텝을 찾지 못함");
  assert.match(remoteValidationArtifact, /always\(\)/);
  assert.match(remoteValidationArtifact, /EASYSUBWAY_DATAPACK_REMOTE_VALIDATION/);
  assert.match(remoteValidationArtifact, /if-no-files-found:\s*ignore/);
  const remoteValidation = yml.match(
    /- name: Data Pack Release \/ Validate published remote artifact[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(remoteValidation, "remote validation 스텝을 찾지 못함");
  assert.match(remoteValidation, /EXPECTED_MANIFEST_SHA256/);
  assert.match(remoteValidation, /for attempt in 1 2 3 4/);
  assert.match(remoteValidation, /sleep 20/);
  assert.match(remoteValidation, /node tools\/ci\/datapack-release-steps\.mjs verify-remote-validation-summary "\$\{EASYSUBWAY_DATAPACK_REMOTE_VALIDATION\}\/remote-datapack-validation-summary\.json"/);
  assert.match(yml, /steps\.production-publish\.outputs\.manifestSha256/);
  assert.match(stepsSource, /remote validation manifestSha256 mismatch/);
  const finalDecision = yml.match(
    /- name: Data Pack Release \/ Finalize production decision[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(finalDecision, "최종 release decision 스텝을 찾지 못함");
  assert.match(finalDecision, /final_decision_args=\(/);
  assert.match(finalDecision, /REMOTE_VALIDATION_OUTCOME/);
  assert.match(finalDecision, /if \[\[ -f "\$\{EASYSUBWAY_DATAPACK_CURRENT_MANIFEST\}" \]\]; then/);
  assert.match(finalDecision, /final_decision_args\+=\(--current-manifest/);
  assert.match(finalDecision, /--release-evidence-bundle "\$\{EASYSUBWAY_RELEASE_EVIDENCE_BUNDLE\}"/);
  assert.match(finalDecision, /--launch-denominator-report "\$\{EASYSUBWAY_LAUNCH_DENOMINATOR_REPORT\}"/);
  assert.match(finalDecision, /--production-scope release\/product-gates\/production-datapack-scope\.json/);
  assert.match(finalDecision, /\[\[ "\$\{publish_attempted\}" == "true" \]\]/);
  assert.match(yml, /node tools\/ci\/datapack-release-steps\.mjs write-release-decision-summary "\$\{decision\}"/);
  assert.match(stepsSource, /GITHUB_STEP_SUMMARY/);
});

test("expiry alert는 publish 없이 같은 decision engine을 소비한다", () => {
  const expiryWorkflow = readFileSync(path.join(root, ".github/workflows/datapack-expiry-alert.yml"), "utf8");
  assert.match(expiryWorkflow, /node tools\/datapack\/stage-contracts\.mjs/);
  assert.match(expiryWorkflow, /--policy "\$\{EASYSUBWAY_DATAPACK_FRESHNESS_POLICY\}"/);
  assert.match(expiryWorkflow, /decide-datapack-release\.mjs/);
  assert.match(expiryWorkflow, /--current-manifest/);
  assert.doesNotMatch(expiryWorkflow, /productionWriteAllowed == 'true'/);
});

test("candidate artifact는 data identity를 발행하고 promotion은 hub artifact만 소비한다", () => {
  assert.match(yml, /build-data-component-manifest\.mjs/);
  assert.match(yml, /--repository "\$\{GITHUB_REPOSITORY\}"/);
  assert.match(yml, /--issue-ref "AquilaXk\/easysubway#2705"/);
  assert.match(yml, /easysubway-datapack-candidate-\$\{\{ github\.run_id \}\}/);
  assert.match(yml, /current\.provenance\.json/);
  assert.match(yml, /--inventory-output "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/data-artifact-inventory\.json"/);
  assert.match(yml, /--output "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/data-component-manifest\.json"/);
  const candidateUpload = yml.match(
    /- name: Data Pack Release \/ Upload candidate promotion artifact[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(candidateUpload, "candidate promotion artifact upload 스텝을 찾지 못함");
  assert.match(candidateUpload, /path:\s*\$\{\{ env\.EASYSUBWAY_DATAPACK_STAGE \}\}/);
  assert.doesNotMatch(candidateUpload, /candidate-component|candidate-inventory|data-component-manifest|data-artifact-inventory/);
});

test("production-publish는 attested candidate를 no-rebuild로 소비한다", () => {
  const step = (name) => {
    const value = yml.match(new RegExp(`- name: ${name}[\\s\\S]*?\\n\\s+- name:`))?.[0];
    assert.ok(value, `${name} 스텝을 찾지 못함`);
    return value;
  };
  assert.match(yml, /GH_TOKEN:\s*\$\{\{ github\.token \}\}/);
  assert.doesNotMatch(yml, /EASYSUBWAY_HUB_ARTIFACT_READ_TOKEN/);

  const runs = step("Data Pack Release / Validate production candidate and promotion runs");
  assert.match(runs, /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'production-publish' \}\}/);
  assert.match(runs, /CANDIDATE_RUN_ID: \$\{\{ steps\.release-mode\.outputs\.candidate_run_id \}\}/);
  assert.match(runs, /PROMOTION_RUN_ID: \$\{\{ steps\.release-mode\.outputs\.promotion_run_id \}\}/);
  assert.doesNotMatch(runs, /GH_TOKEN=/);
  assert.match(runs, /gh api "repos\/\$\{EASYSUBWAY_HUB_REPOSITORY\}\/actions\/runs\/\$\{PROMOTION_RUN_ID\}"/);
  assert.match(runs, /\.github\/workflows\/datapack-release\.yml/);
  assert.match(runs, /\.github\/workflows\/datapack-promotion\.yml/);
  assert.match(runs, /promotion_ref\}" == "main"/);
  for (const predicate of [
    /candidate_id\}" == "\$\{CANDIDATE_RUN_ID\}/,
    /candidate_conclusion\}" == "success"/,
    /candidate_repository\}" == "\$\{GITHUB_REPOSITORY\}/,
    /candidate_head_repository\}" == "\$\{GITHUB_REPOSITORY\}/,
    /candidate_event\}" == "workflow_dispatch"/,
    /candidate_head_sha\}" =~ \^\[a-f0-9\]\{40\}\$/,
    /candidate_path\}" == "\.github\/workflows\/datapack-release\.yml"/,
    /promotion_id\}" == "\$\{PROMOTION_RUN_ID\}/,
    /promotion_conclusion\}" == "success"/,
    /promotion_repository\}" == "\$\{EASYSUBWAY_HUB_REPOSITORY\}/,
    /promotion_head_repository\}" == "\$\{EASYSUBWAY_HUB_REPOSITORY\}/,
    /promotion_event\}" == "workflow_dispatch"/,
    /promotion_ref\}" == "main"/,
    /promotion_head_sha\}" =~ \^\[a-f0-9\]\{40\}\$/,
    /promotion_path\}" == "\.github\/workflows\/datapack-promotion\.yml"/,
  ]) assert.match(runs, predicate);

  const metadata = step("Data Pack Release / Validate production artifact metadata");
  assert.doesNotMatch(metadata, /GH_TOKEN=/);
  assert.match(metadata, /repos\/\$\{GITHUB_REPOSITORY\}\/actions\/runs/);
  assert.match(metadata, /repos\/\$\{EASYSUBWAY_HUB_REPOSITORY\}\/actions\/runs/);
  assert.match(metadata, /gh api "repos\/\$\{EASYSUBWAY_HUB_REPOSITORY\}\/actions\/runs\/\$\{EASYSUBWAY_DATAPACK_PROMOTION_RUN_ID\}\/artifacts/);
  assert.match(metadata, /easysubway-datapack-candidate-\$\{EASYSUBWAY_DATAPACK_CANDIDATE_RUN_ID\}/);
  assert.match(metadata, /easysubway-datapack-promotion-\$\{EASYSUBWAY_DATAPACK_PROMOTION_RUN_ID\}/);
  assert.match(metadata, /require-workflow-artifact\.mjs/);
  assert.match(metadata, /"\$\{CANDIDATE_HEAD_SHA\}"/);
  assert.match(metadata, /"\$\{PROMOTION_HEAD_SHA\}"/);
  const candidateDownload = step("Data Pack Release / Download exact production artifacts");
  assert.match(candidateDownload, /github-token: \$\{\{ github\.token \}\}/);
  const promotionDownload = step("Data Pack Release / Download exact promotion artifact");
  assert.match(promotionDownload, /repository: AquilaXk\/easysubway/);
  assert.match(promotionDownload, /github-token: \$\{\{ github\.token \}\}/);

  const verify = step("Data Pack Release / Verify attested promotion and candidate bytes");
  assert.doesNotMatch(verify, /GH_TOKEN:/);
  assert.match(verify, /gh attestation verify[\s\S]*?--repo "\$\{EASYSUBWAY_HUB_REPOSITORY\}"[\s\S]*?--signer-workflow "AquilaXk\/easysubway\/\.github\/workflows\/datapack-promotion\.yml"[\s\S]*?--source-ref refs\/heads\/main[\s\S]*?--deny-self-hosted-runners/);
  assert.match(verify, /validate-promotion-request\.mjs/);
  assert.match(verify, /promotion_entries.*== 3/);
  assert.doesNotMatch(verify, /rebuild-parity-evidence/);
  assert.match(verify, /--workflow-run-id "\$\{EASYSUBWAY_DATAPACK_PROMOTION_RUN_ID\}"/);
  assert.match(verify, /build-data-component-manifest\.mjs/);
  assert.match(verify, /candidate_issue_ref=/);
  assert.match(verify, /--issue-ref "\$\{candidate_issue_ref\}"/);
  assert.match(verify, /cmp -s "\$\{component_manifest\}" "\$\{original_component_manifest\}"/);
  const stage = step("Data Pack Release / Stage verified candidate artifact");
  assert.match(stage, /cp -a "\$\{RUNNER_TEMP\}\/downloaded-candidate\/\." "\$\{EASYSUBWAY_DATAPACK_STAGE\}\//);

  const publishPlan = step("Data Pack Release / Create manifest-last publish preflight plan");
  assert.match(publishPlan, /EASYSUBWAY_DATAPACK_RELEASE_MODE\}" == "production-publish"/);
  assert.match(publishPlan, /\$\{RUNNER_TEMP\}\/attested-candidate-publish-plan\.json/);
  assert.match(publishPlan, /cmp -s "\$\{candidate_publish_plan\}" "\$\{EASYSUBWAY_DATAPACK_PUBLISH_PLAN\}"/);
  assert.match(publishPlan, /--output "\$\{candidate_publish_plan\}"/);

  const productionPublish = step("Data Pack Release / Publish staged data packs to object storage");
  assert.match(productionPublish, /EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM:\s*\$\{\{ secrets\.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM \}\}/);
  assert.doesNotMatch(productionPublish, /SIGNING_PRIVATE_KEY|SIGNING_KEY_ID/);

  const signing = step("Data Pack Release / Restore candidate signing credentials");
  assert.match(signing, /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'release-candidate' \}\}/);
  assert.doesNotMatch(signing, /candidate-create/);
  const signingSecrets = [...signing.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]).sort();
  assert.deepEqual(signingSecrets, [
    "EASYSUBWAY_DATAPACK_SIGNING_KEY_ID",
    "EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM",
    "EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM",
  ]);
  assert.doesNotMatch(signing, /EASYSUBWAY_ENV|OBJECT_STORAGE/);
  assert.match(signing, /::add-mask::/);
  assert.match(signing, /printf '%s<<%s/);

  const dotenv = step("Data Pack Release / Restore GitHub Actions dotenv secret");
  assert.match(dotenv, /mode != 'release-candidate'/);
  const remotePublish = step("Data Pack Release / Validate remote object storage publish env");
  assert.match(remotePublish, /mode != 'release-candidate'/);
  assert.match(remotePublish, /production-publish.*--require-home-minio/s);

  for (const name of [
    "Data Pack Release / Prepare release fixture",
    "Data Pack Release / Audit route map coordinate coverage",
    "Data Pack Release / Build data packs",
    "Data Pack Release / Validate source inventory",
    "Data Pack Release / Validate generated data packs",
    "Data Pack Release / Write coverage gap evidence",
    "Data Pack Release / Stage pack files",
    "Data Pack Release / Stage manifest",
    "Data Pack Release / Write route graph topology evidence",
    "Data Pack Release / Write headway evidence",
    "Data Pack Release / Write release evidence bundle",
  ]) {
    assert.match(step(name), /mode != 'production-publish'/, `${name}는 production-publish를 제외해야 함`);
  }

  const provenance = step("Data Pack Release / Stage candidate provenance");
  assert.match(provenance, /current\.provenance\.json/);
  assert.match(
    provenance,
    /if:\s*\$\{\{ steps\.release-mode\.outputs\.is-pointer-only != 'true' && steps\.release-mode\.outputs\.mode != 'production-publish' \}\}/,
  );
  assert.match(step("Data Pack Release / Validate source snapshot freshness"), /mode == 'release-candidate'/);
  const accessibility = step("Data Pack Release / Validate accessibility source coverage");
  assert.match(accessibility, /mode == 'release-candidate'/);
  assert.match(accessibility, /--manifest "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.json"/);
  assert.match(accessibility, /--manifest-root "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}"/);
  assert.match(accessibility, /--bundled-index "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}\/current\.json"/);
  assert.match(accessibility, /--bundled-root "\$\{EASYSUBWAY_DATAPACK_OUTPUT\}"/);
  assert.ok(yml.indexOf("Data Pack Release / Build data packs") < yml.indexOf("Data Pack Release / Stage candidate provenance"));
  assert.ok(yml.indexOf("Data Pack Release / Stage candidate provenance") < yml.indexOf("Data Pack Release / Validate release evidence bundle"));

  for (const name of [
    "Data Pack Release / Checkout pinned Mobile fixture",
    "Data Pack Release / Stage pinned Mobile fixture",
  ]) {
    assert.match(
      step(name),
      /if:\s*\$\{\{ steps\.release-mode\.outputs\.is-pointer-only != 'true' && steps\.release-mode\.outputs\.mode != 'production-publish' && steps\.release-mode\.outputs\.mode != 'candidate-create' \}\}/,
      `${name}는 production-publish 및 candidate-create에서 실행되면 안 됨`,
    );
  }
});

test("required PR CI는 release와 같은 인자로 고정 Hub 계약 기준 source inventory를 검증한다", () => {
  // #876: release만 Hub 번들 신선도 정책으로 governance 결속을 판정해, data 사본에만 등록된 원천이
  // main release에서야 SOURCE_FRESHNESS_POLICY_MISSING으로 드러났다. required CI가 같은 판정을 먼저 한다.
  const ciYml = readFileSync(path.join(root, ".github/workflows/data-ci.yml"), "utf8");
  const stepOf = (text, name) => text.match(
    new RegExp(`- name: ${name}[\\s\\S]*?(?=\\n\\s+- name:|\\n\\s{2}[a-z_]+:\\n|$)`),
  )?.[0];
  const inventoryCommand = (step) => step?.match(
    /node tools\/datapack\/validate-source-inventory\.mjs(?:[^\n]*\\\n)*[^\n]*/,
  )?.[0].replace(/\\\n/g, " ").replace(/\s+/g, " ").trim();
  const envValue = (text, name) => text.match(new RegExp(`\\n\\s+${name}: ([^\\n]+)`))?.[1];

  const releaseStep = stepOf(yml, "Data Pack Release / Validate source inventory");
  const ciStep = stepOf(ciYml, "Validate source inventory against pinned Hub contracts");
  assert.ok(releaseStep, "release source inventory 스텝을 찾지 못함");
  assert.ok(ciStep, "required CI의 고정 Hub 계약 source inventory 스텝을 찾지 못함");
  assert.ok(inventoryCommand(releaseStep), "release validate-source-inventory 명령을 찾지 못함");
  assert.equal(inventoryCommand(ciStep), inventoryCommand(releaseStep));
  for (const name of ["EASYSUBWAY_DATAPACK_FRESHNESS_POLICY", "EASYSUBWAY_DATAPACK_SCOPE_POLICY"]) {
    assert.ok(envValue(yml, name), `release ${name}를 찾지 못함`);
    assert.equal(envValue(ciStep, name), envValue(yml, name), `${name}가 release와 다름`);
  }
  assert.ok(
    ciStep.indexOf("node tools/datapack/stage-contracts.mjs") >= 0
      && ciStep.indexOf("node tools/datapack/stage-contracts.mjs")
        < ciStep.indexOf("node tools/datapack/validate-source-inventory.mjs"),
    "CI 스텝은 고정 Hub 계약을 stage한 뒤 검증해야 함",
  );
  const job = ciYml.match(/\n  contracts_mobile_v19:\n[\s\S]*?(?=\n  [a-z_0-9]+:\n)/)?.[0];
  assert.ok(job?.includes("- name: Validate source inventory against pinned Hub contracts"),
    "검증 스텝은 required 집계가 요구하는 contracts_mobile_v19 job 안에 있어야 함");
  assert.match(ciYml, /needs: \[prepare_mobile_fixture, contracts_mobile_v19,/);
});

test("datapack-release-steps.mjs 단위 테스트: parseModeArgs·buildSpec·scheduled request·decision·outputs·observability·map-catalog 헬퍼가 입출력 및 실패 경계를 지킨다", () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "datapack-release-steps-"));
  try {
    const githubOutput = path.join(tempDir, "github-output.txt");
    writeFileSync(githubOutput, "", "utf8");
    parseModeArgs({
      modeArgsInput: JSON.stringify({
        buildSpecPath: "tools/datapack/release/candidate-build-spec.json",
        allowGaps: "false",
        candidateRunId: "12345",
      }),
      githubOutputPath: githubOutput,
    });
    const parsedLines = readFileSync(githubOutput, "utf8");
    assert.match(parsedLines, /^buildSpecPath=tools\/datapack\/release\/candidate-build-spec\.json$/m);
    assert.match(parsedLines, /^allowGaps=false$/m);
    assert.match(parsedLines, /^candidateRunId=12345$/m);
    assert.match(parsedLines, /^releaseRequestId=$/m);

    assert.throws(
      () => parseModeArgs({ modeArgsInput: "{invalid", githubOutputPath: githubOutput }),
      /modeArgs must be a JSON object:/,
    );
    assert.throws(
      () => parseModeArgs({ modeArgsInput: "[]", githubOutputPath: githubOutput }),
      /modeArgs must be a JSON object$/,
    );
    assert.throws(
      () =>
        parseModeArgs({
          modeArgsInput: JSON.stringify({ buildSpecPath: "a\nb" }),
          githubOutputPath: githubOutput,
        }),
      /modeArgs\.buildSpecPath must not contain newlines/,
    );

    const validBuildSpecPath = path.join(tempDir, "valid-build-spec.json");
    const hashA = "a".repeat(64);
    const validBuildSpec = {
      artifactKind: "datapack-candidate-build-spec",
      sourceSnapshotIds: ["snap-1"],
      sourceSnapshotSetHash: hashA,
      approvedAliasLedgerHash: hashA,
      facilityEvidenceLedgerHash: hashA,
      routeEvidenceLedgerHash: hashA,
      approvedOverrideSetHash: hashA,
      sourceInventorySha256: hashA,
    };
    writeFileSync(validBuildSpecPath, JSON.stringify(validBuildSpec), "utf8");
    assertReleaseBuildSpecContent(validBuildSpecPath);

    const fixtureBuildSpecPath = path.join(tempDir, "fixture-build-spec.json");
    writeFileSync(
      fixtureBuildSpecPath,
      JSON.stringify({ ...validBuildSpec, fixturePath: "tools/datapack/fixtures/sample.json" }),
      "utf8",
    );
    assert.throws(
      () => assertReleaseBuildSpecContent(fixtureBuildSpecPath),
      /release mode cannot use fixture input/,
    );

    const invalidJsonPath = path.join(tempDir, "invalid.json");
    writeFileSync(invalidJsonPath, "{broken", "utf8");
    assert.throws(
      () => assertReleaseBuildSpecContent(invalidJsonPath),
      /release build spec is not valid JSON:/,
    );

    const requestPath = path.join(tempDir, "release-request.json");
    writeFileSync(
      requestPath,
      JSON.stringify({
        artifactKind: "datapack-release-request",
        approvalId: "approval-2026.11_01",
        requestedBy: "operator-a",
        approvedBy: "operator-b",
        targetChannel: "production",
        buildSpecSha256: sha256(readFileSync(validBuildSpecPath)),
        sourceSnapshotSetHash: hashA,
        approvedLedgerHash: hashA,
      }),
      "utf8",
    );
    assert.equal(readScheduledReleaseRequestId(requestPath), "approval-2026.11_01");
    assert.throws(
      () => readScheduledReleaseRequestId(invalidJsonPath),
      /scheduled release request is not valid JSON:/,
    );
    const badApprovalPath = path.join(tempDir, "bad-approval.json");
    writeFileSync(badApprovalPath, JSON.stringify({ approvalId: "bad\ninjection" }), "utf8");
    assert.throws(
      () => readScheduledReleaseRequestId(badApprovalPath),
      /scheduled release request approvalId must be a single \[A-Za-z0-9\._-\] token/,
    );

    validateReleaseBuildSpecAndRequest({
      buildSpecPath: validBuildSpecPath,
      releaseRequestId: "approval-2026.11_01",
      releaseRequestPath: requestPath,
      targetChannel: "production",
      mode: "production-publish",
      sourceGovernanceEvaluationAt: "",
      eventName: "workflow_dispatch",
    });
    assert.throws(
      () =>
        validateReleaseBuildSpecAndRequest({
          buildSpecPath: validBuildSpecPath,
          releaseRequestId: "wrong-id",
          releaseRequestPath: requestPath,
          targetChannel: "production",
          mode: "production-publish",
          sourceGovernanceEvaluationAt: "",
          eventName: "workflow_dispatch",
        }),
      /releaseRequestId must match approvalId/,
    );
    assert.throws(
      () =>
        validateReleaseBuildSpecAndRequest({
          buildSpecPath: validBuildSpecPath,
          releaseRequestId: "approval-2026.11_01",
          releaseRequestPath: requestPath,
          targetChannel: "production",
          mode: "production-publish",
          sourceGovernanceEvaluationAt: "",
          eventName: "schedule",
        }),
      /scheduled data pack publication must run through the attested release candidate chain/,
    );

    const decisionPath = path.join(tempDir, "decision.json");
    writeFileSync(
      decisionPath,
      JSON.stringify({
        outcome: "PUBLISH_REQUIRED",
        productionWriteAllowed: true,
        sourceSnapshotSetHash: hashA,
        reasonCodes: [],
      }),
      "utf8",
    );
    assertExecutableProductionDecision(decisionPath);

    const summaryPath = path.join(tempDir, "step-summary.md");
    writeFileSync(summaryPath, "", "utf8");
    writeReleaseDecisionSummary(decisionPath, summaryPath);
    const summaryText = readFileSync(summaryPath, "utf8");
    assert.match(summaryText, /## Data pack release decision/);
    assert.match(summaryText, /- outcome: `PUBLISH_REQUIRED`/);
    assert.match(summaryText, /- reasons: `NONE`/);

    writeFileSync(
      decisionPath,
      JSON.stringify({
        outcome: "BLOCKED",
        productionWriteAllowed: false,
        sourceSnapshotSetHash: hashA,
        reasonCodes: ["STALE_SNAPSHOT"],
      }),
      "utf8",
    );
    assert.throws(
      () => assertExecutableProductionDecision(decisionPath),
      /production decision did not authorize executable run: BLOCKED reasonCodes=STALE_SNAPSHOT/,
    );

    const stageDir = path.join(tempDir, "stage");
    mkdirSync(path.join(stageDir, "catalog"), { recursive: true });
    const currentManifestPath = path.join(stageDir, "catalog", "current.json");
    const currentManifestBytes = Buffer.from(
      JSON.stringify({
        releaseSequence: 12,
        activePack: { id: "nationwide", version: "1" },
        packs: [{ id: "nationwide", version: "1", sourceInventory: [{ updatedAt: "2026-11-01T00:00:00Z" }] }],
      }),
    );
    writeFileSync(currentManifestPath, currentManifestBytes);
    const bundlePath = path.join(tempDir, "bundle.json");
    const bundleBytes = Buffer.from(
      JSON.stringify({
        manifestSha256: sha256(currentManifestBytes),
        sqliteSha256: "b".repeat(64),
        gzipSha256: "c".repeat(64),
        validatorStatus: "PASS",
        strictRouteRegressionStatus: "PASS",
      }),
    );
    writeFileSync(bundlePath, bundleBytes);

    const publishOut = path.join(tempDir, "publish-out.txt");
    writeFileSync(publishOut, "", "utf8");
    writePublishedReleaseOutputs({
      stageDir,
      evidenceBundlePath: bundlePath,
      githubOutputPath: publishOut,
    });
    assert.match(readFileSync(publishOut, "utf8"), /^releaseSequence=12$/m);
    assert.match(readFileSync(publishOut, "utf8"), /^validatorStatus=PASS$/m);

    const noChangeOut = path.join(tempDir, "no-change-out.txt");
    writeFileSync(noChangeOut, "", "utf8");
    prepareNoChangeReleaseIdentity({
      currentManifestPath,
      evidenceBundlePath: bundlePath,
      githubOutputPath: noChangeOut,
    });
    assert.match(readFileSync(noChangeOut, "utf8"), /^releaseSequence=12$/m);
    assert.match(readFileSync(noChangeOut, "utf8"), new RegExp(`^manifestSha256=${sha256(currentManifestBytes)}$`, "m"));

    const remoteSummaryPath = path.join(tempDir, "remote-summary.json");
    writeFileSync(remoteSummaryPath, JSON.stringify({ manifestSha256: hashA }), "utf8");
    verifyRemoteValidationSummary(remoteSummaryPath, hashA);
    assert.throws(
      () => verifyRemoteValidationSummary(remoteSummaryPath, "d".repeat(64)),
      /remote validation manifestSha256 mismatch/,
    );

    writeObservabilityMetadata({
      stageDir,
      githubSha: "1".repeat(40),
      githubRef: "refs/heads/main",
      remotePublishEnabled: "true",
      remotePublishReady: "true",
      remotePublishResult: "success",
    });
    const observability = readFileSync(path.join(stageDir, "datapack-observability.txt"), "utf8");
    assert.match(observability, /^pack_version=nationwide@1$/m);
    assert.match(observability, /^source_updated_at=2026-11-01T00:00:00Z$/m);
    assert.match(observability, /^publish_result=success$/m);

    const handoffPath = path.join(tempDir, "handoff.txt");
    writeFileSync(
      handoffPath,
      [
        `DESCRIPTOR_SHA ${"a".repeat(64)}`,
        "DESCRIPTOR_LOCATOR s3://bucket/desc.json",
        `RECEIPT_SHA ${"b".repeat(64)}`,
        "RECEIPT_LOCATOR s3://bucket/receipt.json",
        "",
      ].join("\n"),
      "utf8",
    );
    verifyMapCatalogPublicationHandoff(handoffPath);
    writeFileSync(handoffPath, "DESCRIPTOR_SHA invalid\n", "utf8");
    assert.throws(
      () => verifyMapCatalogPublicationHandoff(handoffPath),
      /publication handoff must contain exactly four lines/,
    );

    const datapackRoot = path.join(tempDir, "datapack-root");
    mkdirSync(path.join(datapackRoot, "catalog"), { recursive: true });
    const sqliteBytes = Buffer.from("sqlite-binary-payload");
    const gzipBytes = gzipSync(sqliteBytes);
    writeFileSync(path.join(datapackRoot, "catalog", "nationwide-v1.sqlite.gz"), gzipBytes);
    writeFileSync(
      path.join(datapackRoot, "current.json"),
      JSON.stringify({
        activePack: { id: "nationwide", version: "1" },
        packs: [
          {
            id: "nationwide",
            version: "1",
            url: "https://example.invalid/catalog/nationwide-v1.sqlite.gz",
            sha256: sha256(gzipBytes),
            sqliteSha256: sha256(sqliteBytes),
          },
        ],
      }),
      "utf8",
    );
    const extractedSqlitePath = path.join(tempDir, "extracted.sqlite");
    extractMapCatalogSourceSqlite(datapackRoot, extractedSqlitePath);
    assert.deepEqual(readFileSync(extractedSqlitePath), sqliteBytes);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("parseAndValidateServerRouteDescriptor는 모노레포 descriptor를 통과시키고 구 data 슬러그를 거부한다", () => {
  const tempRepo = mkdtempSync(path.join(os.tmpdir(), "datapack-release-descriptor-"));
  try {
    const git = (args) => execFileSync("git", args, {
      cwd: tempRepo,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.invalid",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.invalid",
      },
    }).trim();
    git(["init", "-q"]);
    writeFileSync(path.join(tempRepo, "a.txt"), "one\n");
    git(["add", "a.txt"]);
    git(["commit", "-q", "-m", "first"]);
    const producerGitSha = git(["rev-parse", "HEAD"]);
    writeFileSync(path.join(tempRepo, "b.txt"), "two\n");
    git(["add", "b.txt"]);
    git(["commit", "-q", "-m", "second"]);
    const currentGitSha = git(["rev-parse", "HEAD"]);

    const makeDescriptor = (repository) => {
      const components = ["accessibility", "fare", "timetable", "topology"];
      const files = new Map();
      for (const name of components) files.set(`payload/${name}.sqlite.zst`, Buffer.from(`payload-${name}`));
      const compatibility = Buffer.from(canonicalJson({ schemaCompatibility: { backendMin: 3, backendMax: 3 } }));
      const sourceSnapshotSetHash = "2".repeat(64);
      const provenance = Buffer.from(canonicalJson({ sourceSnapshotSetHash }));
      files.set("compatibility.json", compatibility);
      files.set("provenance.json", provenance);
      const payload = components
        .map((name) => {
          const entryPath = `payload/${name}.sqlite.zst`;
          const bytes = files.get(entryPath);
          return { path: entryPath, sizeBytes: bytes.length, sha256: sha256(bytes) };
        })
        .sort((left, right) => Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)));
      const manifestInput = {
        manifestVersion: 1,
        artifactKind: "server-route-bundle",
        bundleId: "fixture-bundle",
        releaseSequence: 1,
        stationSetSha256: "1".repeat(64),
        payloadSha256: sha256(Buffer.from(canonicalJson(payload))),
        topologySha256: payload.find((entry) => entry.path.includes("topology")).sha256,
        timetableSha256: payload.find((entry) => entry.path.includes("timetable")).sha256,
        accessibilitySha256: payload.find((entry) => entry.path.includes("accessibility")).sha256,
        fareSha256: payload.find((entry) => entry.path.includes("fare")).sha256,
        provenanceSha256: sha256(provenance),
        compatibilitySha256: sha256(compatibility),
        serviceTimezone: "Asia/Seoul",
        activeFrom: "2099-01-01T00:00:00.000+09:00",
        freshUntil: "2099-02-01T00:00:00.000+09:00",
        schemaCompatibility: { backendMin: 3, backendMax: 3 },
        keyId: "production-v1",
      };
      const signingBytes = Buffer.from(canonicalJson(manifestInput));
      const manifest = {
        ...manifestInput,
        signature: { algorithm: "rsa-sha256-server-route-bundle-v1", value: "AQID" },
      };
      const manifestBytes = Buffer.from(canonicalJson(manifest));
      files.set("manifest.signing-input.json", signingBytes);
      files.set("manifest.json", manifestBytes);
      const manifestSha256 = sha256(manifestBytes);
      const objectPrefix = `server-route-bundles/v1/${manifestSha256}/`;
      const receiptPayload = {
        schemaVersion: 1,
        artifactKind: "server-route-bundle-publication-receipt",
        repository: { name: repository, gitSha: producerGitSha },
        candidate: {
          bundleId: manifest.bundleId,
          releaseSequence: manifest.releaseSequence,
          stationSetSha256: manifest.stationSetSha256,
          sourceSnapshotSetHash,
          signingInputSha256: sha256(signingBytes),
          signedManifestRawSha256: manifestSha256,
          payloadRootSha256: manifest.payloadSha256,
          componentInventorySha256: manifest.payloadSha256,
          componentDigests: {
            accessibility: manifest.accessibilitySha256,
            fare: manifest.fareSha256,
            timetable: manifest.timetableSha256,
            topology: manifest.topologySha256,
          },
          activeFrom: manifest.activeFrom,
          freshUntil: manifest.freshUntil,
          keyId: manifest.keyId,
          prePublicationFinalSha256: "3".repeat(64),
        },
        locator: {
          publicBaseUrl: "https://objectstorage.ap-seoul-1.oraclecloud.com/n/example/b/easysubway/o",
          objectPrefix,
        },
        objects: [...files.entries()]
          .map(([entryPath, bytes]) => ({
            path: entryPath,
            objectKey: `${objectPrefix}${entryPath}`,
            sizeBytes: bytes.length,
            sha256: sha256(bytes),
          }))
          .sort((left, right) => Buffer.compare(Buffer.from(left.path), Buffer.from(right.path))),
      };
      const receipt = {
        ...receiptPayload,
        receiptSha256: sha256(Buffer.from(canonicalJson(receiptPayload))),
      };
      const receiptRawSha256 = sha256(Buffer.from(canonicalJson(receipt)));
      const descriptorPayload = {
        schemaVersion: 2,
        artifactKind: "server-route-bundle-publication-descriptor",
        producer: { repository, gitSha: producerGitSha },
        manifest,
        sourceSnapshotSetHash,
        publicationReceipt: receipt,
        release: {
          result: "GO",
          finalSha256: "4".repeat(64),
          finalRawSha256: "5".repeat(64),
          publicationReceiptSha256: receipt.receiptSha256,
          publicationReceiptRawSha256: receiptRawSha256,
          promotionEvidenceSha256: "6".repeat(64),
        },
      };
      const descriptor = {
        ...descriptorPayload,
        descriptorSha256: sha256(Buffer.from(canonicalJson(descriptorPayload))),
      };
      return {
        descriptor,
        body: Buffer.from(canonicalJson(descriptor)),
      };
    };

    const previousRepo = process.env.GITHUB_REPOSITORY;
    const previousSha = process.env.GITHUB_SHA;
    process.env.GITHUB_REPOSITORY = "AquilaXk/easysubway";
    process.env.GITHUB_SHA = currentGitSha;
    try {
      const valid = makeDescriptor("AquilaXk/easysubway");
      const validated = parseAndValidateServerRouteDescriptor(
        { statusCode: 200, body: valid.body },
        { serverRouteDescriptorSha256: valid.descriptor.descriptorSha256 },
        {
          gitCwd: tempRepo,
          now: Date.parse("2099-01-02T00:00:00.000+09:00"),
        },
      );
      assert.equal(validated.producer.repository, "AquilaXk/easysubway");
      assert.equal(validated.descriptorSha256, valid.descriptor.descriptorSha256);

      const legacy = makeDescriptor("AquilaXk/easysubway-data");
      assert.throws(
        () => parseAndValidateServerRouteDescriptor(
          { statusCode: 200, body: legacy.body },
          { serverRouteDescriptorSha256: legacy.descriptor.descriptorSha256 },
          {
            gitCwd: tempRepo,
            now: Date.parse("2099-01-02T00:00:00.000+09:00"),
          },
        ),
        /producer identity mismatch/,
      );
    } finally {
      if (previousRepo === undefined) delete process.env.GITHUB_REPOSITORY;
      else process.env.GITHUB_REPOSITORY = previousRepo;
      if (previousSha === undefined) delete process.env.GITHUB_SHA;
      else process.env.GITHUB_SHA = previousSha;
    }
  } finally {
    rmSync(tempRepo, { recursive: true, force: true });
  }
});

test("NO_CHANGE binding reuse는 기존 원격 binding의 서명과 manifest 결속을 검증한다", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "datapack-binding-reuse-"));
  const previousPublicKey = process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM;
  const previousKeyId = process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID;
  try {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const manifestBytes = Buffer.from(`${JSON.stringify({
      manifestVersion: 2,
      channel: "production",
      releaseSequence: 225,
      keyId: "production-v1",
      ttlSeconds: 3600,
      packs: [],
    }, null, 2)}\n`);
    const manifestPath = path.join(tempDir, "current.json");
    const outputPath = path.join(tempDir, "release-request-binding.json");
    writeFileSync(manifestPath, manifestBytes);
    const binding = buildReleaseRequestBinding(
      manifestBytes,
      "release-request-seq225",
      privateKey.export({ type: "pkcs8", format: "pem" }),
      "production-v1",
      "PUBLISHED_AND_VERIFIED",
    );
    const raw = Buffer.from(`${JSON.stringify(binding, null, 2)}\n`);
    process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM = publicKey.export({ type: "spki", format: "pem" });
    process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID = "production-v1";
    const fetchRaw = (bytes) => async () => ({ ok: true, arrayBuffer: async () => bytes });
    assert.equal(await reusePublishedReleaseRequestBinding({
      manifestPath,
      releaseRequestId: "release-request-seq225",
      outputPath,
      baseUrl: "https://example.test/o",
      fetchImpl: fetchRaw(raw),
    }), true);
    assert.deepEqual(readFileSync(outputPath), raw);
    const wrongSequence = Buffer.from(`${JSON.stringify({ ...binding, releaseSequence: 226 }, null, 2)}\n`);
    assert.equal(await reusePublishedReleaseRequestBinding({
      manifestPath,
      releaseRequestId: "release-request-seq225",
      outputPath,
      baseUrl: "https://example.test/o",
      fetchImpl: fetchRaw(wrongSequence),
    }), false);
    assert.equal(await reusePublishedReleaseRequestBinding({
      manifestPath,
      releaseRequestId: "release-request-seq225",
      outputPath,
      baseUrl: "https://example.test/o",
      fetchImpl: async () => ({ ok: false }),
    }), false);
  } finally {
    if (previousPublicKey === undefined) delete process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM;
    else process.env.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM = previousPublicKey;
    if (previousKeyId === undefined) delete process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID;
    else process.env.EASYSUBWAY_DATAPACK_SIGNING_KEY_ID = previousKeyId;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

const HOME_MINIO_PUBLISH_ENV = {
  EASYSUBWAY_DATAPACK_REMOTE_PUBLISH_ENABLED: "true",
  EASYSUBWAY_DATA_PACK_BASE_URL: "https://datapack.aquilaxk.site",
  EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://127.0.0.1:19000",
  EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "access-key",
  EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "secret-key",
  EASYSUBWAY_OBJECT_STORAGE_REGION: "us-east-1",
  EASYSUBWAY_DATAPACK_BUCKET: "easysubway-datapacks",
  EASYSUBWAY_DATAPACK_SIGNING_PRIVATE_KEY_PEM: "private-key",
  EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM: "public-key",
  EASYSUBWAY_DATAPACK_SIGNING_KEY_ID: "production-v1",
};

function runPublishEnvExporter(envValues, extraArgs) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "datapack-publish-env-"));
  try {
    const envFile = path.join(directory, "deploy.env");
    const githubEnv = path.join(directory, "github.env");
    const githubOutput = path.join(directory, "github.output");
    writeFileSync(
      envFile,
      `${Object.entries(envValues).map(([name, value]) => `${name}=${value}`).join("\n")}\n`,
    );
    const result = spawnSync(process.execPath, [
      path.join(root, "tools/datapack/export-publish-env.mjs"),
      "--env-file", envFile,
      "--github-env", githubEnv,
      "--github-output", githubOutput,
      ...extraArgs,
    ], { encoding: "utf8" });
    const output = result.status === 0 ? {
      githubEnv: readFileSync(githubEnv, "utf8"),
      githubOutput: readFileSync(githubOutput, "utf8"),
    } : null;
    return { ...result, output };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("exploratory 원격 발행 env 검증은 홈 MinIO 사설 endpoint를 통과시키고 원격 발행을 항상 비활성화한다", () => {
  const step = yml.match(
    /- name: Data Pack Release \/ Validate remote object storage publish env[\s\S]*?\n\s+- name:/,
  )?.[0];
  assert.ok(step, "remote publish env 검증 스텝을 찾지 못함");
  assert.match(step, /mode \}\}" == "production-publish" \]\]; then[\s\S]*?--require-home-minio/);
  assert.match(step, /elif \[\[ "\$\{\{ steps\.release-mode\.outputs\.mode \}\}" == "exploratory" \]\]; then[\s\S]*?--disable-remote-publish/);
  assert.match(step, /node tools\/datapack\/export-publish-env\.mjs "\$\{publish_env_args\[@\]\}"/);

  const homeMinio = runPublishEnvExporter(HOME_MINIO_PUBLISH_ENV, ["--disable-remote-publish"]);
  assert.equal(homeMinio.status, 0, homeMinio.stderr);
  assert.match(homeMinio.output.githubEnv, /^EASYSUBWAY_DATAPACK_REMOTE_PUBLISH=disabled$/m);
  assert.match(homeMinio.output.githubEnv, /^EASYSUBWAY_DATA_PACK_BASE_URL=https:\/\/datapack\.aquilaxk\.site$/m);
  assert.doesNotMatch(homeMinio.output.githubEnv, /access-key|secret-key/);
  assert.match(homeMinio.output.githubOutput, /^enabled=false$/m);
  assert.doesNotMatch(homeMinio.output.githubOutput, /^invalid=true$/m);

  const publicPublishEnv = {
    ...HOME_MINIO_PUBLISH_ENV,
    EASYSUBWAY_DATA_PACK_BASE_URL: "https://cdn.example.com/easysubway-datapacks",
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "https://object-storage.example.com",
  };
  const exploratoryWithValidEnv = runPublishEnvExporter(publicPublishEnv, ["--disable-remote-publish"]);
  assert.equal(exploratoryWithValidEnv.status, 0, exploratoryWithValidEnv.stderr);
  assert.match(exploratoryWithValidEnv.output.githubEnv, /^EASYSUBWAY_DATAPACK_REMOTE_PUBLISH=disabled$/m);
  assert.match(exploratoryWithValidEnv.output.githubEnv, /^EASYSUBWAY_DATA_PACK_BASE_URL=https:\/\/datapack\.aquilaxk\.site$/m);
  assert.doesNotMatch(exploratoryWithValidEnv.output.githubEnv, /access-key|secret-key/);
  assert.match(exploratoryWithValidEnv.output.githubOutput, /^enabled=false$/m);
});

test("production-publish 원격 발행 env 검증 강도는 exploratory 처리 뒤에도 유지된다", () => {
  const homeMinio = runPublishEnvExporter(HOME_MINIO_PUBLISH_ENV, ["--require-home-minio"]);
  assert.equal(homeMinio.status, 0, homeMinio.stderr);
  assert.match(homeMinio.output.githubEnv, /^EASYSUBWAY_DATAPACK_REMOTE_PUBLISH=enabled$/m);
  assert.match(homeMinio.output.githubOutput, /^enabled=true$/m);

  const homeMinioTailnet = runPublishEnvExporter({
    ...HOME_MINIO_PUBLISH_ENV,
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "http://home.tail1234.ts.net:19000",
  }, ["--require-home-minio"]);
  assert.equal(homeMinioTailnet.status, 0, homeMinioTailnet.stderr);

  const homeEndpointWithoutGuard = runPublishEnvExporter(HOME_MINIO_PUBLISH_ENV, []);
  assert.notEqual(homeEndpointWithoutGuard.status, 0);
  assert.match(homeEndpointWithoutGuard.stderr, /EASYSUBWAY_OBJECT_STORAGE_ENDPOINT must be an HTTPS public URL/);

  const publicEndpointWithHomeGuard = runPublishEnvExporter({
    ...HOME_MINIO_PUBLISH_ENV,
    EASYSUBWAY_OBJECT_STORAGE_ENDPOINT: "https://object-storage.example.com",
  }, ["--require-home-minio"]);
  assert.notEqual(publicEndpointWithHomeGuard.status, 0);
  assert.match(publicEndpointWithHomeGuard.stderr, /must be the loopback or tailnet MinIO relay endpoint/);

  const conflictingFlags = runPublishEnvExporter(HOME_MINIO_PUBLISH_ENV, [
    "--disable-remote-publish",
    "--require-home-minio",
  ]);
  assert.notEqual(conflictingFlags.status, 0);
  assert.match(conflictingFlags.stderr, /--disable-remote-publish cannot be combined/);
});


test("후보 결속 경로는 단일 상수에서 workflow git diff로 공급되고 manifest/커밋/image_ref가 같은 커밋을 가리킨다", () => {
  const candidateChain = readFileSync(path.join(root, ".github/workflows/datapack-release-candidate-chain.yml"), "utf8");
  const crossRepoChain = readFileSync(path.join(root, ".github/workflows/datapack-release-cross-repo-chain.yml"), "utf8");
  for (const source of [candidateChain, crossRepoChain]) {
    assert.match(source, /while IFS= read -r bound_path; do candidate_bound_paths\+=\("\$\{bound_path\}"\); done < <\(node tools\/datapack\/candidate-bound-paths\.mjs\)/u);
    assert.match(source, /git diff --quiet [^\n]+ -- "\$\{candidate_bound_paths\[@\]\}"/u);
    assert.doesNotMatch(source, /tools\/datapack\/release\/candidate-build-spec\.json tools\/datapack\/release\/release-request\.json/u);
  }
  assert.match(yml, /--candidate-commit-sha "\$\{EASYSUBWAY_DATAPACK_CANDIDATE_COMMIT_SHA\}"/u);
  // 배포 backend 이미지는 체인 state의 rc.sha(=RC run head=manifest candidateCommitSha)의 성공 producer가 있으면
  // image_ref=sha-<rc>로, 없으면 backend 입력 트리가 같은 조상 producer의 불변 digest를 backend_image로 고정한다.
  const chainSource = readFileSync(path.join(root, "tools/ci/datapack-release-chain.mjs"), "utf8");
  assert.match(chainSource, /return \{ kind: "commit", imageRef: `sha-\$\{rcSha\}`/u);
  assert.match(chainSource, /backendImage\.imageRef !== `sha-\$\{state\.rc\.sha\}`/u);
  assert.match(chainSource, /inputs\.backend_image = backendImage\.image/u);
});

test("datapack-release.yml은 승격·발행 직전에 check-datapack-diff-guardrail.mjs를 fail-closed로 배선하고 차단 시 발행 단계를 막는다", () => {
  const step = (name) => {
    const start = yml.indexOf(`- name: ${name}`);
    assert.notEqual(start, -1, `${name} 스텝을 찾지 못함`);
    const next = yml.indexOf("\n      - name:", start + 1);
    return { start, text: yml.slice(start, next === -1 ? undefined : next) };
  };

  const guardrail = step("Data Pack Release / Validate catalog diff guardrail");
  const downloadCurrent = step("Data Pack Release / Download current production manifest for change detection");
  const decide = step("Data Pack Release / Decide conditional publish");
  const validateBundle = step("Data Pack Release / Validate release evidence bundle");
  const buildMetadata = step("Data Pack Release / Build candidate promotion metadata");
  const uploadCandidate = step("Data Pack Release / Upload candidate promotion artifact");
  const publishRoute = step("Data Pack Release / Publish current server route bundle and descriptor");
  const publishPacks = step("Data Pack Release / Publish staged data packs to object storage");

  // 배선 순서: 직전 운영 manifest 조회·판정 뒤, 후보 승격 메타데이터/업로드 및 운영 발행(route bundle + packs) 앞.
  assert.ok(downloadCurrent.start < guardrail.start, "diff guardrail은 current manifest 조회 뒤에 있어야 한다");
  assert.match(downloadCurrent.text, /-H 'Cache-Control: no-cache'/);
  assert.match(downloadCurrent.text, /-H 'Pragma: no-cache'/);
  assert.ok(decide.start < guardrail.start, "diff guardrail은 release decision 뒤에 있어야 한다");
  assert.ok(validateBundle.start < guardrail.start, "diff guardrail은 release evidence bundle 검증 뒤에 있어야 한다");
  assert.ok(guardrail.start < buildMetadata.start, "diff guardrail은 후보 승격 메타데이터 생성 전에 있어야 한다");
  assert.ok(guardrail.start < uploadCandidate.start, "diff guardrail은 후보 아티팩트 업로드 전에 있어야 한다");
  assert.ok(guardrail.start < publishRoute.start, "diff guardrail은 서버 라우트 번들 발행 전에 있어야 한다");
  assert.ok(guardrail.start < publishPacks.start, "diff guardrail은 데이터팩 객체 저장소 발행 전에 있어야 한다");

  // 실행 조건·인자·Fail-Closed 불변식 확인.
  assert.match(guardrail.text, /\bid:\s*diff-guardrail\b/);
  assert.match(
    guardrail.text,
    /if:\s*\$\{\{ steps\.release-mode\.outputs\.mode == 'release-candidate' \|\| steps\.release-mode\.outputs\.mode == 'production-publish' \}\}/,
  );
  assert.doesNotMatch(guardrail.text, /continue-on-error:\s*true/);
  assert.doesNotMatch(guardrail.text, /--optional-previous|--skip-guardrail|--allow-missing-baseline/);
  assert.match(guardrail.text, /node tools\/datapack\/check-datapack-diff-guardrail\.mjs "\$\{guardrail_args\[@\]\}"/);
  assert.match(guardrail.text, /--candidate-manifest "\$\{EASYSUBWAY_DATAPACK_STAGE\}\/catalog\/current\.json"/);
  assert.match(guardrail.text, /--candidate-root "\$\{EASYSUBWAY_DATAPACK_STAGE\}"/);
  assert.match(guardrail.text, /--previous-base-url "\$\{baseline_base_url%\/\}"/);
  assert.match(guardrail.text, /--declaration tools\/datapack\/release\/candidate-diff-guardrail-declaration\.json/);
  assert.match(guardrail.text, /--require-baseline-signature/);
  assert.match(guardrail.text, /EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM:\s*\$\{\{\s*secrets\.EASYSUBWAY_DATAPACK_SIGNING_PUBLIC_KEY_PEM\s*\}\}/);
  assert.match(guardrail.text, /--output "\$\{EASYSUBWAY_DIFF_GUARDRAIL_REPORT\}"/);
  assert.match(guardrail.text, /--github-output "\$\{GITHUB_OUTPUT\}"/);
  assert.match(guardrail.text, /if \[\[ -f "\$\{EASYSUBWAY_DATAPACK_CURRENT_MANIFEST\}" \]\]; then[\s\S]*?--previous-manifest "\$\{EASYSUBWAY_DATAPACK_CURRENT_MANIFEST\}"/);
  assert.doesNotMatch(
    guardrail.text.slice(guardrail.text.indexOf("run: |")),
    /\$\{\{/,
    "run 블록에 GHA 식 보간이 있으면 안 된다",
  );

  // 보고서는 후보 스테이지 밖(${RUNNER_TEMP})에 기록해 결정적 후보 parity를 깨지 않는다.
  assert.match(
    yml,
    /EASYSUBWAY_DIFF_GUARDRAIL_REPORT=\$\{\{ runner\.temp \}\}\/easysubway-datapack-diff-guardrail-report\.json/,
  );

  // 차단 시 승격·발행 단계 미도달 검증: 모든 후속 승격/발행 스텝이 diff-guardrail PASS를 요구한다.
  assert.match(buildMetadata.text, /steps\.diff-guardrail\.outputs\.status == 'PASS'/);
  assert.match(publishRoute.text, /success\(\)/);
  assert.doesNotMatch(publishRoute.text, /!cancelled\(\)/, "route bundle 발행은 실패 스텝 뒤 실행되는 !cancelled()를 쓰면 안 된다");
  assert.match(publishRoute.text, /steps\.diff-guardrail\.outputs\.status == 'PASS'/);
  assert.match(publishPacks.text, /steps\.diff-guardrail\.outputs\.status == 'PASS'/);

  // 기본 선언 파일이 저장소에 존재하고 allowViolations=false의 닫힌 v1 스키마를 유지한다.
  const decl = JSON.parse(
    readFileSync(path.join(root, "tools/datapack/release/candidate-diff-guardrail-declaration.json"), "utf8"),
  );
  assert.deepEqual(decl, {
    schemaVersion: 1,
    allowViolations: false,
    declaredViolationKeys: [],
    declaredDiffSha256: null,
    reason: null,
  });
});

test("production-publish는 current.json 조회 시 no-cache로 SHA-256(또는 absent)을 기록해 CAS --expected-current-sha256으로 덮어쓰기를 차단한다", () => {
  const step = (name) => {
    const start = yml.indexOf(`- name: ${name}`);
    assert.notEqual(start, -1, `${name} 스텝을 찾지 못함`);
    const next = yml.indexOf("\n      - name:", start + 1);
    return yml.slice(start, next === -1 ? undefined : next);
  };
  const downloadCurrent = step("Data Pack Release / Download current production manifest for change detection");
  const publishPacks = step("Data Pack Release / Publish staged data packs to object storage");
  assert.match(downloadCurrent, /-H 'Cache-Control: no-cache'/);
  assert.match(downloadCurrent, /EASYSUBWAY_DATAPACK_EXPECTED_CURRENT_SHA256=absent/);
  assert.match(downloadCurrent, /sha256sum "\$\{EASYSUBWAY_DATAPACK_CURRENT_MANIFEST\}"/);
  assert.match(downloadCurrent, /EASYSUBWAY_DATAPACK_EXPECTED_CURRENT_SHA256=\$\{current_manifest_sha256\}/);
  assert.match(publishPacks, /expected_current_sha256="\$\{EASYSUBWAY_DATAPACK_EXPECTED_CURRENT_SHA256:-\}"/);
  assert.match(publishPacks, /--expected-current-sha256 "\$\{expected_current_sha256\}"/);
});

test("rollout-update 모드는 홈 MinIO 릴레이·CAS 기대 SHA 전달·targetChannel 검증을 강제한다", () => {
  const step = (name) => {
    const start = yml.indexOf(`- name: ${name}`);
    assert.notEqual(start, -1, `${name} 스텝을 찾지 못함`);
    const next = yml.indexOf("\n      - name:", start + 1);
    return yml.slice(start, next === -1 ? undefined : next);
  };
  const relay = step("Data Pack Release / Open home object storage relay");
  const publishEnv = step("Data Pack Release / Validate remote object storage publish env");
  const rollout = step("Data Pack Release / Rollout update pointer swap");
  assert.match(relay, /steps\.release-mode\.outputs\.mode == 'rollout-update'/);
  assert.match(publishEnv, /rollout-update/);
  assert.match(rollout, /ROLLOUT_TARGET_CHANNEL: \$\{\{ github\.event\.inputs\.targetChannel \}\}/);
  assert.match(rollout, /ROLLOUT_EXPECTED_CURRENT_SHA256: \$\{\{ steps\.args\.outputs\.rolloutExpectedCurrentSha256 \}\}/);
  assert.match(rollout, /--expected-current-sha256 "\$\{ROLLOUT_EXPECTED_CURRENT_SHA256\}"/);
  assert.match(rollout, /--storage-mode home-minio/);
  assert.match(rollout, /--storage-mode oci-par --base-url "\$\{EASYSUBWAY_OBJECT_STORAGE_PREAUTH_BASE_URL\}"/);
  assert.match(rollout, /ROLLOUT_TARGET_CHANNEL.*!= "production"/);
});

test("datapack-release.yml은 push·schedule·exploratory 실행을 RC·발행과 별도 concurrency 그룹으로 격리한다", () => {
  const concurrencyMatch = yml.match(/\nconcurrency:\n([\s\S]*?)\njobs:/);
  assert.ok(concurrencyMatch, "concurrency block missing");
  assert.match(
    concurrencyMatch[1],
    /group: datapack-release-\$\{\{ \(github\.event_name != 'workflow_dispatch' \|\| inputs\.mode == '' \|\| inputs\.mode == 'exploratory'\) && 'exploratory' \|\| 'release' \}\}-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/,
  );
  assert.match(concurrencyMatch[1], /cancel-in-progress: false/);
});
