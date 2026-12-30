import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";

import { buildSourceIsolationReport } from "./build-source-isolation-report.mjs";

const root = path.resolve(import.meta.dirname, "../..");

test("유예 기간 안이면 ACTIVE, 지나면 EXPIRED로 격리 상태를 보고한다", async () => {
  const active = await buildSourceIsolationReport({ cwd: root, now: new Date("2026-12-27T00:00:00.000Z") });
  assert.equal(active.artifactKind, "source-isolation-report");
  assert.equal(active.readOnly, true);
  assert.equal(active.grace.state, "ACTIVE");
  assert.equal(active.grace.activeIsolation.incidentId, "itx-tago-major-stop-omission-20261226");
  assert.deepEqual(active.expiredSources.map(({ sourceId }) => sourceId), ["itx-cheongchun-source-timetable"]);

  const expired = await buildSourceIsolationReport({ cwd: root, now: new Date("2026-12-30T00:00:00.000Z") });
  assert.equal(expired.grace.state, "EXPIRED");
  assert.equal(expired.blockingPoints[0].consumer, "itx-cheongchun-coverage-contract");
  assert.equal(expired.blockingPoints[0].claimGate.supportClaimAllowed, false);
  assert.match(expired.ledger.sha256, /^[0-9a-f]{64}$/u);
  assert.ok(expired.warnings.firing.some(({ sourceId }) => sourceId === "itx-cheongchun-source-timetable"));
});
