import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const composite = read("../../.github/actions/home-minio-relay/action.yml");
const relay = read("../../tools/ops/home-minio-tailnet-relay.py");

test("the relay composite starts the script from REMOTE_DIR so the fixed port file lands beside it", () => {
  const rmIndex = composite.indexOf('rm -f "${REMOTE_DIR}/port"');
  const cdIndex = composite.indexOf('cd "${REMOTE_DIR}"');
  const startIndex = composite.indexOf('nohup timeout 7200 python3 "${REMOTE_DIR}/relay.py"');
  assert.notEqual(rmIndex, -1, "composite must clear the stale port file");
  assert.notEqual(cdIndex, -1, "composite must cd into REMOTE_DIR before starting the relay");
  assert.notEqual(startIndex, -1, "composite must start the relay script");
  assert.ok(rmIndex < cdIndex && cdIndex < startIndex, "cd REMOTE_DIR must run after clearing the port file and before starting the relay");
  assert.doesNotMatch(composite, /--port-file/u);
});

test("the relay script writes the fixed port file in its working directory without a path argument", () => {
  assert.match(relay, /^ {4}port_file = Path\("port"\)$/m);
  assert.match(relay, /^ {4}tmp = port_file\.with_suffix\("\.tmp"\)$/m);
  assert.match(relay, /^ {4}tmp\.replace\(port_file\)$/m);
  assert.doesNotMatch(relay, /--port-file/u);
  assert.doesNotMatch(relay, /args\.port_file/u);
});
