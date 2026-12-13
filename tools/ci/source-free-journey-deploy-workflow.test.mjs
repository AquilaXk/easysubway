import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const fixedHostWorkflowUrl = new URL("../../.github/workflows/source-free-journey-deploy.yml", import.meta.url);
const ciUrl = new URL("../../.github/workflows/platform-ci.yml", import.meta.url);

test("fixed-host workflow is PREVIEW-only and never invokes legacy fixed-host activation", () => {
  const workflow = readFileSync(fixedHostWorkflowUrl, "utf8");
  const preview = jobBody(workflow, "preview");

  for (const input of [
    "mode:",
    "backend_run_id:", "backend_artifact_id:", "backend_artifact_name:",
    "backend_archive_sha256:",
    "data_run_id:", "data_artifact_id:", "data_artifact_name:",
    "data_archive_sha256:",
  ]) assert.equal(workflow.includes(input), true, input);
  assert.match(workflow, /options:\s*\n\s*- PREVIEW\s*\n\s*backend_run_id:/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /environment:\s*production-deploy/);
  assert.match(workflow, /runs-on:\s*ubuntu-latest/);
  assert.doesNotMatch(workflow, /  deploy:\n/);
  assert.doesNotMatch(workflow, /self-hosted/);
  assert.doesNotMatch(workflow, /DEPLOY_ROOT/);
  assert.doesNotMatch(workflow, /--mode DEPLOY/);
  assert.doesNotMatch(workflow, /run-fixed-host-journey-activation\.mjs/);
  assert.match(workflow, /EASYSUBWAY_RELEASE_ARTIFACTS_READ_TOKEN/);
  assert.equal(count(workflow, "repository: AquilaXk/easysubway"), 2);
  assert.doesNotMatch(workflow, /AquilaXk\/easysubway-(?:backend|data)/);
  assert.equal(count(workflow, "artifact-ids:"), 2);
  assert.equal(count(workflow, "run-id:"), 2);
  assert.equal(count(workflow, "skip-decompress: true"), 2);
  assert.equal(count(workflow, "prepare-source-free-fixed-host-deployment.mjs"), 1);
  assert.equal(count(preview, "--mode PREVIEW"), 1);
  assert.equal(count(preview, "run-fixed-host-journey-activation.mjs"), 0);
  assert.equal(count(workflow,
    'repos/AquilaXk/easysubway/actions/runs/${BACKEND_RUN_ID}'), 1);
  assert.equal(count(workflow,
    'repos/AquilaXk/easysubway/actions/runs/${DATA_RUN_ID}'), 1);
  assert.equal(count(workflow, ".github/workflows/backend-release-artifacts.yml"), 1);
  assert.equal(count(workflow, ".github/workflows/datapack-release.yml"), 1);
  assert.equal(count(workflow, "--backend-producer-sha"), 1);
  assert.equal(count(workflow, "--data-producer-sha"), 1);
  assert.equal(count(workflow, ".conclusion"), 2);
  assert.equal(count(workflow, ".head_branch"), 2);
  assert.equal(count(workflow, ".head_sha"), 2);
});

test("workflow has no sibling source checkout, legacy deploy, Route V2, retry or mutable artifact lookup", () => {
  const workflow = readFileSync(fixedHostWorkflowUrl, "utf8");
  for (const forbidden of [
    "easysubway-data.git", "easysubway-backend.git", "AquilaXk/easysubway.git",
    "deploy-backend.sh", "route-v2", "Route V2", "raw/main", "latest",
    "continue-on-error", "retry", "matrix:",
    "run-source-free-single-host-cutover.mjs",
  ].filter((value) => value !== "latest")) assert.equal(workflow.includes(forbidden), false, forbidden);
  for (const mutableLatest of ["@latest", ":latest", "/latest"]) {
    assert.equal(workflow.includes(mutableLatest), false, mutableLatest);
  }
  assert.equal(count(workflow, "actions/checkout@"), 1);
});

test("repository root SECURITY.md defines bilingual private vulnerability reporting for main", () => {
  const gitignore = readFileSync(new URL("../../.gitignore", import.meta.url), "utf8");
  assert.match(gitignore, /^!\/SECURITY\.md$/m);
  const securityMd = readFileSync(new URL("../../SECURITY.md", import.meta.url), "utf8");
  assert.match(securityMd, /AquilaXk\/easysubway/);
  assert.match(securityMd, /`main`/);
  assert.match(securityMd, /Security Advisories/);
  assert.match(securityMd, /보안 취약점 제보/);
  assert.match(securityMd, /Reporting a Vulnerability/);
});

test("fixed-host preview workflow injects Journey V3 runtime settings before environment preparation", () => {
  const fixedHostWorkflow = readFileSync(fixedHostWorkflowUrl, "utf8");
  const injection = "node tools/platform/inject-journey-runtime-settings.mjs";

  assert.equal(count(fixedHostWorkflow, injection), 1);

  const fixedHostInjectionIndex = fixedHostWorkflow.indexOf(injection);
  const fixedHostPrepareIndex = fixedHostWorkflow.indexOf("tools/deploy/prepare-deployment-env.sh");
  assert.ok(fixedHostInjectionIndex < fixedHostPrepareIndex);
});

test("Platform CI owns the exact new focused contracts", () => {
  const ci = readFileSync(ciUrl, "utf8");
  for (const command of [
    "node --test tools/platform/bind-journey-release-candidate-v2.test.mjs",
    "node --test tools/platform/prepare-source-free-fixed-host-deployment.test.mjs",
    "node --test tools/platform/inject-datapack-callback-secrets.test.mjs",
    "node --test tools/platform/inject-journey-runtime-settings.test.mjs",
    "node --test tools/ci/source-free-journey-deploy-workflow.test.mjs",
  ]) assert.equal(count(ci, command), 1, command);
});

function count(value, token) {
  return value.split(token).length - 1;
}

function jobBody(workflow, name, nextName) {
  const start = workflow.indexOf(`  ${name}:\n`);
  assert.notEqual(start, -1, `${name} job must exist`);
  const end = nextName === undefined ? workflow.length : workflow.indexOf(`  ${nextName}:\n`, start + 1);
  if (nextName !== undefined) assert.notEqual(end, -1, `${nextName} job must exist`);
  return workflow.slice(start, end);
}
