import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { cacheControlForKey } from "../datapack/publish-object-storage.mjs";
import {
  DEFAULT_CONTRACT_PATH,
  MAX_MANIFEST_BODY_BYTES,
  classifyEdgeCacheStatus,
  loadDatapackCdnCacheContract,
  parseCliArgs,
  renderDatapackCdnCacheSummaryMarkdown,
  runDatapackCdnCacheSmoke,
  validateDatapackBaseUrl,
} from "./datapack-cdn-cache-smoke.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const scriptPath = path.join(root, "tools/ops/datapack-cdn-cache-smoke.mjs");
const readRepo = (rel) => readFileSync(path.join(root, rel), "utf8");

const SAMPLE_PACK_PATH = "/catalog/nationwide-v1-1c3bbd5584865ae0.sqlite.gz";

async function withMockCdnServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    return await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeDefaultHandler(overrides = {}) {
  const hits = new Map();
  return (req, res, baseUrl) => {
    const parsed = new URL(req.url, baseUrl);
    const key = `${req.method} ${parsed.pathname}${parsed.search}`;
    const count = (hits.get(key) ?? 0) + 1;
    hits.set(key, count);

    if (overrides.rawHandler) {
      const handled = overrides.rawHandler(req, res, { parsed, count, baseUrl });
      if (handled) return;
    }

    if (parsed.search !== "") {
      if (overrides.queryHandler) {
        overrides.queryHandler(req, res, { parsed, count });
        return;
      }
      res.writeHead(403, {
        "content-length": "0",
        "cf-cache-status": "DYNAMIC",
      });
      res.end();
      return;
    }

    if (parsed.pathname === "/catalog/current.json" && req.method === "GET") {
      const cfStatus = overrides.currentCacheStatus
        ? overrides.currentCacheStatus(count)
        : count === 1
          ? "MISS"
          : "HIT";
      const headers = {
        "content-type": "application/json",
        "cache-control": overrides.currentCacheControl ?? "public, max-age=60",
        etag: overrides.currentEtag ?? '"96f5477244d8363b5a111712397db951"',
        "x-amz-request-id": cfStatus === "HIT" ? "REQ-CURRENT-WARM" : `REQ-CURRENT-${count}`,
        ...(cfStatus !== null ? { "cf-cache-status": cfStatus } : {}),
        ...(cfStatus === "HIT" ? { age: "12" } : {}),
      };
      if (overrides.omitCurrentEtag) delete headers.etag;
      const body = overrides.currentBody ?? JSON.stringify({
        releaseSequence: 258,
        packs: [{ id: "nationwide", version: "1", url: `${baseUrl}${SAMPLE_PACK_PATH}` }],
      });
      res.writeHead(overrides.currentStatus ?? 200, headers);
      res.end(body);
      return;
    }

    if (parsed.pathname === "/catalog/releases/258.json" && req.method === "GET") {
      const cfStatus = overrides.releaseCacheStatus
        ? overrides.releaseCacheStatus(count)
        : count === 1
          ? "MISS"
          : "HIT";
      const headers = {
        "content-type": "application/json",
        "cache-control": overrides.releaseCacheControl ?? "public, max-age=31536000, immutable",
        etag: '"96f5477244d8363b5a111712397db951"',
        "x-amz-request-id": cfStatus === "HIT" ? "REQ-REL-WARM" : `REQ-REL-${count}`,
        ...(cfStatus !== null ? { "cf-cache-status": cfStatus } : {}),
        ...(cfStatus === "HIT" ? { age: "120" } : {}),
      };
      const body = overrides.releaseBody ?? JSON.stringify({ releaseSequence: 258, packs: [] });
      res.writeHead(overrides.releaseStatus ?? 200, headers);
      res.end(body);
      return;
    }

    if (parsed.pathname === SAMPLE_PACK_PATH && req.method === "HEAD") {
      const cfStatus = overrides.packCacheStatus ? overrides.packCacheStatus(count) : "HIT";
      const headers = {
        "content-type": "application/octet-stream",
        "content-length": "19829711",
        "cache-control": overrides.packCacheControl ?? "public, max-age=31536000, immutable",
        etag: '"6661e844669995a74f4eac8b1912881f"',
        "x-amz-request-id": "18F6B1B4156D3501",
        ...(cfStatus !== null ? { "cf-cache-status": cfStatus } : {}),
        ...(cfStatus === "HIT" ? { age: "33020" } : {}),
      };
      res.writeHead(overrides.packStatus ?? 200, headers);
      res.end();
      return;
    }

    res.writeHead(404, { "content-length": "0" });
    res.end();
  };
}

