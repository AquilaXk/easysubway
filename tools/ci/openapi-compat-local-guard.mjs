#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { codepointCompare } from "../lib/codepoint-compare.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const GIT_EXECUTABLE = "/usr/bin/git";
const OPENAPI_PREFIX = "contracts/api/";
const OPENAPI_SUFFIX = ".openapi.yaml";
const MAX_YAML_BYTES = 4 * 1024 * 1024;
const MAX_YAML_LINES = 60_000;
const MAX_NESTING_DEPTH = 48;
const MAX_SCHEMA_VISITS = 8_192;
const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);

function runGit(repositoryRoot, args) {
  try {
    return {
      ok: true,
      stdout: execFileSync(GIT_EXECUTABLE, args, {
        cwd: repositoryRoot,
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
        stdio: ["ignore", "pipe", "pipe"],
      }),
    };
  } catch (error) {
    return {
      ok: false,
      stdout: typeof error.stdout === "string" ? error.stdout : "",
      stderr: typeof error.stderr === "string" ? error.stderr : String(error.message ?? ""),
    };
  }
}

function linesOf(output) {
  return output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function isOpenApiContractSpec(relPath) {
  const normalized = String(relPath ?? "").replaceAll("\\", "/");
  return normalized.startsWith(OPENAPI_PREFIX) && normalized.endsWith(OPENAPI_SUFFIX);
}

function stripInlineComment(raw) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "\\" && inDouble) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/u.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function parseScalar(rawText) {
  const raw = stripInlineComment(rawText).trim();
  if (raw === "" || raw === "null" || raw === "~") return null;
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(raw)) return Number(raw);
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return raw.slice(1, -1).replaceAll("''", "'");
  }
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const inner = raw.slice(1, -1).trim();
    if (inner === "") return [];
    const items = [];
    let current = "";
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === "\\" && inDouble) {
        current += ch + (inner[i + 1] ?? "");
        i += 1;
        continue;
      }
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      if (ch === "," && !inSingle && !inDouble) {
        items.push(parseScalar(current));
        current = "";
      } else {
        current += ch;
      }
    }
    items.push(parseScalar(current));
    return items;
  }
  if (raw === "{}") return {};
  return raw;
}

function splitKeyValue(body) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "\\" && inDouble) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble) {
      const next = body[i + 1];
      if (next === undefined || next === " " || next === "\t") {
        const rawKey = body.slice(0, i).trim();
        const key = String(parseScalar(rawKey));
        const rest = body.slice(i + 1).trim();
        return { key, rest };
      }
    }
  }
  return null;
}

