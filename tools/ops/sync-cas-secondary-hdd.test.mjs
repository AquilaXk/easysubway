import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { zstdCompressSync } from "node:zlib";

const scriptPath = fileURLToPath(new URL("./sync-cas-secondary-hdd.py", import.meta.url));

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function escapeXml(str) {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function runPy(args, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", [scriptPath, ...args], {
      env: {
        PATH: process.env.PATH,
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function startMockS3(bucket, objectsMap) {
  const keys = [...objectsMap.keys()].sort();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method !== "GET") {
      res.writeHead(405);
      res.end();
      return;
    }
    if (url.pathname === `/${bucket}` && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const token = url.searchParams.get("continuation-token");
      const matching = keys.filter((k) => k.startsWith(prefix));
      // Force pagination across 2 pages when > 2 objects.
      const pageSize = 2;
      const offset = token ? Number(token) : 0;
      const slice = matching.slice(offset, offset + pageSize);
      const isTruncated = offset + pageSize < matching.length;
      const nextToken = isTruncated ? String(offset + pageSize) : "";
      const body = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
        `<IsTruncated>${isTruncated ? "true" : "false"}</IsTruncated>`,
        ...(isTruncated ? [`<NextContinuationToken>${nextToken}</NextContinuationToken>`] : []),
        ...slice.map(
          (k) => `<Contents><Key>${escapeXml(k)}</Key><Size>${objectsMap.get(k).byteLength}</Size></Contents>`,
        ),
        "</ListBucketResult>",
      ].join("");
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(body);
      return;
    }
    const prefixPath = `/${bucket}/`;
    if (url.pathname.startsWith(prefixPath)) {
      const key = decodeURIComponent(url.pathname.slice(prefixPath.length));
      if (objectsMap.has(key)) {
        const body = objectsMap.get(key);
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": String(body.byteLength) });
        res.end(body);
        return;
      }
    }
    res.writeHead(404);
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, endpoint: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("sync-cas-secondary-hdd.py handles paginated sync, incremental rerun, missing recovery, offline verify, restore rehearsal, and fail-closed guards", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sync-cas-hdd-py-"));
  const bucket = "easysubway-datapacks";
  const payloads = [
    { data: Buffer.from(JSON.stringify({ sourceId: "s1", rows: [1, 2, 3] })), canonical: "s1.json", aliases: ["nested/s1-copy.json"] },
    { data: Buffer.from(JSON.stringify({ sourceId: "s2", rows: ["a", "b", "c"] })), canonical: "s2.json", aliases: [] },
    { data: Buffer.from(JSON.stringify({ sourceId: "s3", rows: [{ ok: true }] })), canonical: "s3.json", aliases: [] },
  ];
  const objectsMap = new Map();
  let totalStored = 0;
  let totalPayload = 0;
  const manifestObjects = [];
  for (const item of payloads) {
    const digest = sha256Hex(item.data);
    const key = `source-cas/sha256/${digest}.json.zst`;
    const compressed = zstdCompressSync(item.data);
    objectsMap.set(key, compressed);
    totalStored += compressed.byteLength;
    totalPayload += item.data.byteLength;
    manifestObjects.push({
      payloadSha256: digest,
      casObjectKey: key,
      compression: "zst",
      payloadByteLength: item.data.byteLength,
      canonicalPath: item.canonical,
      aliasPaths: item.aliases,
    });
  }
  const manifest = {
    schemaVersion: 1,
    artifactKind: "datapack-source-cas-sync-manifest",
    mode: "upload",
    compression: "zst",
    summary: { scannedFiles: 4, uniquePayloads: 3 },
    objects: manifestObjects,
  };
  const manifestPath = path.join(dir, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest));

  const { server, endpoint } = await startMockS3(bucket, objectsMap);
  const s3Env = {
    EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY: "test-ak",
    EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY: "test-sk",
  };
  const targetDir = path.join(dir, "secondary");
  const restoreDir = path.join(dir, "restore");
  try {
    // 1. Initial sync across paginated ListObjectsV2
    const sync1 = await runPy(["--mode", "sync", "--target-dir", targetDir, "--endpoint", endpoint, "--bucket", bucket], { env: s3Env });
    assert.equal(sync1.status, 0, sync1.stderr);
    const rep1 = JSON.parse(sync1.stdout);
    assert.equal(rep1.summary.primaryObjects, 3);
    assert.equal(rep1.summary.copiedObjects, 3);
    assert.equal(rep1.summary.reusedObjects, 0);
    assert.equal(rep1.summary.missingObjects, 0);
    assert.equal(rep1.summary.extraObjects, 0);
    assert.equal(rep1.summary.totalPrimaryBytes, totalStored);
    assert.equal(rep1.summary.totalSecondaryBytes, totalStored);
    assert.equal(rep1.summary.allSha256Matched, true);

    // 2. Incremental rerun copies 0 and verifies all 3
    const sync2 = await runPy(["--mode", "sync", "--target-dir", targetDir, "--endpoint", endpoint, "--bucket", bucket], { env: s3Env });
    assert.equal(sync2.status, 0, sync2.stderr);
    const rep2 = JSON.parse(sync2.stdout);
    assert.equal(rep2.summary.copiedObjects, 0);
    assert.equal(rep2.summary.reusedObjects, 3);
    assert.equal(rep2.summary.verifiedExistingObjects, 3);

    // 3. Delete one file and re-sync -> restores only the 1 missing file
    const casDir = path.join(targetDir, "source-cas/sha256");
    const firstFile = `${manifestObjects[0].payloadSha256}.json.zst`;
    rmSync(path.join(casDir, firstFile));
    const sync3 = await runPy(["--mode", "sync", "--target-dir", targetDir, "--endpoint", endpoint, "--bucket", bucket], { env: s3Env });
    assert.equal(sync3.status, 0, sync3.stderr);
    const rep3 = JSON.parse(sync3.stdout);
    assert.equal(rep3.summary.copiedObjects, 1);
    assert.equal(rep3.summary.reusedObjects, 2);

    // 4. Standalone offline verify (without credentials or endpoint)
    const verify1 = await runPy(["--mode", "verify", "--target-dir", targetDir]);
    assert.equal(verify1.status, 0, verify1.stderr);
    const vrep1 = JSON.parse(verify1.stdout);
    assert.equal(vrep1.manifestChecked, false);
    assert.equal(vrep1.summary.verifiedObjects, 3);
    assert.equal(vrep1.summary.totalStoredBytes, totalStored);
    assert.equal(vrep1.summary.totalPayloadBytes, totalPayload);
    assert.equal(vrep1.summary.mismatchedObjects, 0);

    // 5. Offline verify with manifest
    const verify2 = await runPy(["--mode", "verify", "--target-dir", targetDir, "--manifest", manifestPath]);
    assert.equal(verify2.status, 0, verify2.stderr);
    assert.equal(JSON.parse(verify2.stdout).manifestChecked, true);

    // 6. Offline restore rehearsal from HDD copy
    const rehearsal = await runPy([
      "--mode",
      "restore-rehearsal",
      "--target-dir",
      targetDir,
      "--manifest",
      manifestPath,
      "--restore-dir",
      restoreDir,
    ]);
    assert.equal(rehearsal.status, 0, rehearsal.stderr);
    const rrep = JSON.parse(rehearsal.stdout);
    assert.equal(rrep.summary.verifiedObjects, 3);
    assert.equal(rrep.summary.expectedFiles, 4);
    assert.equal(rrep.summary.restoredFiles, 4);
    assert.equal(rrep.summary.totalStoredBytes, totalStored);
    const totalExpectedRestored = payloads.reduce(
      (sum, item) => sum + item.data.byteLength * (1 + item.aliases.length),
      0,
    );
    assert.equal(rrep.summary.totalRestoredBytes, totalExpectedRestored);
    assert.equal(readFileSync(path.join(restoreDir, "s1.json")).equals(payloads[0].data), true);
    assert.equal(readFileSync(path.join(restoreDir, "nested/s1-copy.json")).equals(payloads[0].data), true);
    assert.equal(readFileSync(path.join(restoreDir, "s2.json")).equals(payloads[1].data), true);
    assert.equal(readFileSync(path.join(restoreDir, "s3.json")).equals(payloads[2].data), true);

    // 7. Extra file fails closed on sync without deleting it
    const extraPath = path.join(casDir, "orphan.bin");
    writeFileSync(extraPath, "keep-me", "utf8");
    const syncExtra = await runPy(["--mode", "sync", "--target-dir", targetDir, "--endpoint", endpoint, "--bucket", bucket], { env: s3Env });
    assert.notEqual(syncExtra.status, 0);
    assert.match(syncExtra.stderr, /EXTRA_OBJECTS/);
    assert.equal(readFileSync(extraPath, "utf8"), "keep-me");
    rmSync(extraPath);

    // 8. Corrupted file fails closed on verify and sync
    const origBytes = readFileSync(path.join(casDir, firstFile));
    writeFileSync(path.join(casDir, firstFile), zstdCompressSync(Buffer.from('{"bad":true}')));
    const verifyBad = await runPy(["--mode", "verify", "--target-dir", targetDir]);
    assert.notEqual(verifyBad.status, 0);
    assert.match(verifyBad.stderr, /DIGEST_MISMATCH/);
    const syncBad = await runPy(["--mode", "sync", "--target-dir", targetDir, "--endpoint", endpoint, "--bucket", bucket], { env: s3Env });
    assert.notEqual(syncBad.status, 0);
    writeFileSync(path.join(casDir, firstFile), origBytes);

    // 9. Symlink entry fails closed
    const symPath = path.join(casDir, `${"a".repeat(64)}.bin`);
    symlinkSync(path.join(casDir, firstFile), symPath);
    const verifySym = await runPy(["--mode", "verify", "--target-dir", targetDir]);
    assert.notEqual(verifySym.status, 0);
    assert.match(verifySym.stderr, /SYMLINK_FORBIDDEN/);
    rmSync(symPath);

    // 10. --require-mountpoint fails closed when path is not a mountpoint
    const fakeMount = path.join(dir, "not-a-mount");
    mkdirSync(fakeMount);
    const targetUnderFake = path.join(fakeMount, "cas");
    const mpFail = await runPy(["--mode", "verify", "--target-dir", targetUnderFake, "--require-mountpoint", fakeMount]);
    assert.notEqual(mpFail.status, 0);
    assert.match(mpFail.stderr, /MOUNTPOINT_MISSING/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