test("datapack CDN cache smoke contract stays aligned with publisher Cache-Control policy and Caddyfile", () => {
  const contract = loadDatapackCdnCacheContract(DEFAULT_CONTRACT_PATH);
  assert.equal(contract.baseUrl, "https://datapack.aquilaxk.site");
  assert.deepEqual(contract.edgeCache.acceptedSteadyStates, ["HIT"]);

  // Origin Cache-Control parity with tools/datapack/publish-object-storage.mjs
  assert.equal(
    contract.checks.catalogCurrent.expectedCacheControl,
    cacheControlForKey("catalog/current.json"),
  );
  assert.equal(
    contract.checks.catalogReleaseManifest.expectedCacheControl,
    cacheControlForKey("catalog/releases/258.json"),
  );
  assert.equal(
    contract.checks.catalogImmutablePack.expectedCacheControl,
    cacheControlForKey("catalog/nationwide-v1-1c3bbd5584865ae0.sqlite.gz"),
  );

  // Edge proxy parity with infra/homeserver/k3s/Caddyfile
  const caddy = readRepo("infra/homeserver/k3s/Caddyfile");
  assert.match(caddy, /@datapackHost host datapack\.aquilaxk\.site/);
  assert.match(caddy, /method GET HEAD/);
  assert.match(caddy, /query ""/);
  assert.match(caddy, /respond 403/);
});

test("validateDatapackBaseUrl enforces HTTPS and rejects credentials, queries, fragments, and non-loopback HTTP", () => {
  assert.equal(
    validateDatapackBaseUrl("https://datapack.aquilaxk.site/"),
    "https://datapack.aquilaxk.site",
  );
  assert.equal(
    validateDatapackBaseUrl("http://127.0.0.1:9000/", { allowLoopbackHttp: true }),
    "http://127.0.0.1:9000",
  );
  assert.throws(() => validateDatapackBaseUrl("http://127.0.0.1:9000"), /E_CDN_PROBE_INVALID_URL/);
  assert.throws(
    () => validateDatapackBaseUrl("http://example.invalid", { allowLoopbackHttp: true }),
    /E_CDN_PROBE_INVALID_URL/,
  );
  assert.throws(() => validateDatapackBaseUrl("https://user:pass@datapack.aquilaxk.site"), /userinfo/);
  assert.throws(() => validateDatapackBaseUrl("https://datapack.aquilaxk.site?x=1"), /query or fragment/);
  assert.throws(() => validateDatapackBaseUrl("https://datapack.aquilaxk.site#frag"), /query or fragment/);
  assert.throws(() => validateDatapackBaseUrl(""), /non-empty URL/);
});