export function parseOpenApiYaml(yamlText) {
  if (typeof yamlText !== "string") {
    throw new Error("OpenAPI YAML input must be a string");
  }
  const bytes = Buffer.byteLength(yamlText, "utf8");
  if (bytes === 0 || bytes > MAX_YAML_BYTES) {
    throw new Error(`OpenAPI YAML byte size out of bounds (${bytes} bytes, max ${MAX_YAML_BYTES})`);
  }
  if (yamlText.includes("\0") || yamlText.startsWith("\uFEFF")) {
    throw new Error("OpenAPI YAML contains forbidden NUL or BOM bytes");
  }
  const rawLines = yamlText.split(/\r?\n/u);
  if (rawLines.length > MAX_YAML_LINES) {
    throw new Error(`OpenAPI YAML line count exceeds bound (${rawLines.length} > ${MAX_YAML_LINES})`);
  }

  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    if (/^[ \t]*\t/u.test(line)) {
      throw new Error(`OpenAPI YAML line ${i + 1} uses tab indentation`);
    }
    const indent = line.match(/^ */u)[0].length;
    lines.push({ indent, body: line.slice(indent), lineNumber: i + 1 });
  }

  let cursor = 0;

  function skipBlockScalar(parentIndent) {
    const chunks = [];
    while (cursor < lines.length && lines[cursor].indent > parentIndent) {
      chunks.push(lines[cursor].body);
      cursor += 1;
    }
    return chunks.join("\n");
  }

  function parseNode(expectedIndent, depth) {
    if (depth > MAX_NESTING_DEPTH) {
      throw new Error(`OpenAPI YAML nesting depth exceeded ${MAX_NESTING_DEPTH}`);
    }
    if (cursor >= lines.length) return null;
    const first = lines[cursor];
    if (first.indent !== expectedIndent) {
      throw new Error(`OpenAPI YAML unexpected indentation at line ${first.lineNumber}`);
    }
    if (first.body === "-" || first.body.startsWith("- ")) {
      const list = [];
      while (cursor < lines.length && lines[cursor].indent === expectedIndent) {
        const current = lines[cursor];
        if (!(current.body === "-" || current.body.startsWith("- "))) break;
        const afterDash = current.body.slice(1).trim();
        cursor += 1;
        if (afterDash === "") {
          if (cursor < lines.length && lines[cursor].indent > expectedIndent) {
            list.push(parseNode(lines[cursor].indent, depth + 1));
          } else {
            list.push(null);
          }
          continue;
        }
        const kv = splitKeyValue(afterDash);
        if (kv) {
          const itemIndent = expectedIndent + 2;
          const obj = {};
          if (kv.rest === "" || /^[>|][-+]?$/u.test(kv.rest)) {
            if (/^[>|][-+]?$/u.test(kv.rest)) {
              obj[kv.key] = skipBlockScalar(itemIndent);
            } else if (cursor < lines.length && lines[cursor].indent > itemIndent) {
              obj[kv.key] = parseNode(lines[cursor].indent, depth + 1);
            } else {
              obj[kv.key] = null;
            }
          } else {
            obj[kv.key] = parseScalar(kv.rest);
          }
          while (cursor < lines.length && lines[cursor].indent === itemIndent) {
            const nextKv = splitKeyValue(lines[cursor].body);
            if (!nextKv) break;
            cursor += 1;
            if (/^[>|][-+]?$/u.test(nextKv.rest)) {
              obj[nextKv.key] = skipBlockScalar(itemIndent);
            } else if (nextKv.rest === "") {
              obj[nextKv.key] =
                cursor < lines.length && lines[cursor].indent > itemIndent
                  ? parseNode(lines[cursor].indent, depth + 1)
                  : null;
            } else {
              obj[nextKv.key] = parseScalar(nextKv.rest);
            }
          }
          list.push(obj);
        } else {
          list.push(parseScalar(afterDash));
        }
      }
      return list;
    }

    const map = Object.create(null);
    while (cursor < lines.length && lines[cursor].indent === expectedIndent) {
      const current = lines[cursor];
      if (current.body === "-" || current.body.startsWith("- ")) break;
      const kv = splitKeyValue(current.body);
      if (!kv) {
        throw new Error(`OpenAPI YAML malformed mapping entry at line ${current.lineNumber}`);
      }
      cursor += 1;
      if (/^[>|][-+]?$/u.test(kv.rest)) {
        map[kv.key] = skipBlockScalar(expectedIndent);
      } else if (kv.rest === "") {
        if (cursor < lines.length && lines[cursor].indent > expectedIndent) {
          map[kv.key] = parseNode(lines[cursor].indent, depth + 1);
        } else {
          map[kv.key] = null;
        }
      } else {
        map[kv.key] = parseScalar(kv.rest);
      }
    }
    return map;
  }

  return parseNode(lines[0]?.indent ?? 0, 0) ?? {};
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function resolveRefName(schema) {
  if (!isObject(schema) || typeof schema.$ref !== "string") return null;
  const match = /^#\/components\/schemas\/([A-Za-z0-9_.-]+)$/u.exec(schema.$ref);
  return match ? match[1] : null;
}

function collectReachableSchemas(rootSchema, componentsSchemas, targetSet) {
  let visits = 0;
  const seenNodes = new Set();

  function walk(node, depth) {
    if (!isObject(node) || depth > MAX_NESTING_DEPTH) return;
    visits += 1;
    if (visits > MAX_SCHEMA_VISITS) {
      throw new Error(`OpenAPI schema graph exceeded visit bound (${MAX_SCHEMA_VISITS})`);
    }
    const refName = resolveRefName(node);
    if (refName) {
      if (!targetSet.has(refName)) {
        targetSet.add(refName);
        if (isObject(componentsSchemas?.[refName])) {
          walk(componentsSchemas[refName], depth + 1);
        }
      }
      return;
    }
    if (seenNodes.has(node)) return;
    seenNodes.add(node);

    for (const combinator of ["oneOf", "anyOf", "allOf"]) {
      if (Array.isArray(node[combinator])) {
        for (const branch of node[combinator]) walk(branch, depth + 1);
      }
    }
    if (isObject(node.items)) walk(node.items, depth + 1);
    if (isObject(node.properties)) {
      for (const prop of Object.values(node.properties)) walk(prop, depth + 1);
    }
    if (isObject(node.additionalProperties)) {
      walk(node.additionalProperties, depth + 1);
    }
  }

  walk(rootSchema, 0);
}

