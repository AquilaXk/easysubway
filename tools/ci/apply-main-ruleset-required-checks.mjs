#!/usr/bin/env node
// Compute the main branch ruleset payload whose required_status_checks are in
// line with the CI jobs that must gate merges (issue #1685). This is a pure
// transform — it does NOT call the GitHub API itself; the owner runs the gh
// get/put around it, keeping the irreversible governance change explicit and
// out of any spawned process.
//
// Usage (owner-run):
//   gh api repos/AquilaXk/easysubway/rulesets/17584352 > current.json
//   node tools/ci/apply-main-ruleset-required-checks.mjs \
//     --input current.json --output updated.json --backup ruleset-backup.json
//   # review updated.json, then apply:
//   gh api -X PUT repos/AquilaXk/easysubway/rulesets/17584352 --input updated.json
import { isMainModule } from "../lib/is-main-module.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { argValue } from "../release/summary-validation-utils.mjs";

export const MAIN_RULESET_ID = "17584352";

// Repository Admin role ID in GitHub Rulesets bypass_actors API (protocol constant).
export const REPOSITORY_ADMIN_ROLE_ID = 5;

// 1:1 with the monorepo CI workflow job `name:` values that run on both
// pull_request and push without top-level pull_request.paths filters
// (ci.yml, backend-ci.yml, mobile-ci.yml, platform-ci.yml).
// - "PR Title" is excluded: ci.yml gates it to pull_request only (never runs on main push).
// - "Data contracts" (data-ci.yml) is excluded while data-ci.yml retains top-level
//   pull_request.paths (requiring it would stall non-data PRs; push to main always runs it).
export const REQUIRED_STATUS_CHECK_CONTEXTS = [
  "Changes",
  "Repository CI",
  "Admin QA Gates",
  "Backend CI",
  "Mobile CI",
  "Android CI",
  "Platform CI",
  "Release Gate Consistency",
];

// Returns a new ruleset object whose required_status_checks rule contains every
// context in `contexts`, plus the list of contexts that were added and whether
// the rule itself had to be created. Existing contexts, other rules, and the
// strict policy flag are preserved.
export function ensureRequiredChecks(ruleset, contexts, { createIfMissing = true, strict = true } = {}) {
  if (!ruleset || typeof ruleset !== "object" || !Array.isArray(ruleset.rules)) {
    throw new Error("ruleset must include a rules array");
  }
  const next = structuredClone(ruleset);
  let rule = next.rules.find((entry) => entry?.type === "required_status_checks");
  let created = false;
  if (!rule) {
    if (!createIfMissing) {
      throw new Error("ruleset has no required_status_checks rule");
    }
    rule = {
      type: "required_status_checks",
      parameters: {
        strict_required_status_checks_policy: strict,
        do_not_enforce_on_create: false,
        required_status_checks: [],
      },
    };
    next.rules.push(rule);
    created = true;
  }
  if (!rule.parameters || typeof rule.parameters !== "object") {
    rule.parameters = {
      strict_required_status_checks_policy: strict,
      do_not_enforce_on_create: false,
      required_status_checks: [],
    };
  }
  const existing = rule.parameters.required_status_checks ?? [];
  const present = new Set(existing.map((check) => check.context));
  const added = [];
  for (const context of contexts) {
    if (!present.has(context)) {
      existing.push({ context });
      added.push(context);
    }
  }
  rule.parameters.required_status_checks = existing;
  return { ruleset: next, added, created };
}

// Ensures Repository Admin bypass_actors entry exists when solo direct push to
// main must stay open while external contributor PRs remain gated by required checks.
export function ensureRepositoryAdminBypass(ruleset) {
  if (!ruleset || typeof ruleset !== "object") {
    throw new Error("ruleset must be an object");
  }
  const next = structuredClone(ruleset);
  const actors = Array.isArray(next.bypass_actors) ? next.bypass_actors : [];
  const hasAdminBypass = actors.some(
    (actor) => actor?.actor_type === "RepositoryRole"
      && actor?.actor_id === REPOSITORY_ADMIN_ROLE_ID
      && actor?.bypass_mode === "always",
  );
  if (!hasAdminBypass) {
    actors.push({
      actor_id: REPOSITORY_ADMIN_ROLE_ID,
      actor_type: "RepositoryRole",
      bypass_mode: "always",
    });
  }
  next.bypass_actors = actors;
  return { ruleset: next, addedAdminBypass: !hasAdminBypass };
}

// The GitHub PUT rejects the read-only envelope fields returned by GET.
export function toWritableRuleset(ruleset) {
  const { name, target, enforcement, bypass_actors, conditions, rules } = ruleset;
  return { name, target, enforcement, bypass_actors, conditions, rules };
}

function main() {
  const args = process.argv.slice(2);
  const inputPath = argValue(args, "--input");
  if (!inputPath) {
    throw new Error("--input <ruleset-json> is required (gh api repos/.../rulesets/17584352 > current.json)");
  }
  const outputPath = argValue(args, "--output");
  const backupPath = argValue(args, "--backup");
  const allowAdminBypass = args.includes("--allow-admin-bypass");

  const current = JSON.parse(readFileSync(inputPath, "utf8"));
  if (backupPath) {
    writeFileSync(backupPath, `${JSON.stringify(current, null, 2)}\n`);
    console.error(`backup written: ${backupPath}`);
  }

  let { ruleset, added, created } = ensureRequiredChecks(current, REQUIRED_STATUS_CHECK_CONTEXTS);
  if (allowAdminBypass) {
    const bypass = ensureRepositoryAdminBypass(ruleset);
    ruleset = bypass.ruleset;
    if (bypass.addedAdminBypass) {
      console.error("bypass_actors updated: RepositoryRole(5) always bypass added");
    }
  }
  if (created) {
    console.error("required_status_checks rule created");
  }
  if (added.length === 0) {
    console.error("required_status_checks already up to date; nothing to add");
  } else {
    console.error(`contexts to add: ${added.join(", ")}`);
  }

  const payload = `${JSON.stringify(toWritableRuleset(ruleset), null, 2)}\n`;
  if (outputPath) {
    writeFileSync(outputPath, payload);
    console.error(`updated ruleset written: ${outputPath} (review, then gh api -X PUT --input ${outputPath})`);
  } else {
    process.stdout.write(payload);
  }
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