test("datapack-cdn-cache-smoke CLI passes on warmed MISS->HIT and steady HIT responses and writes report and summary", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "cdn-smoke-pass-"));
  try {
    let resolvedBaseUrl = "";
    const handler = makeDefaultHandler();
    await withMockCdnServer((req, res) => handler(req, res, resolvedBaseUrl), async (baseUrl) => {
      resolvedBaseUrl = baseUrl;
      const outputPath = path.join(dir, "report.json");
      const summaryPath = path.join(dir, "summary.md");
      const { stdout } = await execFileAsync(
        process.execPath,
        [
          scriptPath,
          "--base-url",
          baseUrl,
          "--allow-loopback-http",
          "--repeat",
          "2",
          "--repeat-delay-ms",
          "0",
          "--timeout-ms",
          "2000",
          "--output",
          outputPath,
          "--summary",
          summaryPath,
        ],
        { encoding: "utf8" },
      );

      const report = JSON.parse(readFileSync(outputPath, "utf8"));
      assert.equal(report.status, "PASS");
      assert.equal(report.mode, "strict");
      assert.equal(report.allOriginOk, true);
      assert.equal(report.allEdgeHit, true);
      assert.equal(report.releaseSequence, 258);
      assert.equal(report.checks.length, 4);

      const byId = Object.fromEntries(report.checks.map((c) => [c.id, c]));
      assert.deepEqual(byId["catalog-current"].observedCacheStatuses, ["MISS", "HIT"]);
      assert.equal(byId["catalog-current"].diagnosis, "EDGE_CACHE_HIT");
      assert.deepEqual(byId["catalog-release-manifest"].observedCacheStatuses, ["MISS", "HIT"]);
      assert.deepEqual(byId["catalog-immutable-pack"].observedCacheStatuses, ["HIT", "HIT"]);
      assert.equal(byId["query-string-blocked"].diagnosis, "QUERY_BLOCKED_OK");

      assert.equal(JSON.parse(stdout).status, "PASS");
      const summary = readFileSync(summaryPath, "utf8");
      assert.match(summary, /Datapack CDN Cache Smoke \(PASS, mode=strict\)/);
      assert.match(summary, /MISS -> HIT/);
      assert.match(summary, /EDGE_CACHE_HIT/);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("strict mode fails closed with root-cause diagnosis when .json paths return CF-Cache-Status: DYNAMIC while .sqlite.gz returns HIT", async () => {
  let resolvedBaseUrl = "";
  const handler = makeDefaultHandler({
    currentCacheStatus: () => "DYNAMIC",
    releaseCacheStatus: () => "DYNAMIC",
    packCacheStatus: () => "HIT",
  });
  await withMockCdnServer((req, res) => handler(req, res, resolvedBaseUrl), async (baseUrl) => {
    resolvedBaseUrl = baseUrl;
    const strictReport = await runDatapackCdnCacheSmoke({
      baseUrl,
      allowLoopbackHttp: true,
      repeatRequests: 2,
      repeatDelayMs: 0,
      timeoutMs: 2000,
    });

    assert.equal(strictReport.status, "FAIL");
    assert.equal(strictReport.allOriginOk, true);
    assert.equal(strictReport.allEdgeHit, false);

    const byId = Object.fromEntries(strictReport.checks.map((c) => [c.id, c]));
    assert.equal(byId["catalog-current"].ok, false);
    assert.equal(byId["catalog-current"].diagnosis, "RULE_ABSENT_OR_DYNAMIC");
    assert.equal(byId["catalog-release-manifest"].ok, false);
    assert.equal(byId["catalog-release-manifest"].diagnosis, "RULE_ABSENT_OR_DYNAMIC");
    assert.equal(byId["catalog-immutable-pack"].ok, true);
    assert.equal(byId["catalog-immutable-pack"].diagnosis, "EDGE_CACHE_HIT");
    assert.equal(byId["query-string-blocked"].ok, true);

    // --observe-only records edgeCacheHit=false and diagnosis while validating origin headers
    const observeReport = await runDatapackCdnCacheSmoke({
      baseUrl,
      allowLoopbackHttp: true,
      repeatRequests: 2,
      repeatDelayMs: 0,
      timeoutMs: 2000,
      requireEdgeHit: false,
    });
    assert.equal(observeReport.status, "PASS");
    assert.equal(observeReport.mode, "observe");
    assert.equal(observeReport.allOriginOk, true);
    assert.equal(observeReport.allEdgeHit, false);
    assert.equal(
      observeReport.checks.find((c) => c.id === "catalog-current").diagnosis,
      "RULE_ABSENT_OR_DYNAMIC",
    );
  });
});

test("classifyEdgeCacheStatus distinguishes BYPASS, MISS, REVALIDATED, and missing CF-Cache-Status headers", () => {
  const contract = loadDatapackCdnCacheContract(DEFAULT_CONTRACT_PATH);
  const cases = [
    { statuses: ["BYPASS", "BYPASS"], expected: "CACHE_BYPASSED" },
    { statuses: ["MISS", "MISS"], expected: "NEVER_WARMED_MISS" },
    { statuses: ["REVALIDATED", "REVALIDATED"], expected: "REVALIDATED_WITHOUT_HIT" },
    { statuses: [null, null], expected: "CDN_HEADER_MISSING" },
    { statuses: ["DYNAMIC", "DYNAMIC"], expected: "RULE_ABSENT_OR_DYNAMIC" },
    { statuses: ["MISS", "HIT"], expected: "EDGE_CACHE_HIT" },
  ];
  for (const scenario of cases) {
    const attempts = scenario.statuses.map((status) => ({
      headers: status === null ? {} : { "cf-cache-status": status },
    }));
    const result = classifyEdgeCacheStatus(attempts, contract);
    assert.equal(result.diagnosis, scenario.expected);
    assert.equal(result.edgeCacheHit, scenario.expected === "EDGE_CACHE_HIT");
  }
});

test("fails closed on origin Cache-Control mismatch, missing ETag, leaked 403 XML body, cross-origin pack SSRF, redirect, or oversized manifest", async () => {
  const scenarios = [
    {
      name: "wrong Cache-Control on current.json (fails even in observe mode)",
      overrides: { currentCacheControl: "no-store" },
      requireEdgeHit: false,
      checkId: "catalog-current",
      pattern: /expected Cache-Control 'public, max-age=60'/,
    },
    {
      name: "missing ETag on current.json",
      overrides: { omitCurrentEtag: true },
      requireEdgeHit: true,
      checkId: "catalog-current",
      pattern: /missing ETag header/,
    },
    {
      name: "query-string listing leaks XML body",
      overrides: {
        queryHandler: (_req, res) => {
          res.writeHead(403, { "content-type": "application/xml" });
          res.end("<Error><Code>AccessDenied</Code></Error>");
        },
      },
      requireEdgeHit: false,
      checkId: "query-string-blocked",
      pattern: /expected empty error body/,
    },
    {
      name: "query-string listing returns HTTP 200",
      overrides: {
        queryHandler: (_req, res) => {
          res.writeHead(200, { "content-length": "0" });
          res.end();
        },
      },
      requireEdgeHit: false,
      checkId: "query-string-blocked",
      pattern: /expected HTTP 403, got 200/,
    },
    {
      name: "cross-origin pack.url SSRF rejected",
      overrides: {
        currentBody: JSON.stringify({
          releaseSequence: 258,
          packs: [{ id: "nationwide", version: "1", url: "https://evil.invalid/catalog/nationwide-v1-1c3bbd5584865ae0.sqlite.gz" }],
        }),
      },
      requireEdgeHit: true,
      checkId: "catalog-immutable-pack",
      pattern: /does not match base URL origin/,
    },
    {
      name: "mutable pack.url without content hash rejected",
      overrides: {
        currentBody: JSON.stringify({
          releaseSequence: 258,
          packs: [{ id: "nationwide", version: "1", url: "/catalog/nationwide-v1.sqlite.gz" }],
        }),
      },
      requireEdgeHit: true,
      checkId: "catalog-immutable-pack",
      pattern: /does not match immutable pack pattern/,
    },
    {
      name: "HTTP 302 redirect fails closed without following",
      overrides: {
        rawHandler: (req, res, { parsed }) => {
          if (parsed.pathname === "/catalog/current.json") {
            res.writeHead(302, { location: "/catalog/releases/258.json" });
            res.end();
            return true;
          }
          return false;
        },
      },
      requireEdgeHit: true,
      checkId: "catalog-current",
      pattern: /expected HTTP 200, got 302/,
    },
    {
      name: "release manifest releaseSequence mismatch",
      overrides: {
        releaseBody: JSON.stringify({ releaseSequence: 999, packs: [] }),
      },
      requireEdgeHit: true,
      checkId: "catalog-release-manifest",
      pattern: /releaseSequence mismatch/,
    },
    {
      name: "oversized manifest exceeds MAX_MANIFEST_BODY_BYTES",
      overrides: {
        currentBody: "A".repeat(MAX_MANIFEST_BODY_BYTES + 1024),
      },
      requireEdgeHit: true,
      checkId: "catalog-current",
      pattern: /exceeds maximum size/,
    },
  ];

  for (const scenario of scenarios) {
    let resolvedBaseUrl = "";
    const handler = makeDefaultHandler(scenario.overrides);
    await withMockCdnServer((req, res) => handler(req, res, resolvedBaseUrl), async (baseUrl) => {
      resolvedBaseUrl = baseUrl;
      const report = await runDatapackCdnCacheSmoke({
        baseUrl,
        allowLoopbackHttp: true,
        repeatRequests: 2,
        repeatDelayMs: 0,
        timeoutMs: 2000,
        requireEdgeHit: scenario.requireEdgeHit,
      });
      assert.equal(report.status, "FAIL", scenario.name);
      const target = report.checks.find((c) => c.id === scenario.checkId);
      assert.equal(target.ok, false, scenario.name);
      assert.match(target.errors.join(" | "), scenario.pattern, scenario.name);
    });
  }
});

test("parseCliArgs rejects invalid flags/bounds and summary escapes markdown special characters", async () => {
  assert.throws(() => parseCliArgs(["--base-url"]), /E_CDN_PROBE_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--output", "--summary", "a.md"]), /E_CDN_PROBE_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--unknown-flag"]), /E_CDN_PROBE_INVALID_ARG/);
  assert.throws(() => parseCliArgs(["--repeat", "abc"]), /E_CDN_PROBE_INVALID_ARG/);

  await assert.rejects(
    runDatapackCdnCacheSmoke({
      baseUrl: "http://127.0.0.1:1",
      allowLoopbackHttp: true,
      repeatRequests: 1,
    }),
    /repeat must be an integer between 2 and 5/,
  );

  const md = renderDatapackCdnCacheSummaryMarkdown({
    status: "FAIL",
    mode: "strict",
    baseUrl: "https://datapack.aquilaxk.site",
    checkedAt: "2027-01-02T01:31:16Z",
    allOriginOk: true,
    allEdgeHit: false,
    checks: [
      {
        titleKo: "bad | title\nline",
        method: "GET",
        path: "/catalog/current.json",
        observedCacheStatuses: ["DYNAMIC", "DYNAMIC"],
        diagnosis: "RULE_ABSENT_OR_DYNAMIC",
        ok: false,
      },
    ],
  });
  assert.match(md, /bad \\\| title line/);
  assert.match(md, /DYNAMIC -> DYNAMIC/);
});