function collectResponseAndRequestSchemaSets(doc) {
  const schemas = isObject(doc?.components?.schemas) ? doc.components.schemas : {};
  const responseSchemas = new Set();
  const requestSchemas = new Set();
  const paths = isObject(doc?.paths) ? doc.paths : {};

  for (const pathItem of Object.values(paths)) {
    if (!isObject(pathItem)) continue;
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !isObject(operation)) continue;
      const reqContent = operation.requestBody?.content;
      if (isObject(reqContent)) {
        for (const media of Object.values(reqContent)) {
          if (isObject(media?.schema)) collectReachableSchemas(media.schema, schemas, requestSchemas);
        }
      }
      const responses = operation.responses;
      if (isObject(responses)) {
        for (const [status, response] of Object.entries(responses)) {
          if (!/^2\d\d$/u.test(status) || !isObject(response?.content)) continue;
          for (const media of Object.values(response.content)) {
            if (isObject(media?.schema)) collectReachableSchemas(media.schema, schemas, responseSchemas);
          }
        }
      }
    }
  }
  return { schemas, responseSchemas, requestSchemas };
}

function compareSchemaPair({
  specPath,
  schemaName,
  baseSchema,
  headSchema,
  inResponse,
  inRequest,
  findings,
}) {
  if (!isObject(baseSchema) || !isObject(headSchema)) return;

  if (inResponse) {
    if (baseSchema.additionalProperties === false && headSchema.additionalProperties !== false) {
      findings.push({
        specPath,
        rule: "response-property-additional-properties-widened",
        schema: schemaName,
        detail: `${schemaName}: response schema widened additionalProperties from false`,
      });
    }
    const baseProps = isObject(baseSchema.properties) ? baseSchema.properties : {};
    const headProps = isObject(headSchema.properties) ? headSchema.properties : {};
    const baseRequired = new Set(Array.isArray(baseSchema.required) ? baseSchema.required : []);
    const headRequired = new Set(Array.isArray(headSchema.required) ? headSchema.required : []);

    for (const propName of Object.keys(headProps).sort(codepointCompare)) {
      if (!(propName in baseProps) && baseSchema.additionalProperties === false) {
        findings.push({
          specPath,
          rule: "response-optional-property-added",
          schema: schemaName,
          property: propName,
          detail: `${schemaName}.${propName}: added property to response schema with additionalProperties: false (closed-object clients reject unknown keys; breaking change [response-optional-property-added])`,
        });
      }
    }
    for (const propName of Object.keys(baseProps).sort(codepointCompare)) {
      if (!(propName in headProps)) {
        if (baseRequired.has(propName)) {
          findings.push({
            specPath,
            rule: "response-required-property-removed",
            schema: schemaName,
            property: propName,
            detail: `${schemaName}.${propName}: removed required response property`,
          });
        }
      } else if (baseRequired.has(propName) && !headRequired.has(propName)) {
        findings.push({
          specPath,
          rule: "response-property-became-optional",
          schema: schemaName,
          property: propName,
          detail: `${schemaName}.${propName}: required response property became optional`,
        });
      }
    }
    if (Array.isArray(baseSchema.enum) && Array.isArray(headSchema.enum)) {
      const baseEnum = new Set(baseSchema.enum.map(String));
      for (const value of headSchema.enum.map(String)) {
        if (!baseEnum.has(value)) {
          findings.push({
            specPath,
            rule: "response-property-enum-value-added",
            schema: schemaName,
            detail: `${schemaName}: added enum value '${value}' to response enum`,
          });
        }
      }
    }
  }

  if (inRequest) {
    const baseProps = isObject(baseSchema.properties) ? baseSchema.properties : {};
    const headProps = isObject(headSchema.properties) ? headSchema.properties : {};
    const baseRequired = new Set(Array.isArray(baseSchema.required) ? baseSchema.required : []);
    const headRequired = new Set(Array.isArray(headSchema.required) ? headSchema.required : []);

    for (const propName of Object.keys(headProps).sort(codepointCompare)) {
      if (!(propName in baseProps) && headRequired.has(propName)) {
        findings.push({
          specPath,
          rule: "request-required-property-added",
          schema: schemaName,
          property: propName,
          detail: `${schemaName}.${propName}: added new required request property`,
        });
      }
    }
    for (const propName of Object.keys(baseProps).sort(codepointCompare)) {
      if (!(propName in headProps)) {
        findings.push({
          specPath,
          rule: "request-property-removed",
          schema: schemaName,
          property: propName,
          detail: `${schemaName}.${propName}: removed request property`,
        });
      } else if (!baseRequired.has(propName) && headRequired.has(propName)) {
        findings.push({
          specPath,
          rule: "request-property-became-required",
          schema: schemaName,
          property: propName,
          detail: `${schemaName}.${propName}: optional request property became required`,
        });
      }
    }
    if (Array.isArray(baseSchema.enum) && Array.isArray(headSchema.enum)) {
      const headEnum = new Set(headSchema.enum.map(String));
      for (const value of baseSchema.enum.map(String)) {
        if (!headEnum.has(value)) {
          findings.push({
            specPath,
            rule: "request-property-enum-value-removed",
            schema: schemaName,
            detail: `${schemaName}: removed enum value '${value}' from request enum`,
          });
        }
      }
    }
  }
}

