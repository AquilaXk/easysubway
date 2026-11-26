import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const prelaunchGates = readFileSync(new URL("../../.github/workflows/datapack-prelaunch-gates.yml", import.meta.url), "utf8");

test("datapack-prelaunch-gates.yml은 backend 테스트에 contract bundle을 주입한다", () => {
  assert.match(
    prelaunchGates,
    /EASYSUBWAY_CONTRACTS_BUNDLE:\s*\$\{\{ github\.workspace \}\}\/contracts\/bundles\/backend-contracts-v1\.0\.0\.json[\s\S]*backend\/gradlew -p backend test/,
  );
});
