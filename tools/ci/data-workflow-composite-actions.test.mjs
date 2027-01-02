import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath) => readFileSync(path.join(root, relativePath), "utf8");

test("scheduled-automation-health-read composite action preserves env exports and fail-closed read", () => {
  const action = read(".github/actions/scheduled-automation-health-read/action.yml");
  assert.match(action, /using: composite/u);
  assert.match(action, /set -euo pipefail/u);
  assert.match(action, /SCHEDULED_AUTOMATION_HEALTH_PREVIOUS=/u);
  assert.match(action, /SCHEDULED_AUTOMATION_HEALTH_STATE=/u);
  assert.match(action, /REVERIFICATION_STATE_INPUT=/u);
  assert.match(action, /REVERIFICATION_STATE_OUTPUT=/u);
  assert.match(action, /node tools\/ci\/scheduled-automation-health\.mjs read --workflow "\$\{WORKFLOW_NAME\}" --output "\$\{health_root\}\/previous\.json"/u);
  assert.doesNotMatch(action.slice(action.indexOf("run: |")), /\$\{\{/u, "must not interpolate GitHub expressions in shell run block");
});

test("scheduled-automation-health-finalize composite action preserves record, degradation warning, and pinned 30-day artifact upload", () => {
  const action = read(".github/actions/scheduled-automation-health-finalize/action.yml");
  assert.match(action, /using: composite/u);
  assert.match(action, /tools\/ci\/scheduled-automation-health\.mjs record/u);
  assert.match(action, /::warning title=Scheduled automation degraded::/u);
  assert.match(action, /if: \$\{\{ steps\.health\.outputs\.notify == 'true' \}\}/u);
  assert.match(action, /if: \$\{\{ always\(\) && steps\.health\.outcome == 'success' \}\}/u);
  assert.match(action, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/u);
  assert.match(action, /name: scheduled-automation-state-\$\{\{ github\.run_id \}\}/u);
  assert.match(action, /path: \$\{\{ runner\.temp \}\}\/scheduled-automation-health\/state\.json/u);
  assert.match(action, /if-no-files-found: error/u);
  assert.match(action, /retention-days: 30/u);
});

test("source-fetch-telemetry composite actions preserve empty jsonl init, continue-on-error summary, and pinned artifact upload", () => {
  const initAction = read(".github/actions/source-fetch-telemetry-init/action.yml");
  assert.match(initAction, /: > "\$\{RUNNER_TEMP\}\/source-fetch-telemetry\.jsonl"/u);
  assert.match(initAction, /SOURCE_FETCH_TELEMETRY_PATH=\$\{RUNNER_TEMP\}\/source-fetch-telemetry\.jsonl" >> "\$\{GITHUB_ENV\}"/u);

  const finalizeAction = read(".github/actions/source-fetch-telemetry-finalize/action.yml");
  assert.match(finalizeAction, /continue-on-error: true/u);
  assert.match(finalizeAction, /node tools\/ci\/summarize-source-fetch-telemetry\.mjs --input "\$\{SOURCE_FETCH_TELEMETRY_PATH:-\}" >> "\$\{GITHUB_STEP_SUMMARY\}"/u);
  assert.match(finalizeAction, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9/u);
  assert.match(finalizeAction, /path: \$\{\{ runner\.temp \}\}\/source-fetch-telemetry\.jsonl/u);
  assert.match(finalizeAction, /if-no-files-found: error/u);
});

test("data/source workflows keep all existing files intact while delegating shared boilerplate to composite actions", () => {
  for (const [workflowFile, expectedActions] of [
    ["nationwide-candidate-refresh.yml", ["./.github/actions/scheduled-automation-health-read", "./.github/actions/scheduled-automation-health-finalize"]],
    ["retained-gwangju-timetable-refresh.yml", ["./.github/actions/scheduled-automation-health-read", "./.github/actions/scheduled-automation-health-finalize", "./.github/actions/source-fetch-telemetry-init", "./.github/actions/source-fetch-telemetry-finalize"]],
    ["source-reverification.yml", ["./.github/actions/scheduled-automation-health-read", "./.github/actions/scheduled-automation-health-finalize", "./.github/actions/source-fetch-telemetry-init", "./.github/actions/source-fetch-telemetry-finalize"]],
    ["public-api-coverage-reaudit.yml", ["./.github/actions/source-fetch-telemetry-init", "./.github/actions/source-fetch-telemetry-finalize"]],
    ["datapack-expiry-alert.yml", ["./.github/actions/setup-node-pinned"]],
    ["datapack-promotion.yml", ["./.github/actions/setup-node-pinned"]],
  ]) {
    const text = read(`.github/workflows/${workflowFile}`);
    for (const actionRef of expectedActions) {
      assert.ok(text.includes(`uses: ${actionRef}`), `${workflowFile} must use ${actionRef}`);
    }
  }
});
