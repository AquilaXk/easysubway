import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkOpenApiCompatLocal,
  diffOpenApiBreaking,
  isOpenApiContractSpec,
  parseOpenApiYaml,
  runCli,
} from "./openapi-compat-local-guard.mjs";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const BASE_SPEC = `openapi: 3.0.3
info:
  title: Fixture
  version: 1.0.0
paths:
  /api/v3/journeys/profile:
    post:
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/ProfileReq"
      responses:
        "200":
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/ProfileSuccess"
components:
  schemas:
    ProfileReq:
      type: object
      additionalProperties: false
      required: [origin]
      properties:
        origin:
          type: string
        mode:
          type: string
          enum: [FAST, SAFE]
    ProfileSuccess:
      oneOf:
        - $ref: "#/components/schemas/LastConnectionSuccess"
    LastConnectionSuccess:
      type: object
      additionalProperties: false
      required: [serviceDays, summary]
      properties:
        serviceDays:
          type: array
          items:
            $ref: "#/components/schemas/ServiceDayIdentity"
        summary:
          $ref: "#/components/schemas/LastConnectionSummary"
    ServiceDayIdentity:
      type: object
      additionalProperties: false
      required: [serviceDate, serviceDayCutoff]
      properties:
        serviceDate:
          type: string
        serviceDayCutoff:
          type: string
    LastConnectionSummary:
      type: object
      additionalProperties: false
      required: [kind, lastConnectionJourneyId]
      properties:
        kind:
          type: string
          enum: [LAST_CONNECTION]
        lastConnectionJourneyId:
          type: string
`;

test("parseOpenApiYaml parses every tracked contract OpenAPI spec in contracts/api", () => {
  const apiDir = path.join(REPO_ROOT, "contracts/api");
  const specs = readdirSync(apiDir).filter((name) => name.endsWith(".openapi.yaml")).sort();
  assert.ok(specs.length >= 5);
  for (const name of specs) {
    const content = readFileSync(path.join(apiDir, name), "utf8");
    const parsed = parseOpenApiYaml(content);
    assert.equal(typeof parsed.openapi, "string", `${name} must declare openapi version`);
    assert.ok(parsed.paths && Object.keys(parsed.paths).length > 0, `${name} must have paths`);
    if (parsed.components) {
      assert.ok(parsed.components.schemas, `${name} components must have schemas`);
    }
    assert.deepEqual(diffOpenApiBreaking(content, content, { specPath: name }), []);
  }
});

test("parseOpenApiYaml fails closed on oversized, empty, BOM, NUL, tab-indented, and overly nested inputs", () => {
  assert.throws(() => parseOpenApiYaml(""), /byte size out of bounds/);
  assert.throws(() => parseOpenApiYaml(`\uFEFFopenapi: 3.0.3\n`), /forbidden NUL or BOM/);
  assert.throws(() => parseOpenApiYaml(`openapi: 3.0.3\0\n`), /forbidden NUL or BOM/);
  assert.throws(() => parseOpenApiYaml(`openapi: 3.0.3\npaths:\n\t/a: {}\n`), /tab indentation/);
  const deep = Array.from({ length: 60 }, (_, i) => `${"  ".repeat(i)}a${i}:`).join("\n") + "\n";
  assert.throws(() => parseOpenApiYaml(deep), /nesting depth exceeded/);
});

test("diffOpenApiBreaking catches optional properties added to closed additionalProperties:false response schemas", () => {
  const headSpec = BASE_SPEC.replace(
    `        serviceDayCutoff:\n          type: string`,
    `        serviceDayCutoff:\n          type: string\n        scheduleBasis:\n          type: string`,
  ).replace(
    `        lastConnectionJourneyId:\n          type: string`,
    `        lastConnectionJourneyId:\n          type: string\n        warningTier:\n          type: string\n        scheduleBasis:\n          type: string`,
  );
  const findings = diffOpenApiBreaking(BASE_SPEC, headSpec, { specPath: "contracts/api/journey-v3.openapi.yaml" });
  assert.equal(findings.length, 3);
  assert.deepEqual(
    findings.map((item) => [item.rule, item.schema, item.property]),
    [
      ["response-optional-property-added", "LastConnectionSummary", "scheduleBasis"],
      ["response-optional-property-added", "LastConnectionSummary", "warningTier"],
      ["response-optional-property-added", "ServiceDayIdentity", "scheduleBasis"],
    ],
  );
});

