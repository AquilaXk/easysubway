import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import {
  MAX_ANDROID_VERSION_CODE,
  checkMonotonicVersionCode,
  checkP12CertificateExpiry,
  compareSemVer,
  evaluateLatestGuard,
  generateSha256Sums,
  parseFlagMap,
  parsePubspecVersion,
  renderBilingualReleaseNotes,
  validateReleaseNotesProse,
  verifySha256Sums,
} from "./mobile-release-standard.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");
const scriptPath = path.join(root, "tools/release/mobile-release-standard.mjs");
const readRepo = (rel) => readFileSync(path.join(root, rel), "utf8");

function makeSelfSignedCertPem(dir, days = 45) {
  const keyPath = path.join(dir, `cert-${days}.key`);
  const certPath = path.join(dir, `cert-${days}.pem`);
  const res = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      String(days),
      "-subj",
      "/CN=EasySubway Test Cert/O=EasySubway/C=KR",
    ],
    { encoding: "utf8" },
  );
  assert.equal(res.status, 0, res.stderr);
  return { certPath, certPem: readFileSync(certPath, "utf8") };
}

test("parsePubspecVersion and checkMonotonicVersionCode enforce strict SemVer and monotonic Android versionCode", () => {
  assert.deepEqual(parsePubspecVersion("name: easysubway_mobile\nversion: 1.0.5+10006\n"), {
    raw: "1.0.5+10006",
    versionName: "1.0.5",
    versionCode: 10006,
  });

  const liveResult = checkMonotonicVersionCode({
    pubspecPath: path.join(root, "apps/mobile/pubspec.yaml"),
    minPreviousVersionCode: 10008,
    expectedVersionName: "v1.0.9",
  });
  assert.equal(liveResult.monotonic, true);
  assert.equal(liveResult.versionName, "1.0.9");
  assert.equal(liveResult.versionCode, 10009);

  assert.throws(
    () =>
      checkMonotonicVersionCode({
        pubspecPath: path.join(root, "apps/mobile/pubspec.yaml"),
        minPreviousVersionCode: 10009,
      }),
    /E_RELEASE_VERSION_CODE_NOT_MONOTONIC/,
  );

  assert.throws(
    () =>
      checkMonotonicVersionCode({
        pubspecPath: path.join(root, "apps/mobile/pubspec.yaml"),
        expectedVersionName: "v1.0.10",
      }),
    /E_RELEASE_VERSION_MISMATCH/,
  );

  for (const invalid of [
    "version: 1.0.5\n",
    "version: 01.0.5+10\n",
    "version: 1.0.5-rc.1+10\n",
    "version: 1.0.5+0\n",
    `version: 1.0.5+${MAX_ANDROID_VERSION_CODE + 1}\n`,
  ]) {
    assert.throws(() => parsePubspecVersion(invalid), /E_RELEASE_INVALID_/);
  }
});

