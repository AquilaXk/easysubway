import assert from "node:assert/strict";
import test from "node:test";

import {
  optionalNonNegativeIntCliArg,
  optionalPositiveIntCliArg,
  parseCliArgs,
  parseFlagMap,
  requireCliArg,
} from "./cli-args.mjs";

test("parseCliArgs parses string and boolean flags strictly", () => {
  const { values, positionals } = parseCliArgs(
    ["--manifest", "catalog/current.json", "--root", "/tmp/stage", "--dry-run"],
    {
      options: {
        manifest: { type: "string" },
        root: { type: "string" },
        "dry-run": { type: "boolean" },
      },
    },
  );
  assert.equal(values.manifest, "catalog/current.json");
  assert.equal(values.root, "/tmp/stage");
  assert.equal(values["dry-run"], true);
  assert.deepEqual(positionals, []);
  assert.equal(requireCliArg(values, "manifest"), "catalog/current.json");
});

test("parseCliArgs rejects unknown flags, unexpected positionals, duplicate flags, and missing/flag-like values", () => {
  const options = {
    manifest: { type: "string" },
    root: { type: "string" },
    "dry-run": { type: "boolean" },
  };

  assert.throws(
    () => parseCliArgs(["--unknown", "value"], { options }),
    /Unknown option '--unknown'/,
  );
  assert.throws(
    () => parseCliArgs(["positional"], { options }),
    /Unexpected argument 'positional'/,
  );
  assert.throws(
    () => parseCliArgs(["--manifest", "a.json", "--manifest", "b.json"], { options }),
    /duplicate argument: --manifest/,
  );
  assert.throws(
    () => parseCliArgs(["--dry-run", "--dry-run"], { options }),
    /duplicate argument: --dry-run/,
  );
  assert.throws(
    () => parseCliArgs(["--manifest"], { options }),
    /argument missing|requires an argument/,
  );
  assert.throws(
    () => parseCliArgs(["--manifest", "--root", "/tmp"], { options }),
    /ambiguous|invalid argument near --manifest/,
  );
  assert.throws(
    () => parseCliArgs(["--manifest=--root"], { options }),
    /invalid argument near --manifest/,
  );
  assert.throws(
    () => parseCliArgs(["--manifest", ""], { options }),
    /missing value for argument: --manifest/,
  );
  assert.throws(
    () => requireCliArg({}, "manifest"),
    /missing required argument: --manifest/,
  );
});

test("parseCliArgs allows multiple options and positionals when explicitly configured", () => {
  const { values, positionals } = parseCliArgs(
    ["--tag", "a", "--tag", "b", "input.json"],
    {
      options: {
        tag: { type: "string", multiple: true },
      },
      allowPositionals: true,
    },
  );
  assert.deepEqual(values.tag, ["a", "b"]);
  assert.deepEqual(positionals, ["input.json"]);
});

test("parseFlagMap and integer arg helpers validate strictly", () => {
  const map = parseFlagMap(
    ["--plan", "plan.json", "--root", "/tmp/work", "--dry-run"],
    { valueFlags: ["plan", "root"], booleanFlags: ["dry-run", "verify-only"] },
  );
  assert.equal(requireCliArg(map, "plan"), "plan.json");
  assert.equal(map.has("dry-run"), true);
  assert.equal(map.has("verify-only"), false);

  assert.equal(optionalPositiveIntCliArg(undefined, "--max"), null);
  assert.equal(optionalPositiveIntCliArg("19", "--max"), 19);
  assert.throws(() => optionalPositiveIntCliArg("0", "--max"), /positive integer/);
  assert.throws(() => optionalPositiveIntCliArg("-1", "--max"), /positive integer/);
  assert.throws(() => optionalPositiveIntCliArg("1.5", "--max"), /positive integer/);

  assert.equal(optionalNonNegativeIntCliArg(undefined, "--days", 30), 30);
  assert.equal(optionalNonNegativeIntCliArg("0", "--days", 30), 0);
  assert.throws(() => optionalNonNegativeIntCliArg("-1", "--days", 30), /non-negative integer/);
});