export function diffOpenApiBreaking(baseYaml, headYaml, { specPath = "openapi.yaml" } = {}) {
  const baseDoc = parseOpenApiYaml(baseYaml);
  const headDoc = parseOpenApiYaml(headYaml);
  const findings = [];

  const basePaths = isObject(baseDoc.paths) ? baseDoc.paths : {};
  const headPaths = isObject(headDoc.paths) ? headDoc.paths : {};
  for (const apiPath of Object.keys(basePaths).sort(codepointCompare)) {
    const baseItem = basePaths[apiPath];
    const headItem = headPaths[apiPath];
    if (!isObject(headItem)) {
      findings.push({
        specPath,
        rule: "api-path-removed-without-deprecation",
        detail: `${apiPath}: removed API path`,
      });
      continue;
    }
    if (isObject(baseItem)) {
      for (const method of Object.keys(baseItem).sort(codepointCompare)) {
        if (!HTTP_METHODS.has(method.toLowerCase())) continue;
        if (!isObject(headItem[method])) {
          findings.push({
            specPath,
            rule: "api-path-removed-without-deprecation",
            detail: `${method.toUpperCase()} ${apiPath}: removed API operation`,
          });
        }
      }
    }
  }

  const baseSets = collectResponseAndRequestSchemaSets(baseDoc);
  const headSets = collectResponseAndRequestSchemaSets(headDoc);
  const sharedSchemaNames = Object.keys(baseSets.schemas)
    .filter((name) => name in headSets.schemas)
    .sort(codepointCompare);

  for (const schemaName of sharedSchemaNames) {
    compareSchemaPair({
      specPath,
      schemaName,
      baseSchema: baseSets.schemas[schemaName],
      headSchema: headSets.schemas[schemaName],
      inResponse: baseSets.responseSchemas.has(schemaName),
      inRequest: baseSets.requestSchemas.has(schemaName),
      findings,
    });
  }

  for (const apiPath of Object.keys(basePaths).sort(codepointCompare)) {
    const baseItem = basePaths[apiPath];
    const headItem = headPaths[apiPath];
    if (!isObject(baseItem) || !isObject(headItem)) continue;
    for (const method of Object.keys(baseItem).sort(codepointCompare)) {
      if (!HTTP_METHODS.has(method.toLowerCase())) continue;
      const baseOp = baseItem[method];
      const headOp = headItem[method];
      if (!isObject(baseOp) || !isObject(headOp)) continue;
      const baseRes = isObject(baseOp.responses) ? baseOp.responses : {};
      const headRes = isObject(headOp.responses) ? headOp.responses : {};
      for (const status of Object.keys(baseRes).sort(codepointCompare)) {
        if (!/^2\d\d$/u.test(status)) continue;
        const baseSchema = baseRes[status]?.content?.["application/json"]?.schema;
        const headSchema = headRes[status]?.content?.["application/json"]?.schema;
        if (isObject(baseSchema) && isObject(headSchema) && !resolveRefName(baseSchema) && !resolveRefName(headSchema)) {
          compareSchemaPair({
            specPath,
            schemaName: `${method.toUpperCase()} ${apiPath} ${status}`,
            baseSchema,
            headSchema,
            inResponse: true,
            inRequest: false,
            findings,
          });
        }
      }
    }
  }

  return findings;
}

