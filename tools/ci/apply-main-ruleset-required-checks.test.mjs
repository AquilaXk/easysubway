import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CODE_SCANNING_TOOLS,
  GITHUB_ACTIONS_INTEGRATION_ID,
  MAIN_RULESET_ID,
  REPOSITORY_ADMIN_ROLE_ID,
  REQUIRED_STATUS_CHECKS,
  REQUIRED_STATUS_CHECK_CONTEXTS,
  SONARQUBE_CLOUD_INTEGRATION_ID,
  assertTargetRulesetId,
  ensureCodeScanningRule,
  ensureRepositoryAdminBypass,
  ensureRequiredChecks,
  toWritableRuleset,
} from "./apply-main-ruleset-required-checks.mjs";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));

function baselineRuleset() {
  return {
    id: 17584352,
    name: "main",
    target: "branch",
    enforcement: "active",
    bypass_actors: [],
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [
      { type: "deletion" },
      {
        type: "required_status_checks",
        parameters: {
          strict_required_status_checks_policy: true,
          required_status_checks: [
            { context: "Changes" },
            { context: "Repository CI" },
            { context: "Backend CI" },
            { context: "Mobile CI" },
            { context: "Android CI" },
          ],
        },
      },
    ],
  };
}

test("adds missing contexts, pins integration_id on existing entries in-place, and reports both", () => {
  const { ruleset, added, updated, created } = ensureRequiredChecks(baselineRuleset(), REQUIRED_STATUS_CHECKS);
  assert.equal(created, false);
  assert.deepEqual(added, [
    "Admin QA Gates",
    "Platform CI",
    "Release Gate Consistency",
    "Dependency Vulnerability Scan / osv-scan",
    "Mobile Dependency Vulnerability Scan / osv-scan",
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  assert.deepEqual(updated, [
    "Changes",
    "Repository CI",
    "Backend CI",
    "Mobile CI",
    "Android CI",
  ]);
  const rule = ruleset.rules.find((entry) => entry.type === "required_status_checks");
  const checks = rule.parameters.required_status_checks;
  const contexts = checks.map((check) => check.context);
  assert.deepEqual(contexts, [
    "Changes",
    "Repository CI",
    "Backend CI",
    "Mobile CI",
    "Android CI",
    "Admin QA Gates",
    "Platform CI",
    "Release Gate Consistency",
    "Dependency Vulnerability Scan / osv-scan",
    "Mobile Dependency Vulnerability Scan / osv-scan",
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  assert.deepEqual(new Set(contexts), new Set(REQUIRED_STATUS_CHECK_CONTEXTS));
  for (const check of checks) {
    const expectedId = check.context === "SonarCloud Code Analysis"
      ? SONARQUBE_CLOUD_INTEGRATION_ID
      : GITHUB_ACTIONS_INTEGRATION_ID;
    assert.equal(check.integration_id, expectedId, `${check.context} must pin integration_id ${expectedId}`);
  }
  // Strict policy and other rules are preserved.
  assert.equal(rule.parameters.strict_required_status_checks_policy, true);
  assert.ok(ruleset.rules.some((entry) => entry.type === "deletion"));
});

test("is idempotent once all contexts and integration_ids are present", () => {
  const once = ensureRequiredChecks(baselineRuleset(), REQUIRED_STATUS_CHECKS).ruleset;
  const { added, updated, created } = ensureRequiredChecks(once, REQUIRED_STATUS_CHECKS);
  assert.equal(created, false);
  assert.deepEqual(added, []);
  assert.deepEqual(updated, []);
});

test("does not mutate the input ruleset", () => {
  const input = baselineRuleset();
  ensureRequiredChecks(input, REQUIRED_STATUS_CHECK_CONTEXTS);
  const rule = input.rules.find((entry) => entry.type === "required_status_checks");
  assert.equal(rule.parameters.required_status_checks.length, 5);
});

test("creates required_status_checks rule when absent by default and throws when createIfMissing is false", () => {
  const ruleset = { rules: [{ type: "deletion" }, { type: "non_fast_forward" }] };
  const { ruleset: next, added, created } = ensureRequiredChecks(ruleset, REQUIRED_STATUS_CHECK_CONTEXTS);
  assert.equal(created, true);
  assert.deepEqual(added, REQUIRED_STATUS_CHECK_CONTEXTS);
  assert.equal(ruleset.rules.length, 2);
  const rule = next.rules.find((entry) => entry.type === "required_status_checks");
  assert.ok(rule);
  assert.equal(rule.parameters.strict_required_status_checks_policy, true);
  assert.equal(rule.parameters.do_not_enforce_on_create, false);
  assert.deepEqual(
    rule.parameters.required_status_checks.map((check) => check.context),
    REQUIRED_STATUS_CHECK_CONTEXTS,
  );
  assert.throws(
    () => ensureRequiredChecks(ruleset, REQUIRED_STATUS_CHECK_CONTEXTS, { createIfMissing: false }),
    /no required_status_checks rule/,
  );
  assert.throws(() => ensureRequiredChecks({}, REQUIRED_STATUS_CHECK_CONTEXTS), /rules array/);
});

test("ensureRepositoryAdminBypass adds RepositoryRole(5) always bypass idempotently without mutating input", () => {
  const input = baselineRuleset();
  const first = ensureRepositoryAdminBypass(input);
  assert.equal(first.addedAdminBypass, true);
  assert.deepEqual(input.bypass_actors, []);
  assert.deepEqual(first.ruleset.bypass_actors, [
    { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "always" },
  ]);
  const second = ensureRepositoryAdminBypass(first.ruleset);
  assert.equal(second.addedAdminBypass, false);
  assert.equal(second.ruleset.bypass_actors.length, 1);
});

test("ensureRepositoryAdminBypass upgrades existing RepositoryRole(5) entry in-place without duplicating actor", () => {
  const input = {
    ...baselineRuleset(),
    bypass_actors: [
      { actor_id: 2, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
      { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
    ],
  };
  const { ruleset, addedAdminBypass } = ensureRepositoryAdminBypass(input);
  assert.equal(addedAdminBypass, true);
  assert.deepEqual(ruleset.bypass_actors, [
    { actor_id: 2, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
    { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "always" },
  ]);
  assert.equal(input.bypass_actors[1].bypass_mode, "pull_request");
  // Pre-existing duplicate RepositoryRole(5) entries collapse to a single always entry.
  const dup = {
    ...baselineRuleset(),
    bypass_actors: [
      { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "pull_request" },
      { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "always" },
    ],
  };
  const deduped = ensureRepositoryAdminBypass(dup);
  assert.equal(deduped.addedAdminBypass, true);
  assert.deepEqual(deduped.ruleset.bypass_actors, [
    { actor_id: REPOSITORY_ADMIN_ROLE_ID, actor_type: "RepositoryRole", bypass_mode: "always" },
  ]);
});

test("ensureRequiredChecks deduplicates input contexts and fails closed on malformed inputs", () => {
  const { ruleset, added, updated } = ensureRequiredChecks({ rules: [] }, [
    { context: "Changes", integration_id: GITHUB_ACTIONS_INTEGRATION_ID },
    { context: "Changes", integration_id: GITHUB_ACTIONS_INTEGRATION_ID },
    "Repository CI",
  ]);
  const rule = ruleset.rules.find((entry) => entry.type === "required_status_checks");
  assert.deepEqual(rule.parameters.required_status_checks, [
    { context: "Changes", integration_id: GITHUB_ACTIONS_INTEGRATION_ID },
    { context: "Repository CI" },
  ]);
  assert.deepEqual(added, ["Changes", "Repository CI"]);
  assert.deepEqual(updated, []);
  assert.throws(() => ensureRequiredChecks([], REQUIRED_STATUS_CHECK_CONTEXTS), /rules array/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, "Changes"), /contexts must be an array/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, [""]), /non-empty string/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, [" Changes "]), /non-empty string/);
  assert.throws(
    () => ensureRequiredChecks({ rules: [] }, [{ context: "Changes", integration_id: 0 }]),
    /integration_id must be a positive integer/,
  );
  assert.throws(
    () => ensureRequiredChecks({ rules: [] }, [{ context: "Changes", integration_id: "15368" }]),
    /integration_id must be a positive integer/,
  );
  assert.throws(
    () => ensureRequiredChecks({ rules: [] }, [
      { context: "Changes", integration_id: GITHUB_ACTIONS_INTEGRATION_ID },
      { context: "Changes", integration_id: SONARQUBE_CLOUD_INTEGRATION_ID },
    ]),
    /conflicting integration_id/,
  );
  assert.throws(
    () => ensureRequiredChecks({ rules: [{ type: "required_status_checks", parameters: [] }] }, ["Changes"]),
    /parameters must be an object/,
  );
  assert.throws(
    () => ensureRequiredChecks({ rules: [{ type: "required_status_checks", parameters: { required_status_checks: "bad" } }] }, ["Changes"]),
    /required_status_checks must be an array/,
  );
  assert.throws(
    () => ensureRequiredChecks({ rules: [{ type: "required_status_checks", parameters: { required_status_checks: [null] } }] }, ["Changes"]),
    /existing required_status_checks entry/,
  );
});

test("ensureRepositoryAdminBypass and toWritableRuleset fail closed on malformed inputs", () => {
  assert.throws(() => ensureRepositoryAdminBypass(null), /ruleset must be an object/);
  assert.throws(() => ensureRepositoryAdminBypass([]), /ruleset must be an object/);
  assert.throws(() => ensureRepositoryAdminBypass({ bypass_actors: "corrupt" }), /bypass_actors must be an array/);
  assert.throws(() => toWritableRuleset(null), /ruleset must be an object/);
  assert.throws(() => toWritableRuleset([]), /ruleset must be an object/);
});

test("toWritableRuleset keeps only the PUT-writable fields and drops read-only envelope", () => {
  const fromGet = {
    id: 17584352,
    node_id: "RRS_x",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-02T00:00:00Z",
    source_type: "Repository",
    source: "AquilaXk/easysubway",
    current_user_can_bypass: "always",
    _links: { self: { href: "..." } },
    name: "main",
    target: "branch",
    enforcement: "active",
    bypass_actors: [{ actor_id: 1 }],
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: [{ type: "deletion" }],
  };
  const writable = toWritableRuleset(fromGet);
  assert.deepEqual(
    Object.keys(writable).sort(),
    ["bypass_actors", "conditions", "enforcement", "name", "rules", "target"],
  );
  for (const readOnly of ["id", "node_id", "created_at", "updated_at", "source", "_links", "current_user_can_bypass"]) {
    assert.ok(!(readOnly in writable), `${readOnly} must be dropped`);
  }
  assert.equal(writable.name, "main");
  assert.deepEqual(writable.rules, [{ type: "deletion" }]);
});

test("targets the documented main ruleset id and the thirteen cross-event monorepo gate checks with pinned app IDs", () => {
  assert.equal(MAIN_RULESET_ID, "17584352");
  assert.equal(GITHUB_ACTIONS_INTEGRATION_ID, 15368);
  assert.equal(SONARQUBE_CLOUD_INTEGRATION_ID, 12526);
  assert.deepEqual(REQUIRED_STATUS_CHECK_CONTEXTS, [
    "Changes",
    "Repository CI",
    "Admin QA Gates",
    "Backend CI",
    "Mobile CI",
    "Android CI",
    "Platform CI",
    "Release Gate Consistency",
    "Dependency Vulnerability Scan / osv-scan",
    "Mobile Dependency Vulnerability Scan / osv-scan",
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  assert.deepEqual(
    REQUIRED_STATUS_CHECKS.map((entry) => [entry.context, entry.integration_id]),
    REQUIRED_STATUS_CHECK_CONTEXTS.map((context) => [
      context,
      context === "SonarCloud Code Analysis" ? SONARQUBE_CLOUD_INTEGRATION_ID : GITHUB_ACTIONS_INTEGRATION_ID,
    ]),
  );
  assert.equal(REQUIRED_STATUS_CHECK_CONTEXTS.includes("PR Title"), false);
  assert.equal(REQUIRED_STATUS_CHECK_CONTEXTS.includes("Data contracts"), false);
  assert.deepEqual(CODE_SCANNING_TOOLS, [
    { tool: "CodeQL", alerts_threshold: "errors", security_alerts_threshold: "high_or_higher" },
  ]);
});

test("ensureCodeScanningRule adds and upgrades CodeQL thresholds idempotently and fails closed on invalid input", () => {
  const input = baselineRuleset();
  const first = ensureCodeScanningRule(input, CODE_SCANNING_TOOLS);
  assert.equal(first.created, true);
  assert.deepEqual(first.added, ["CodeQL"]);
  assert.deepEqual(first.updated, []);
  assert.equal(input.rules.some((entry) => entry.type === "code_scanning"), false);
  const rule = first.ruleset.rules.find((entry) => entry.type === "code_scanning");
  assert.deepEqual(rule.parameters.code_scanning_tools, CODE_SCANNING_TOOLS);

  const second = ensureCodeScanningRule(first.ruleset, CODE_SCANNING_TOOLS);
  assert.equal(second.created, false);
  assert.deepEqual(second.added, []);
  assert.deepEqual(second.updated, []);

  // Drifted weaker thresholds on an existing CodeQL entry are upgraded in-place.
  const drifted = structuredClone(first.ruleset);
  drifted.rules.find((entry) => entry.type === "code_scanning").parameters.code_scanning_tools[0].alerts_threshold = "none";
  const repaired = ensureCodeScanningRule(drifted, CODE_SCANNING_TOOLS);
  assert.equal(repaired.created, false);
  assert.deepEqual(repaired.added, []);
  assert.deepEqual(repaired.updated, ["CodeQL"]);
  assert.deepEqual(
    repaired.ruleset.rules.find((entry) => entry.type === "code_scanning").parameters.code_scanning_tools,
    CODE_SCANNING_TOOLS,
  );

  assert.throws(() => ensureCodeScanningRule({}, CODE_SCANNING_TOOLS), /rules array/);
  assert.throws(() => ensureCodeScanningRule({ rules: [] }, []), /non-empty array/);
  assert.throws(() => ensureCodeScanningRule({ rules: [] }, [{ tool: "" }]), /code scanning tool entry/);
});

function extractWorkflowCheckRunContexts(workflowText) {
  const jobsStart = workflowText.indexOf("\njobs:");
  if (jobsStart === -1) return [];
  const jobsText = workflowText.slice(jobsStart + "\njobs:".length);
  const blocks = jobsText.split(/\n(?= {2}[a-zA-Z0-9_-]+:\n)/u).filter((block) => /^ {2}[a-zA-Z0-9_-]+:/u.test(block));
  const contexts = [];
  for (const block of blocks) {
    const idMatch = block.match(/^ {2}([a-zA-Z0-9_-]+):/u);
    const nameMatch = block.match(/^ {4}name:\s*(.+)$/mu);
    const usesMatch = block.match(/^ {4}uses:\s*(.+)$/mu);
    const label = nameMatch ? nameMatch[1].trim() : idMatch[1];
    if (usesMatch) {
      const callee = usesMatch[1].trim();
      if (callee.includes("osv-scanner-reusable.yml")) {
        contexts.push(`${label} / osv-scan`);
      } else {
        contexts.push(label);
      }
    } else {
      contexts.push(label);
    }
  }
  return contexts;
}

test("every required status check maps uniquely to exactly one workflow without pull_request paths filter or a known external app", () => {
  const workflowsDir = path.join(REPO_ROOT, ".github/workflows");
  const allWorkflowFiles = readdirSync(workflowsDir)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .map((file) => `.github/workflows/${file}`)
    .sort();
  const externalAppChecks = new Set(["SonarCloud Code Analysis"]);
  const contextOwners = new Map();
  const workflowHasPrPaths = new Map();

  for (const relativePath of allWorkflowFiles) {
    const text = readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
    const jobsIndex = text.indexOf("\njobs:");
    const onSection = jobsIndex === -1 ? text : text.slice(0, jobsIndex);
    const hasPullRequestPaths = /\bpull_request:\n(?: {4}[^\n]+\n)* {4}paths:/u.test(onSection);
    workflowHasPrPaths.set(relativePath, hasPullRequestPaths);
    const runsOnPullRequest = /\bpull_request:/u.test(onSection);
    if (!runsOnPullRequest) continue;

    for (const context of extractWorkflowCheckRunContexts(text)) {
      const owners = contextOwners.get(context) ?? [];
      owners.push(relativePath);
      contextOwners.set(context, owners);
    }
  }

  for (const context of REQUIRED_STATUS_CHECK_CONTEXTS) {
    if (externalAppChecks.has(context)) continue;
    const owners = contextOwners.get(context) ?? [];
    assert.equal(
      owners.length,
      1,
      `required check "${context}" must be emitted by exactly one pull_request workflow, found ${owners.length}: [${owners.join(", ")}]`,
    );
    assert.equal(
      workflowHasPrPaths.get(owners[0]),
      false,
      `${owners[0]} must not filter pull_request with paths: while owning required check "${context}"`,
    );
  }
  // data-ci.yml keeps pull_request.paths to avoid running 40-minute data shards on non-data PRs.
  assert.equal(workflowHasPrPaths.get(".github/workflows/data-ci.yml"), true);
});

test("assertTargetRulesetId guards against mutating unintended rulesets unless overridden", () => {
  assert.doesNotThrow(() => assertTargetRulesetId({ id: 17584352 }));
  assert.doesNotThrow(() => assertTargetRulesetId({ id: "17584352" }));
  assert.doesNotThrow(() => assertTargetRulesetId({ rules: [] }));
  assert.throws(
    () => assertTargetRulesetId({ id: 28628379 }),
    /Refusing to modify ruleset id 28628379; expected 17584352/,
  );
  assert.doesNotThrow(() => assertTargetRulesetId({ id: 28628379 }, "28628379"));
  assert.throws(() => assertTargetRulesetId(null), /ruleset must be an object/);
  assert.throws(() => assertTargetRulesetId([]), /ruleset must be an object/);
});