test("generateSha256Sums and verifySha256Sums produce canonical checksums and fail closed on tampering, missing, extra, or symlinked files", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mobile-release-sums-"));
  try {
    const aab = path.join(dir, "app-release.aab");
    const notices = path.join(dir, "THIRD_PARTY_NOTICES.md");
    const sums = path.join(dir, "SHA256SUMS.txt");
    writeFileSync(aab, "dummy-aab-bytes\n", "utf8");
    writeFileSync(notices, "MIT License\n", "utf8");

    const generated = generateSha256Sums({ files: [aab, notices], outputPath: sums });
    assert.deepEqual(
      generated.entries.map((entry) => entry.basename),
      ["THIRD_PARTY_NOTICES.md", "app-release.aab"],
    );

    const verified = verifySha256Sums({
      sumsPath: sums,
      baseDir: dir,
      expectedFiles: ["app-release.aab", "THIRD_PARTY_NOTICES.md"],
    });
    assert.equal(verified.verifiedCount, 2);

    // Tampered file fails closed
    writeFileSync(aab, "tampered-bytes\n", "utf8");
    assert.throws(() => verifySha256Sums({ sumsPath: sums, baseDir: dir }), /E_SHA256SUMS_MISMATCH/);

    // Restore then check set mismatch
    writeFileSync(aab, "dummy-aab-bytes\n", "utf8");
    assert.throws(
      () => verifySha256Sums({ sumsPath: sums, baseDir: dir, expectedFiles: ["app-release.aab"] }),
      /E_SHA256SUMS_SET_MISMATCH/,
    );

    // Symlink fails closed
    const linkFile = path.join(dir, "symlink.aab");
    symlinkSync(aab, linkFile);
    assert.throws(() => generateSha256Sums({ files: [linkFile] }), /E_RELEASE_UNSAFE_FILE/);

    // Traversal entry in SHA256SUMS.txt fails closed
    writeFileSync(sums, `${"a".repeat(64)}  ../escape.aab\n`, "utf8");
    assert.throws(() => verifySha256Sums({ sumsPath: sums, baseDir: dir }), /E_SHA256SUMS_MALFORMED/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluateLatestGuard enforces draft-first creation, SemVer monotonicity, and duplicate tag rejection", () => {
  assert.equal(compareSemVer("1.0.5", "1.0.4"), 1);
  assert.equal(compareSemVer("1.0.5", "1.0.5"), 0);
  assert.equal(compareSemVer("1.0.5", "1.1.0"), -1);

  const pubspecPath = path.join(root, "apps/mobile/pubspec.yaml");
  const decision = evaluateLatestGuard({
    tag: "v1.0.9",
    pubspecPath,
    existingReleases: [
      { tag_name: "v1.0.8", draft: false, prerelease: false },
      { tag_name: "v1.1.0", draft: true, prerelease: false },
    ],
    minPreviousVersionCode: 10008,
  });
  assert.equal(decision.draft, true);
  assert.equal(decision.makeLatest, false);
  assert.equal(decision.highestPublishedTag, "v1.0.8");
  assert.equal(decision.strictlyHigherThanPublished, true);
  assert.equal(decision.eligibleForLatestOnPublish, true);

  // Older tag than published release is not eligible for latest and fails when requireStrictLatest=true
  const backport = evaluateLatestGuard({
    tag: "v1.0.9",
    pubspecPath,
    existingReleases: [{ tag_name: "v1.1.0", draft: false, prerelease: false }],
  });
  assert.equal(backport.makeLatest, false);
  assert.equal(backport.eligibleForLatestOnPublish, false);

  assert.throws(
    () =>
      evaluateLatestGuard({
        tag: "v1.0.9",
        pubspecPath,
        existingReleases: [{ tag_name: "v1.1.0", draft: false, prerelease: false }],
        requireStrictLatest: true,
      }),
    /E_LATEST_GUARD_NOT_MONOTONIC/,
  );

  // Duplicate tag fails closed in non-rehearsal mode
  assert.throws(
    () =>
      evaluateLatestGuard({
        tag: "v1.0.9",
        pubspecPath,
        existingReleases: [{ tag_name: "v1.0.9", draft: true, prerelease: false }],
      }),
    /E_LATEST_GUARD_DUPLICATE_TAG/,
  );

  // Rehearsal mode tolerates existing release of current main HEAD but still blocks downgrades
  const rehearsalSameTag = evaluateLatestGuard({
    tag: "v1.0.9",
    pubspecPath,
    existingReleases: [{ tag_name: "v1.0.9", draft: false, prerelease: false }],
    requireStrictLatest: true,
    rehearsal: true,
  });
  assert.equal(rehearsalSameTag.rehearsal, true);
  assert.equal(rehearsalSameTag.existingTagConflict, true);
  assert.equal(rehearsalSameTag.eligibleForLatestOnPublish, false);

  assert.throws(
    () =>
      evaluateLatestGuard({
        tag: "v1.0.9",
        pubspecPath,
        existingReleases: [{ tag_name: "v1.1.0", draft: false, prerelease: false }],
        requireStrictLatest: true,
        rehearsal: true,
      }),
    /E_LATEST_GUARD_NOT_MONOTONIC/,
  );

  // Invalid / prerelease tag fails closed
  assert.throws(
    () => evaluateLatestGuard({ tag: "v1.0.9-beta.1", pubspecPath, existingReleases: [] }),
    /E_LATEST_GUARD_INVALID_TAG/,
  );
  assert.throws(
    () => evaluateLatestGuard({ tag: "v1.0.9", pubspecPath, draftFirst: false }),
    /E_LATEST_GUARD_DRAFT_FIRST_REQUIRED/,
  );
});

test("checkP12CertificateExpiry returns VALID (>30d), warns at <=30d, and fails closed when expired", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mobile-release-p12-"));
  try {
    const { certPath, certPem } = makeSelfSignedCertPem(dir, 45);
    const now = new Date();

    const valid = checkP12CertificateExpiry({ certPem, now, warnDays: 30 });
    assert.equal(valid.status, "VALID");
    assert.equal(valid.ok, true);
    assert.equal(valid.warningAnnotation, null);

    const soonNow = new Date(Date.parse(valid.validTo) - 15 * 86_400_000);
    const expiring = checkP12CertificateExpiry({ certPem, now: soonNow, warnDays: 30 });
    assert.equal(expiring.status, "EXPIRING_SOON");
    assert.equal(expiring.ok, true);
    assert.match(expiring.warningAnnotation, /^::warning title=iOS signing certificate expiring soon::/);

    // CLI emits warning annotation and exits 0 when expiring soon
    const cliWarn = await execFileAsync(
      process.execPath,
      [scriptPath, "check-p12-expiry", "--cert-pem", certPath, "--warn-days", "30", "--now", soonNow.toISOString()],
      { encoding: "utf8" },
    );
    assert.match(cliWarn.stdout, /::warning title=iOS signing certificate expiring soon::/);

    // Expired cert fails closed via CLI (non-zero exit)
    const expiredNow = new Date(Date.parse(valid.validTo) + 60_000);
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [scriptPath, "check-p12-expiry", "--cert-pem", certPath, "--warn-days", "30", "--now", expiredNow.toISOString()],
        { encoding: "utf8" },
      ),
      /E_P12_EXPIRED/,
    );

    // Not-yet-valid (future validFrom) cert fails closed
    const beforeValidFrom = new Date(Date.parse(valid.validFrom) - 60_000);
    const notYetValid = checkP12CertificateExpiry({ certPem, now: beforeValidFrom, warnDays: 30 });
    assert.equal(notYetValid.status, "NOT_YET_VALID");
    assert.equal(notYetValid.ok, false);
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [scriptPath, "check-p12-expiry", "--cert-pem", certPath, "--warn-days", "30", "--now", beforeValidFrom.toISOString()],
        { encoding: "utf8" },
      ),
      /E_P12_NOT_YET_VALID/,
    );

    assert.throws(() => checkP12CertificateExpiry({ certPem: "not-a-cert" }), /E_P12_INVALID_CERT/);
    assert.throws(() => parseFlagMap(["--pubspec", "--min-previous-version-code", "1"]), /E_RELEASE_INVALID_ARG/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renderBilingualReleaseNotes renders manual Korean+English summary with checksums and THIRD_PARTY_NOTICES.md and rejects prohibited terms", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "mobile-release-notes-"));
  try {
    const artifact = path.join(dir, "app-release.aab");
    const sums = path.join(dir, "SHA256SUMS.txt");
    const renderedPath = path.join(dir, "RELEASE_NOTES.md");
    writeFileSync(artifact, "aab-content\n", "utf8");
    generateSha256Sums({ files: [artifact], outputPath: sums });

    const rendered = renderBilingualReleaseNotes({
      catalogPath: path.join(root, "release/mobile-release-notes.json"),
      version: "v1.0.5",
      sumsPath: sums,
      noticesPath: path.join(root, "THIRD_PARTY_NOTICES.md"),
      outputPath: renderedPath,
    });
    assert.equal(rendered.version, "1.0.5");
    assert.equal(rendered.checksumCount, 1);
    assert.match(rendered.markdown, /## 한국어/);
    assert.match(rendered.markdown, /## English/);
    assert.match(rendered.markdown, /SHA256SUMS\.txt/);
    assert.match(rendered.markdown, /THIRD_PARTY_NOTICES\.md/);

    const livePubspec = parsePubspecVersion(readRepo("apps/mobile/pubspec.yaml"));
    const renderedCurrent = renderBilingualReleaseNotes({
      catalogPath: path.join(root, "release/mobile-release-notes.json"),
      version: `v${livePubspec.versionName}`,
      sumsPath: sums,
      noticesPath: path.join(root, "THIRD_PARTY_NOTICES.md"),
      outputPath: renderedPath,
    });
    assert.equal(renderedCurrent.version, livePubspec.versionName);
    assert.equal(renderedCurrent.checksumCount, 1);
    assert.match(renderedCurrent.markdown, /## 한국어/);
    assert.match(renderedCurrent.markdown, /## English/);

    // Prohibited categories must all fail closed
    const badSamples = [
      ["internal governance", "Updated policy-decisions and ratchet gates."],
      ["other repo name", "Synced from easysubway-backend release."],
      ["external commercial app", "카카" + "오지하철 대비 속도를 개선했습니다."],
      ["AI trace", "Generated with " + "cl" + "aude helper."],
      ["issue reference", "Fixed timetable bug (#1234)."],
      ["placeholder", "Release notes TBD"],
    ];
    for (const [label, text] of badSamples) {
      assert.throws(() => validateReleaseNotesProse(text, { label }), /E_RELEASE_NOTES_POLICY_VIOLATION/, label);
    }

    assert.throws(
      () =>
        renderBilingualReleaseNotes({
          catalogPath: path.join(root, "release/mobile-release-notes.json"),
          version: null,
          sumsPath: sums,
          noticesPath: path.join(root, "THIRD_PARTY_NOTICES.md"),
        }),
      /E_RELEASE_NOTES_INVALID_VERSION/,
    );

    assert.throws(
      () =>
        renderBilingualReleaseNotes({
          catalogPath: path.join(root, "release/mobile-release-notes.json"),
          version: "9.9.9",
          sumsPath: sums,
          noticesPath: path.join(root, "THIRD_PARTY_NOTICES.md"),
        }),
      /E_RELEASE_NOTES_MISSING_VERSION/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("mobile-signing-reusable.yml isolates signing strictly to workflow_call without environment-only secrets, with Android monotonic versionCode and iOS macos-15 Xcode 26 + 30d .p12 warning", () => {
  const signing = readRepo(".github/workflows/mobile-signing-reusable.yml");
  const onSection = signing.slice(0, signing.indexOf("\npermissions:"));

  assert.match(onSection, /workflow_call:/);
  assert.doesNotMatch(onSection, /^\s*(push|pull_request|pull_request_target|workflow_dispatch|schedule):/m);
  assert.doesNotMatch(signing, /secrets:\s*inherit/);
  // workflow_call 재사용 워크플로에는 environment 전용 Android 업로드 키 시크릿을 두지 않는다.
  assert.doesNotMatch(signing, /EASYSUBWAY_ANDROID_UPLOAD_KEYSTORE_BASE64/);
  assert.match(signing, /include_android:/);
  assert.match(signing, /check-version-code/);
  assert.match(signing, /runs-on:\s*macos-15/);
  assert.match(signing, /DEVELOPER_DIR:\s*\/Applications\/Xcode_26\.3\.app\/Contents\/Developer/);
  assert.match(signing, /\^Xcode\[\[:space:\]\]\+26\\\./);
  assert.match(signing, /check-p12-expiry[\s\S]*--warn-days 30/);
  assert.match(signing, /sha256sums[\s\S]*--verify/);
  assert.match(signing, /if:\s*\$\{\{\s*always\(\)\s*\}\}[\s\S]*ios-signing\.p12/);
});

test("release-artifacts.yml and mobile-release-artifacts.yml enforce rehearsal read-only isolation, direct environment-bound tag signing, paginated strict latest-guard, SHA256SUMS, and bilingual notes", () => {
  const releaseWorkflow = readRepo(".github/workflows/release-artifacts.yml");
  const mobilePreflight = readRepo(".github/workflows/mobile-release-artifacts.yml");

  assert.match(releaseWorkflow, /push:\n\s+tags:\n\s+- "v\*\.\*\.\*"/);
  assert.match(releaseWorkflow, /rehearsal:\n\s+description:/);
  assert.match(releaseWorkflow, /-rehearsal-\{0\}/);
  assert.match(releaseWorkflow, /rehearsal=true cannot be combined with play_upload=internal/);
  assert.match(releaseWorkflow, /rehearsal=true cannot be combined with android_rc_signing_mode=production-upload-key/);
  assert.match(releaseWorkflow, /rehearsal=true cannot be combined with ios_signing_mode=production-distribution/);
  assert.match(releaseWorkflow, /inputs\.rehearsal != true[\s\S]*inputs\.play_upload == 'internal'/);
  assert.match(releaseWorkflow, /uses:\s*\.\/\.github\/workflows\/mobile-signing-reusable\.yml/);
  assert.match(releaseWorkflow, /\n  mobile-signing-android-production:\n[\s\S]*?environment:\n\s+name:\s*android-production-rc/);
  assert.match(releaseWorkflow, /\n  github-release-rehearsal:\n[\s\S]*?permissions:\n\s+contents:\s*read/);
  assert.match(releaseWorkflow, /\n  github-release-draft:\n[\s\S]*?permissions:\n\s+contents:\s*write/);
  assert.doesNotMatch(releaseWorkflow, /secrets:\s*inherit/);
  assert.match(releaseWorkflow, /gh api --paginate --slurp "repos\/\$\{GITHUB_REPOSITORY\}\/releases\?per_page=100" \| jq 'add \/\/ \[\]'/);
  assert.match(releaseWorkflow, /node tools\/release\/mobile-release-standard\.mjs sha256sums/);
  assert.match(releaseWorkflow, /node tools\/release\/mobile-release-standard\.mjs latest-guard[\s\S]*--require-strict-latest/);
  assert.match(releaseWorkflow, /node tools\/release\/mobile-release-standard\.mjs render-release-notes/);
  assert.match(releaseWorkflow, /gh release create "\$\{RELEASE_TAG\}"[\s\S]*--draft[\s\S]*--latest=false/);
  assert.match(releaseWorkflow, /THIRD_PARTY_NOTICES\.md/);
  assert.match(
    releaseWorkflow,
    /\n  homeserver-auto-deploy:\n[\s\S]*?inputs\.rehearsal != true[\s\S]*?inputs\.datapack_candidate_run_id == ''[\s\S]*?node tools\/release\/dispatch-homeserver-deploy\.mjs/,
  );

  assert.match(mobilePreflight, /rehearsal:/);
  assert.match(mobilePreflight, /group:\s*mobile-artifact-preflight-/);
  assert.match(mobilePreflight, /mobile-release-standard\.mjs check-version-code/);
  assert.match(mobilePreflight, /mobile-release-standard\.mjs sha256sums/);
});

test("release-artifacts.yml Play internal upload enforces production signing metadata and structural RC validation without circular public-launch GO deadlocks", () => {
  const releaseWorkflow = readRepo(".github/workflows/release-artifacts.yml");

  const playJobStart = releaseWorkflow.indexOf("\n  play-internal-upload:\n");
  assert.notEqual(playJobStart, -1, "play-internal-upload job must exist");
  const playJobNext = releaseWorkflow.slice(playJobStart + 1).search(/\n  [A-Za-z0-9_-]+:\n/u);
  const playJobBlock =
    playJobNext === -1
      ? releaseWorkflow.slice(playJobStart)
      : releaseWorkflow.slice(playJobStart, playJobStart + 1 + playJobNext);

  assert.match(playJobBlock, /environment:\n\s+name:\s*android-production-rc/);
  assert.match(playJobBlock, /inputs\.android_rc_signing_mode == 'production-upload-key'/);
  assert.match(playJobBlock, /inputs\.play_upload == 'internal'/);
  assert.match(playJobBlock, /validate-system-release-manifest\.mjs \\\n\s+--manifest release-artifacts\/downloaded\/rc\/system-release-manifest\.json/);
  assert.doesNotMatch(playJobBlock, /--require-decision GO/);
  assert.match(playJobBlock, /test "\$\(read_meta storeReadyCandidate\)" = "true"/);
  assert.match(playJobBlock, /test "\$\(read_meta signingKeyType\)" = "production-upload-key"/);
  assert.match(playJobBlock, /test "\$\(read_meta packageId\)" = "com\.easysubway\.app"/);
  assert.match(playJobBlock, /test "\$\(read_meta aabSha256\)" = "\$\{actual_aab_sha256\}"/);
  assert.match(playJobBlock, /node tools\/release\/upload-play-internal\.mjs/);

  const rcJobStart = releaseWorkflow.indexOf("\n  rc-evidence-manifest:\n");
  assert.notEqual(rcJobStart, -1, "rc-evidence-manifest job must exist");
  const rcJobNext = releaseWorkflow.slice(rcJobStart + 1).search(/\n  [A-Za-z0-9_-]+:\n/u);
  const rcJobBlock =
    rcJobNext === -1
      ? releaseWorkflow.slice(rcJobStart)
      : releaseWorkflow.slice(rcJobStart, rcJobStart + 1 + rcJobNext);

  assert.doesNotMatch(rcJobBlock, /datapack_run_id is required for production RC identity/);
  assert.doesNotMatch(rcJobBlock, /Play internal upload requires SATISFIED operations Phase A evidence/);
  assert.match(rcJobBlock, /if \[\[ "\$\{PLAY_UPLOAD\}" == internal && -n "\$\{DATAPACK_RUN_ID\}" \]\]; then/);
});
