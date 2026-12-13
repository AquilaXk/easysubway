import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  CODE_SCANNING_TOOLS,
  MAIN_RULESET_ID,
  REPOSITORY_ADMIN_ROLE_ID,
  REQUIRED_STATUS_CHECK_CONTEXTS,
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

test("adds only the missing contexts and reports them", () => {
  const { ruleset, added, created } = ensureRequiredChecks(baselineRuleset(), REQUIRED_STATUS_CHECK_CONTEXTS);
  assert.equal(created, false);
  assert.deepEqual(added, [
    "Admin QA Gates",
    "Platform CI",
    "Release Gate Consistency",
    "Dependency Vulnerability Scan / osv-scan",
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  const rule = ruleset.rules.find((entry) => entry.type === "required_status_checks");
  const contexts = rule.parameters.required_status_checks.map((check) => check.context);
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
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  assert.deepEqual(new Set(contexts), new Set(REQUIRED_STATUS_CHECK_CONTEXTS));
  // Strict policy and other rules are preserved.
  assert.equal(rule.parameters.strict_required_status_checks_policy, true);
  assert.ok(ruleset.rules.some((entry) => entry.type === "deletion"));
});

test("is idempotent once all contexts are present", () => {
  const once = ensureRequiredChecks(baselineRuleset(), REQUIRED_STATUS_CHECK_CONTEXTS).ruleset;
  const { added, created } = ensureRequiredChecks(once, REQUIRED_STATUS_CHECK_CONTEXTS);
  assert.equal(created, false);
  assert.deepEqual(added, []);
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
  const { ruleset, added } = ensureRequiredChecks({ rules: [] }, ["Changes", "Changes", "Repository CI"]);
  const rule = ruleset.rules.find((entry) => entry.type === "required_status_checks");
  assert.deepEqual(rule.parameters.required_status_checks, [{ context: "Changes" }, { context: "Repository CI" }]);
  assert.deepEqual(added, ["Changes", "Repository CI"]);
  assert.throws(() => ensureRequiredChecks([], REQUIRED_STATUS_CHECK_CONTEXTS), /rules array/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, "Changes"), /contexts must be an array/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, [""]), /non-empty string/);
  assert.throws(() => ensureRequiredChecks({ rules: [] }, [" Changes "]), /non-empty string/);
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

test("targets the documented main ruleset id and the twelve cross-event monorepo gate contexts", () => {
  assert.equal(MAIN_RULESET_ID, "17584352");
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
    "SonarCloud Code Analysis",
    "Security Scan / Trivy",
    "Security Scan / Semgrep",
  ]);
  assert.equal(REQUIRED_STATUS_CHECK_CONTEXTS.includes("PR Title"), false);
  assert.equal(REQUIRED_STATUS_CHECK_CONTEXTS.includes("Data contracts"), false);
  assert.deepEqual(CODE_SCANNING_TOOLS, [
    { tool: "CodeQL", alerts_threshold: "errors", security_alerts_threshold: "high_or_higher" },
  ]);
});

test("ensureCodeScanningRule adds CodeQL native code_scanning rule idempotently and fails closed on invalid input", () => {
  const input = baselineRuleset();
  const first = ensureCodeScanningRule(input, CODE_SCANNING_TOOLS);
  assert.equal(first.created, true);
  assert.deepEqual(first.added, ["CodeQL"]);
  assert.equal(input.rules.some((entry) => entry.type === "code_scanning"), false);
  const rule = first.ruleset.rules.find((entry) => entry.type === "code_scanning");
  assert.deepEqual(rule.parameters.code_scanning_tools, CODE_SCANNING_TOOLS);

  const second = ensureCodeScanningRule(first.ruleset, CODE_SCANNING_TOOLS);
  assert.equal(second.created, false);
  assert.deepEqual(second.added, []);

  assert.throws(() => ensureCodeScanningRule({}, CODE_SCANNING_TOOLS), /rules array/);
  assert.throws(() => ensureCodeScanningRule({ rules: [] }, []), /non-empty array/);
  assert.throws(() => ensureCodeScanningRule({ rules: [] }, [{ tool: "" }]), /code scanning tool entry/);
});

test("every required status check maps to a workflow without top-level pull_request paths filter or a known external app", () => {
  const workflowFiles = [
    ".github/workflows/ci.yml",
    ".github/workflows/backend-ci.yml",
    ".github/workflows/mobile-ci.yml",
    ".github/workflows/platform-ci.yml",
    ".github/workflows/security-scan.yml",
  ];
  const externalAppChecks = new Set(["SonarCloud Code Analysis"]);
  const jobToWorkflow = new Map();
  for (const relativePath of workflowFiles) {
    const text = readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
    const onSection = text.slice(0, text.indexOf("\njobs:"));
    const hasPullRequestPaths = /\bpull_request:\n(?: {4}[^\n]+\n)* {4}paths:/u.test(onSection);
    assert.equal(hasPullRequestPaths, false, `${relativePath} must not filter pull_request with paths: while owning required checks`);
    for (const match of text.matchAll(/^ {4}name:\s*(.+)$/gmu)) {
      jobToWorkflow.set(match[1].trim(), relativePath);
    }
  }
  for (const context of REQUIRED_STATUS_CHECK_CONTEXTS) {
    if (externalAppChecks.has(context)) continue;
    assert.ok(jobToWorkflow.has(context), `required check ${context} must match an actual workflow job name`);
  }
  // data-ci.yml keeps pull_request.paths to avoid running 40-minute data shards on non-data PRs.
  const dataCi = readFileSync(path.join(REPO_ROOT, ".github/workflows/data-ci.yml"), "utf8");
  const dataOnSection = dataCi.slice(0, dataCi.indexOf("\njobs:"));
  assert.equal(/\bpull_request:\n(?: {4}[^\n]+\n)* {4}paths:/u.test(dataOnSection), true);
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
