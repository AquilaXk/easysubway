import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  BASEMAP_VEC_BUDGET_METRICS,
  verifyBasemapVecBudget,
} from "./measure-basemap-vec.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const BASEMAP_DIR = path.join(REPO_ROOT, "apps/mobile/assets/datapacks/metro_map_pack/basemap");
const BUDGET_PATH = path.join(import.meta.dirname, "basemap-vec-budget.json");

test("shipped basemap .vec assets satisfy zero-slack basemap-vec-budget.json ratchet", () => {
  const budget = JSON.parse(readFileSync(BUDGET_PATH, "utf8"));
  assert.deepEqual(budget.metrics, [...BASEMAP_VEC_BUDGET_METRICS]);
  const result = verifyBasemapVecBudget({ basemapDir: BASEMAP_DIR, budget });
  assert.equal(result.fileCount, 82);
  assert.equal(result.ok, true, result.violations.join("\n"));
});

test("verifyBasemapVecBudget fails closed on budget regression, ratchet slack, or file set drift", () => {
  const measured = new Map([
    [
      "sample.vec",
      {
        bytes: 1000,
        commands: { drawPath: 10 },
        maxZoomWindowDraws: 4,
        maxZoomWindowPoints: 50,
      },
    ],
  ]);
  const exactBudget = {
    schemaVersion: 1,
    artifactKind: "route-map-basemap-vec-budget",
    ratchetPolicy: "zero-slack-exact-match",
    metrics: [...BASEMAP_VEC_BUDGET_METRICS],
    files: {
      "sample.vec": { bytes: 1000, drawPath: 10, maxZoomWindowDraws: 4, maxZoomWindowPoints: 50 },
    },
  };
  assert.equal(verifyBasemapVecBudget({ budget: exactBudget, measures: measured }).ok, true);

  for (const metric of BASEMAP_VEC_BUDGET_METRICS) {
    const regressed = structuredClone(exactBudget);
    regressed.files["sample.vec"][metric] -= 1;
    const regressedResult = verifyBasemapVecBudget({ budget: regressed, measures: measured });
    assert.equal(regressedResult.ok, false, `${metric} regression must fail`);
    assert.match(regressedResult.violations[0], new RegExp(`sample\\.vec\\.${metric}: exceeded budget`));

    const slack = structuredClone(exactBudget);
    slack.files["sample.vec"][metric] += 1;
    const slackResult = verifyBasemapVecBudget({ budget: slack, measures: measured });
    assert.equal(slackResult.ok, false, `${metric} slack must fail zero-slack ratchet`);
    assert.match(slackResult.violations[0], new RegExp(`sample\\.vec\\.${metric}: ratchet slack`));
  }

  const missingFile = structuredClone(exactBudget);
  missingFile.files["ghost.vec"] = { bytes: 10, drawPath: 1, maxZoomWindowDraws: 1, maxZoomWindowPoints: 3 };
  const missingResult = verifyBasemapVecBudget({ budget: missingFile, measures: measured });
  assert.equal(missingResult.ok, false);
  assert.match(missingResult.violations[0], /ghost\.vec: budgeted \.vec file does not exist/);

  const unbudgeted = new Map([
    ...measured,
    ["extra.vec", { bytes: 10, commands: { drawPath: 1 }, maxZoomWindowDraws: 1, maxZoomWindowPoints: 3 }],
  ]);
  const extraResult = verifyBasemapVecBudget({ budget: exactBudget, measures: unbudgeted });
  assert.equal(extraResult.ok, false);
  assert.match(extraResult.violations[0], /extra\.vec: missing from basemap-vec-budget\.json/);
});