function collectChangedOpenApiSpecs(repositoryRoot, baseRef, headRef) {
  const files = new Set();
  if (baseRef && headRef) {
    const diff = runGit(repositoryRoot, [
      "-c", "core.quotepath=false", "diff", "--name-only", baseRef, headRef, "--", OPENAPI_PREFIX,
    ]);
    if (!diff.ok) {
      throw new Error(`unable to diff OpenAPI specs (${baseRef}..${headRef}): ${diff.stderr.trim() || "git diff failed"}`);
    }
    for (const file of linesOf(diff.stdout)) {
      if (isOpenApiContractSpec(file)) files.add(file);
    }
  } else if (baseRef) {
    const committed = runGit(repositoryRoot, [
      "-c", "core.quotepath=false", "diff", "--name-only", `${baseRef}...HEAD`, "--", OPENAPI_PREFIX,
    ]);
    if (!committed.ok) {
      throw new Error(`unable to diff OpenAPI specs against ${baseRef}: ${committed.stderr.trim() || "git diff failed"}`);
    }
    for (const file of linesOf(committed.stdout)) {
      if (isOpenApiContractSpec(file)) files.add(file);
    }
    const working = runGit(repositoryRoot, [
      "-c", "core.quotepath=false", "diff", "--name-only", "HEAD", "--", OPENAPI_PREFIX,
    ]);
    if (working.ok) {
      for (const file of linesOf(working.stdout)) {
        if (isOpenApiContractSpec(file)) files.add(file);
      }
    }
  }
  return [...files].sort(codepointCompare);
}

export function checkOpenApiCompatLocal({
  repositoryRoot = REPOSITORY_ROOT,
  baseRef = "origin/main",
  headRef = null,
  changedFiles = null,
} = {}) {
  const root = path.resolve(repositoryRoot);
  const candidates = Array.isArray(changedFiles)
    ? changedFiles.filter(isOpenApiContractSpec).sort(codepointCompare)
    : collectChangedOpenApiSpecs(root, baseRef, headRef);

  if (candidates.length === 0) {
    return { ok: true, checkedSpecs: [], findings: [], summary: "no changed OpenAPI contract specs" };
  }

  const findings = [];
  for (const specPath of candidates) {
    const baseRead = runGit(root, ["show", `${baseRef}:${specPath}`]);
    if (!baseRead.ok) {
      // Newly added OpenAPI spec has no base revision to break.
      continue;
    }
    let headYaml;
    if (headRef) {
      const headRead = runGit(root, ["show", `${headRef}:${specPath}`]);
      if (!headRead.ok) {
        findings.push({
          specPath,
          rule: "api-spec-removed",
          detail: `${specPath}: OpenAPI spec was removed in ${headRef}`,
        });
        continue;
      }
      headYaml = headRead.stdout;
    } else {
      const fullPath = path.join(root, specPath);
      if (!existsSync(fullPath) || !statSync(fullPath).isFile()) {
        findings.push({
          specPath,
          rule: "api-spec-removed",
          detail: `${specPath}: OpenAPI spec was removed from worktree`,
        });
        continue;
      }
      headYaml = readFileSync(fullPath, "utf8");
    }

    const specFindings = diffOpenApiBreaking(baseRead.stdout, headYaml, { specPath });
    findings.push(...specFindings);
  }

  if (findings.length > 0) {
    const detail = [
      `OpenAPI breaking change(s) detected against ${baseRef}:`,
      ...findings.map((item) => `  [${item.rule}] ${item.specPath}: ${item.detail}`),
      "  Note: .github/workflows/openapi-compat.yml runs the breaking-change check with fail-on ERR; closed schemas (additionalProperties: false) treat added response properties as breaking.",
    ].join("\n");
    return { ok: false, checkedSpecs: candidates, findings, detail };
  }

  return {
    ok: true,
    checkedSpecs: candidates,
    findings: [],
    summary: `checked ${candidates.length} changed OpenAPI contract spec(s) against ${baseRef}`,
  };
}

function parseArgs(argv) {
  let baseRef = "origin/main";
  let headRef = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base" && argv[i + 1]) {
      baseRef = argv[++i];
    } else if (argv[i] === "--head" && argv[i + 1]) {
      headRef = argv[++i];
    } else if (argv[i] === "--help" || argv[i] === "-h") {
      process.stdout.write("Usage: node tools/ci/openapi-compat-local-guard.mjs [--base <git-ref>] [--head <git-ref>]\n");
      return { help: true };
    } else {
      throw new Error(`unknown argument: ${argv[i]}`);
    }
  }
  return { baseRef, headRef, help: false };
}

export function runCli(argv = process.argv.slice(2), { repositoryRoot = REPOSITORY_ROOT } = {}) {
  try {
    const parsed = parseArgs(argv);
    if (parsed.help) return 0;
    const result = checkOpenApiCompatLocal({
      repositoryRoot,
      baseRef: parsed.baseRef,
      headRef: parsed.headRef,
    });
    if (!result.ok) {
      process.stderr.write(`openapi-compat-local-guard: ${result.detail}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    process.stderr.write(`openapi-compat-local-guard: ${error?.message ?? "unknown failure"}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = runCli();
}