test("diffOpenApiBreaking catches removed paths, widened additionalProperties, and breaking request changes while allowing optional request properties", () => {
  const optionalReqAdded = BASE_SPEC.replace(
    `        mode:\n          type: string\n          enum: [FAST, SAFE]`,
    `        mode:\n          type: string\n          enum: [FAST, SAFE]\n        extraFilter:\n          type: boolean`,
  );
  assert.deepEqual(diffOpenApiBreaking(BASE_SPEC, optionalReqAdded), []);

  const requiredReqAdded = BASE_SPEC.replace(
    `      required: [origin]`,
    `      required: [origin, extraFilter]`,
  ).replace(
    `        mode:\n          type: string\n          enum: [FAST, SAFE]`,
    `        mode:\n          type: string\n          enum: [FAST, SAFE]\n        extraFilter:\n          type: boolean`,
  );
  const reqFindings = diffOpenApiBreaking(BASE_SPEC, requiredReqAdded);
  assert.equal(reqFindings.length, 1);
  assert.equal(reqFindings[0].rule, "request-required-property-added");

  const widenedResponse = BASE_SPEC.replace(
    `    ServiceDayIdentity:\n      type: object\n      additionalProperties: false`,
    `    ServiceDayIdentity:\n      type: object\n      additionalProperties: true`,
  );
  const widenFindings = diffOpenApiBreaking(BASE_SPEC, widenedResponse);
  assert.equal(widenFindings.length, 1);
  assert.equal(widenFindings[0].rule, "response-property-additional-properties-widened");
});

test("checkOpenApiCompatLocal integrates with git refs and fails closed on breaking edits", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "openapi-compat-local-guard-"));
  const git = (args) =>
    execFileSync("/usr/bin/git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
  try {
    git(["init", "-b", "main"]);
    mkdirSync(path.join(dir, "contracts/api"), { recursive: true });
    const specFile = path.join(dir, "contracts/api/journey-v3.openapi.yaml");
    writeFileSync(specFile, BASE_SPEC);
    git(["add", "contracts/api/journey-v3.openapi.yaml"]);
    git(["commit", "-m", "chore: base spec"]);
    const baseSha = git(["rev-parse", "HEAD"]).trim();

    assert.equal(isOpenApiContractSpec("contracts/api/journey-v3.openapi.yaml"), true);
    assert.equal(isOpenApiContractSpec("contracts/api/journey-v3-error-catalog.json"), false);

    // No diff -> pass
    const clean = checkOpenApiCompatLocal({ repositoryRoot: dir, baseRef: baseSha });
    assert.equal(clean.ok, true);
    assert.equal(runCli(["--base", baseSha], { repositoryRoot: dir }), 0);

    // Breaking optional property addition on closed response -> fail
    writeFileSync(
      specFile,
      BASE_SPEC.replace(
        `        serviceDayCutoff:\n          type: string`,
        `        serviceDayCutoff:\n          type: string\n        scheduleBasis:\n          type: string`,
      ),
    );
    const broken = checkOpenApiCompatLocal({ repositoryRoot: dir, baseRef: baseSha });
    assert.equal(broken.ok, false);
    assert.match(broken.detail, /response-optional-property-added/);
    assert.match(broken.detail, /ServiceDayIdentity\.scheduleBasis/);
    assert.equal(runCli(["--base", baseSha], { repositoryRoot: dir }), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
