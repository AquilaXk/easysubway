import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test, { afterEach } from "node:test";
import path from "node:path";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { CANONICAL_REVIEW_STATUS_VALUES, validateMapAttributionManifest } from "./check-map-attribution.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const script = path.join(root, "tools/ci/check-map-attribution.mjs");
const sandboxes = [];

afterEach(() => {
  for (const dir of sandboxes.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(name) {
  return JSON.parse(readFileSync(path.join(root, "tools/ci/fixtures", name), "utf8"));
}

test("지도 asset license 누락은 실패한다", () => {
  assert.deepEqual(validateMapAttributionManifest(fixture("map-attribution-missing-license.json")), [
    "busan: missing license block",
  ]);
});

test("지도 asset license boolean 타입 오류는 실패한다", () => {
  assert.ok(
    validateMapAttributionManifest(fixture("map-attribution-invalid-boolean.json")).includes(
      "busan: license.attributionRequired must be boolean",
    ),
  );
});

test("canonical self-drawn-confirmed manifest는 CLI 검증을 통과하고 누락 manifest는 fail closed한다", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hub-map-attr-"));
  sandboxes.push(dir);
  const manifestPath = path.join(dir, "manifest.json");
  writeFileSync(
    manifestPath,
    JSON.stringify({
      maps: [
        {
          id: "seoul",
          license: {
            name: "self-drawn",
            spdx: "LicenseRef-Self-Drawn",
            url: "internal:route-map/seoul.svg",
            source: "self-drawn schematic",
            source_page: "internal:route-map/seoul.svg",
            date: "2026-07-12",
            authors: ["owner"],
            changes: "compiled vec",
            attributionRequired: false,
            commercialUseAllowed: true,
            derivativeWorkAllowed: true,
            redistributionAllowed: true,
            reviewStatus: CANONICAL_REVIEW_STATUS_VALUES[0],
          },
        },
      ],
    }),
  );
  const ok = spawnSync(process.execPath, [script, "--manifest", manifestPath], { cwd: root, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /map attribution ok: 1 map/);

  const missing = spawnSync(process.execPath, [script, "--manifest", path.join(dir, "missing.json")], {
    cwd: root,
    encoding: "utf8",
  });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /manifest not found/);
});
