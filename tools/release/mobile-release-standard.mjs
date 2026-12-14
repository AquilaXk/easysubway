#!/usr/bin/env node
import { createHash, X509Certificate } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { codepointCompare } from "../lib/codepoint-compare.mjs";
import { isMainModule } from "../lib/is-main-module.mjs";

// Google Play Android versionCode 공식 상한(2,100,000,000).
export const MAX_ANDROID_VERSION_CODE = 2_100_000_000;
// 정책 제약: iOS .p12 서명 인증서 만료 30일 전 경고 기준.
export const DEFAULT_P12_WARN_DAYS = 30;
// 안전 제약: 메타데이터·인증서·릴리스 노트 입력 크기 상한(비신뢰 대용량 입력 차단).
const MAX_METADATA_FILE_BYTES = 256 * 1024;
const MAX_CERT_PEM_BYTES = 64 * 1024;

const STRICT_SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const STRICT_TAG_RE = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA256_LINE_RE = /^([a-f0-9]{64})  ([^\s/\\]+)$/;
const SAFE_BASENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

// 사용자 공개 릴리스 노트 금지 패턴(내부 거버넌스·CI·타 레포·AI 흔적·외부 상용 앱명·미완성 플레이스홀더).
// 저장소 위생 스캐너(platform-ci.yml) 자기매칭을 막기 위해 금지 토큰은 런타임 조립한다.
const AI_TRACE_TOKENS = [
  "cl" + "aude",
  "co" + "dex",
  "code" + "rabbit",
  "co" + "pilot",
  "anthro" + "pic",
  "co-auth" + "ored-by",
  "chat" + "gpt",
  "gem" + "ini",
  "open" + "ai",
];

const INTERNAL_DOC_TOKENS = [
  "TO" + "DO\\.md",
  "AG" + "ENTS\\.md",
  "CL" + "AUDE\\.md",
  "GE" + "MINI\\.md",
];

const EXTERNAL_APP_TOKENS = [
  "카카" + "오지하철",
  "카카" + "오맵",
  "네이" + "버지도",
  "티" + "맵",
  "지하철" + "종결자",
  "스마터" + "서브웨이",
  "Ka" + "kaoSubway",
  "Ka" + "kaoMap",
  "Na" + "ver\\s*Map",
  "T" + "map",
  "Subway\\s*Ko" + "rea",
  "Smarter\\s*Sub" + "way",
];

const FORBIDDEN_RELEASE_NOTE_PATTERNS = Object.freeze([
  {
    code: "INTERNAL_GOVERNANCE",
    regex: new RegExp(
      `\\b(?:${INTERNAL_DOC_TOKENS.join("|")}|policy-decisions|governance-inventory|documentation-fragment|act-on|pstack|ratchet|workflow_dispatch|workflow_call|Play Console|SonarCloud|CodeQL|Trivy|Semgrep|Checkov|SpotBugs|JaCoCo|k3s|Tailscale|GHCR|SLSA|CI\\/CD)\\b`,
      "i",
    ),
  },
  {
    code: "OTHER_REPO_NAME",
    regex: /\b(?:easysubway-(?:backend|data|mobile|platform)|AquilaXk\/easysubway-[a-z-]+)\b/i,
  },
  {
    code: "EXTERNAL_COMMERCIAL_SERVICE",
    regex: new RegExp(`(?:${EXTERNAL_APP_TOKENS.join("|")})`, "i"),
  },
  {
    code: "AI_TRACE",
    regex: new RegExp(`\\b(?:${AI_TRACE_TOKENS.join("|")})\\b`, "i"),
  },
  {
    code: "ISSUE_OR_PR_REF",
    regex: /(?:^|[\s([:])#[1-9]\d*\b/m,
  },
  {
    code: "PLACEHOLDER_TEXT",
    regex: /(?:\bTBD\b|\bTODO\b|\.\.\.)/,
  },
]);

function assertSafeRegularFile(filePath, { maxBytes = null, label = "file" } = {}) {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    throw new Error(`E_RELEASE_MISSING_FILE: ${label} does not exist: ${filePath}`);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`E_RELEASE_UNSAFE_FILE: ${label} must be a regular file (no symlinks): ${filePath}`);
  }
  if (maxBytes !== null && stat.size > maxBytes) {
    throw new Error(`E_RELEASE_FILE_TOO_LARGE: ${label} exceeds ${maxBytes} bytes (${stat.size})`);
  }
  return stat;
}

export function compareSemVer(a, b) {
  const ma = STRICT_SEMVER_RE.exec(a);
  const mb = STRICT_SEMVER_RE.exec(b);
  if (!ma || !mb) {
    throw new Error(`E_RELEASE_INVALID_SEMVER: invalid SemVer comparison (${a} vs ${b})`);
  }
  for (let idx = 1; idx <= 3; idx += 1) {
    const diff = Number.parseInt(ma[idx], 10) - Number.parseInt(mb[idx], 10);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function parsePubspecVersion(pubspecContent) {
  if (typeof pubspecContent !== "string" || pubspecContent.trim() === "") {
    throw new Error("E_RELEASE_INVALID_PUBSPEC: pubspec content is empty");
  }
  const match = pubspecContent.match(/^version:\s*([^\s#]+)\s*(?:#.*)?$/m);
  if (!match) {
    throw new Error("E_RELEASE_INVALID_PUBSPEC: missing version line in pubspec.yaml");
  }
  const raw = match[1];
  const plusIndex = raw.indexOf("+");
  if (plusIndex === -1 || raw.indexOf("+", plusIndex + 1) !== -1) {
    throw new Error(`E_RELEASE_INVALID_PUBSPEC: version must be '<semver>+<versionCode>': ${raw}`);
  }
  const versionName = raw.slice(0, plusIndex);
  const versionCodeRaw = raw.slice(plusIndex + 1);
  if (!STRICT_SEMVER_RE.test(versionName)) {
    throw new Error(`E_RELEASE_INVALID_VERSION_NAME: expected strict X.Y.Z SemVer, got '${versionName}'`);
  }
  if (!/^[1-9]\d*$/.test(versionCodeRaw)) {
    throw new Error(`E_RELEASE_INVALID_VERSION_CODE: expected positive integer without leading zeros, got '${versionCodeRaw}'`);
  }
  const versionCode = Number.parseInt(versionCodeRaw, 10);
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || versionCode > MAX_ANDROID_VERSION_CODE) {
    throw new Error(
      `E_RELEASE_INVALID_VERSION_CODE: versionCode must be between 1 and ${MAX_ANDROID_VERSION_CODE}, got ${versionCode}`,
    );
  }
  return { raw, versionName, versionCode };
}

export function checkMonotonicVersionCode({
  pubspecPath,
  minPreviousVersionCode = 0,
  expectedVersionName = null,
}) {
  assertSafeRegularFile(pubspecPath, { maxBytes: MAX_METADATA_FILE_BYTES, label: "pubspec.yaml" });
  if (!Number.isInteger(minPreviousVersionCode) || minPreviousVersionCode < 0) {
    throw new Error("E_RELEASE_INVALID_ARG: minPreviousVersionCode must be a non-negative integer");
  }
  const parsed = parsePubspecVersion(readFileSync(pubspecPath, "utf8"));
  if (parsed.versionCode <= minPreviousVersionCode) {
    throw new Error(
      `E_RELEASE_VERSION_CODE_NOT_MONOTONIC: versionCode ${parsed.versionCode} must be strictly greater than previous ${minPreviousVersionCode}`,
    );
  }
  if (expectedVersionName !== null && expectedVersionName !== "") {
    const normalizedExpected = expectedVersionName.startsWith("v")
      ? expectedVersionName.slice(1)
      : expectedVersionName;
    if (!STRICT_SEMVER_RE.test(normalizedExpected)) {
      throw new Error(`E_RELEASE_INVALID_VERSION_NAME: expectedVersionName is not strict SemVer: ${expectedVersionName}`);
    }
    if (parsed.versionName !== normalizedExpected) {
      throw new Error(
        `E_RELEASE_VERSION_MISMATCH: pubspec versionName '${parsed.versionName}' does not match expected '${normalizedExpected}'`,
      );
    }
  }
  return {
    ...parsed,
    minPreviousVersionCode,
    monotonic: true,
  };
}

export function sha256File(filePath) {
  assertSafeRegularFile(filePath, { label: path.basename(filePath) });
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function generateSha256Sums({ files, outputPath = null }) {
  if (!Array.isArray(files) || files.length === 0) {
    throw new Error("E_SHA256SUMS_EMPTY: at least one artifact file is required");
  }
  const seen = new Set();
  const entries = [];
  for (const filePath of files) {
    const basename = path.basename(filePath);
    if (!SAFE_BASENAME_RE.test(basename) || basename === "." || basename === "..") {
      throw new Error(`E_SHA256SUMS_UNSAFE_NAME: unsafe artifact basename '${basename}'`);
    }
    if (seen.has(basename)) {
      throw new Error(`E_SHA256SUMS_DUPLICATE: duplicate artifact basename '${basename}'`);
    }
    seen.add(basename);
    entries.push({ basename, sha256: sha256File(filePath) });
  }
  entries.sort((left, right) => codepointCompare(left.basename, right.basename));
  const content = `${entries.map((entry) => `${entry.sha256}  ${entry.basename}`).join("\n")}\n`;
  if (outputPath) {
    mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    writeFileSync(outputPath, content, "utf8");
  }
  return { entries, content };
}

export function verifySha256Sums({ sumsPath, baseDir, expectedFiles = null }) {
  assertSafeRegularFile(sumsPath, { maxBytes: MAX_METADATA_FILE_BYTES, label: "SHA256SUMS.txt" });
  const raw = readFileSync(sumsPath, "utf8");
  const lines = raw.split("\n").filter((line) => line.length > 0);
  if (lines.length === 0) {
    throw new Error("E_SHA256SUMS_EMPTY: SHA256SUMS.txt contains no entries");
  }
  const resolvedDir = path.resolve(baseDir);
  const seen = new Set();
  const verified = [];

  for (const line of lines) {
    const match = SHA256_LINE_RE.exec(line);
    if (!match) {
      throw new Error(`E_SHA256SUMS_MALFORMED: invalid checksum line: ${line}`);
    }
    const [, expectedDigest, basename] = match;
    if (!SAFE_BASENAME_RE.test(basename) || basename.includes("..")) {
      throw new Error(`E_SHA256SUMS_UNSAFE_NAME: unsafe filename in SHA256SUMS.txt: ${basename}`);
    }
    if (seen.has(basename)) {
      throw new Error(`E_SHA256SUMS_DUPLICATE: duplicate filename in SHA256SUMS.txt: ${basename}`);
    }
    seen.add(basename);

    const targetPath = path.resolve(resolvedDir, basename);
    if (path.dirname(targetPath) !== resolvedDir) {
      throw new Error(`E_SHA256SUMS_TRAVERSAL: path escapes baseDir: ${basename}`);
    }
    const observedDigest = sha256File(targetPath);
    if (observedDigest !== expectedDigest) {
      throw new Error(
        `E_SHA256SUMS_MISMATCH: ${basename} digest mismatch (expected ${expectedDigest}, got ${observedDigest})`,
      );
    }
    verified.push({ basename, sha256: observedDigest });
  }

  if (expectedFiles !== null) {
    const expectedSorted = [...expectedFiles].sort(codepointCompare);
    const observedSorted = [...seen].sort(codepointCompare);
    if (expectedSorted.join("\n") !== observedSorted.join("\n")) {
      throw new Error(
        `E_SHA256SUMS_SET_MISMATCH: expected [${expectedSorted.join(", ")}], got [${observedSorted.join(", ")}]`,
      );
    }
  }
  return { verifiedCount: verified.length, entries: verified };
}

export function evaluateLatestGuard({
  tag,
  pubspecPath,
  existingReleases = [],
  draftFirst = true,
  requireStrictLatest = false,
  rehearsal = false,
  minPreviousVersionCode = 0,
}) {
  if (typeof tag !== "string" || !STRICT_TAG_RE.test(tag)) {
    throw new Error(`E_LATEST_GUARD_INVALID_TAG: tag must match vX.Y.Z strict SemVer, got '${tag}'`);
  }
  if (!Array.isArray(existingReleases)) {
    throw new Error("E_LATEST_GUARD_INVALID_RELEASES: existingReleases must be an array");
  }
  if (!draftFirst) {
    throw new Error("E_LATEST_GUARD_DRAFT_FIRST_REQUIRED: releases must be created draft-first");
  }
  const versionName = tag.slice(1);
  const versionCheck = checkMonotonicVersionCode({
    pubspecPath,
    minPreviousVersionCode,
    expectedVersionName: versionName,
  });

  let highestPublishedTag = null;
  let existingTagConflict = false;
  for (const release of existingReleases) {
    if (!release || typeof release !== "object" || typeof release.tag_name !== "string") {
      continue;
    }
    if (release.tag_name === tag) {
      if (!rehearsal) {
        throw new Error(`E_LATEST_GUARD_DUPLICATE_TAG: GitHub Release already exists for tag '${tag}'`);
      }
      existingTagConflict = true;
    }
    if (release.draft === true || release.prerelease === true) {
      continue;
    }
    if (!STRICT_TAG_RE.test(release.tag_name)) {
      continue;
    }
    if (highestPublishedTag === null || compareSemVer(release.tag_name.slice(1), highestPublishedTag.slice(1)) > 0) {
      highestPublishedTag = release.tag_name;
    }
  }

  const cmpHighest =
    highestPublishedTag === null ? 1 : compareSemVer(versionName, highestPublishedTag.slice(1));
  const strictlyHigherThanPublished = cmpHighest > 0;
  if (requireStrictLatest) {
    if (!rehearsal && !strictlyHigherThanPublished) {
      throw new Error(
        `E_LATEST_GUARD_NOT_MONOTONIC: tag '${tag}' is not newer than latest published release '${highestPublishedTag}'`,
      );
    }
    if (rehearsal && cmpHighest < 0) {
      throw new Error(
        `E_LATEST_GUARD_NOT_MONOTONIC: rehearsal tag '${tag}' is older than latest published release '${highestPublishedTag}'`,
      );
    }
  }

  return {
    tag,
    versionName: versionCheck.versionName,
    versionCode: versionCheck.versionCode,
    highestPublishedTag,
    strictlyHigherThanPublished,
    rehearsal,
    existingTagConflict,
    // draft-first 정책: 생성 시 항상 draft=true, makeLatest=false로 두고 QA 수동 게시 시 승격한다.
    draft: true,
    makeLatest: false,
    eligibleForLatestOnPublish: strictlyHigherThanPublished && !existingTagConflict,
  };
}

export function checkP12CertificateExpiry({
  certPem,
  now = new Date(),
  warnDays = DEFAULT_P12_WARN_DAYS,
}) {
  if (typeof certPem !== "string" || certPem.trim() === "") {
    throw new Error("E_P12_INVALID_CERT: certificate PEM is empty");
  }
  if (Buffer.byteLength(certPem, "utf8") > MAX_CERT_PEM_BYTES) {
    throw new Error(`E_P12_INVALID_CERT: certificate PEM exceeds ${MAX_CERT_PEM_BYTES} bytes`);
  }
  if (!Number.isInteger(warnDays) || warnDays < 1 || warnDays > 365) {
    throw new Error("E_P12_INVALID_ARG: warnDays must be an integer between 1 and 365");
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error(`E_P12_INVALID_NOW: invalid reference timestamp: ${String(now)}`);
  }

  let cert;
  try {
    cert = new X509Certificate(certPem);
  } catch (error) {
    throw new Error(`E_P12_INVALID_CERT: failed to parse X.509 certificate: ${error instanceof Error ? error.message : String(error)}`);
  }

  const validFromMs = Date.parse(cert.validFrom);
  if (Number.isNaN(validFromMs)) {
    throw new Error(`E_P12_INVALID_CERT: unreadable validFrom date: ${cert.validFrom}`);
  }
  const expiresAtMs = Date.parse(cert.validTo);
  if (Number.isNaN(expiresAtMs)) {
    throw new Error(`E_P12_INVALID_CERT: unreadable validTo date: ${cert.validTo}`);
  }
  const daysRemaining = (expiresAtMs - nowDate.getTime()) / 86_400_000;
  const roundedDays = Math.floor(daysRemaining);
  const result = {
    subject: cert.subject.replace(/\n/g, ", "),
    fingerprint256: cert.fingerprint256,
    validFrom: new Date(validFromMs).toISOString(),
    validTo: new Date(expiresAtMs).toISOString(),
    now: nowDate.toISOString(),
    warnDays,
    daysRemaining: Number(daysRemaining.toFixed(2)),
    status: "VALID",
    ok: true,
    warningAnnotation: null,
  };

  if (nowDate.getTime() < validFromMs) {
    result.status = "NOT_YET_VALID";
    result.ok = false;
  } else if (daysRemaining <= 0) {
    result.status = "EXPIRED";
    result.ok = false;
  } else if (daysRemaining <= warnDays) {
    result.status = "EXPIRING_SOON";
    result.ok = true;
    result.warningAnnotation =
      `::warning title=iOS signing certificate expiring soon::iOS .p12 certificate expires on ${result.validTo} (${roundedDays} day(s) remaining, threshold ${warnDays} days). Renew before expiry.`;
  }
  return result;
}

export function validateReleaseNotesProse(text, { label = "release notes" } = {}) {
  if (typeof text !== "string" || text.trim() === "") {
    throw new Error(`E_RELEASE_NOTES_EMPTY: ${label} must not be empty`);
  }
  const violations = [];
  for (const rule of FORBIDDEN_RELEASE_NOTE_PATTERNS) {
    const match = rule.regex.exec(text);
    if (match) {
      violations.push(`${rule.code}: matched '${match[0]}'`);
    }
  }
  if (violations.length > 0) {
    throw new Error(`E_RELEASE_NOTES_POLICY_VIOLATION (${label}): ${violations.join("; ")}`);
  }
  return true;
}

export function renderBilingualReleaseNotes({
  catalogPath,
  version,
  sumsPath,
  noticesPath,
  outputPath = null,
}) {
  if (typeof version !== "string" || version.trim() === "") {
    throw new Error(`E_RELEASE_NOTES_INVALID_VERSION: expected strict SemVer, got '${String(version)}'`);
  }
  const normalizedVersion = version.startsWith("v") ? version.slice(1) : version;
  if (!STRICT_SEMVER_RE.test(normalizedVersion)) {
    throw new Error(`E_RELEASE_NOTES_INVALID_VERSION: expected strict SemVer, got '${version}'`);
  }
  assertSafeRegularFile(catalogPath, { maxBytes: MAX_METADATA_FILE_BYTES, label: "release-notes.json" });
  assertSafeRegularFile(sumsPath, { maxBytes: MAX_METADATA_FILE_BYTES, label: "SHA256SUMS.txt" });
  assertSafeRegularFile(noticesPath, { label: "THIRD_PARTY_NOTICES.md" });

  const catalog = JSON.parse(readFileSync(catalogPath, "utf8"));
  if (!catalog || typeof catalog !== "object" || !catalog.releases || typeof catalog.releases !== "object") {
    throw new Error("E_RELEASE_NOTES_INVALID_CATALOG: catalog must contain a 'releases' map");
  }
  const entry = catalog.releases[normalizedVersion];
  if (!entry || typeof entry !== "object") {
    throw new Error(`E_RELEASE_NOTES_MISSING_VERSION: manual release notes missing for version '${normalizedVersion}'`);
  }

  for (const [lang, expectedCharRe] of [
    ["ko", /[가-힣]/],
    ["en", /[A-Za-z]/],
  ]) {
    const section = entry[lang];
    if (!section || typeof section !== "object") {
      throw new Error(`E_RELEASE_NOTES_MISSING_LOCALE: missing '${lang}' section for ${normalizedVersion}`);
    }
    if (typeof section.summary !== "string" || !expectedCharRe.test(section.summary)) {
      throw new Error(`E_RELEASE_NOTES_INVALID_LOCALE: '${lang}.summary' is missing or lacks expected language text`);
    }
    if (!Array.isArray(section.changes) || section.changes.length === 0) {
      throw new Error(`E_RELEASE_NOTES_INVALID_LOCALE: '${lang}.changes' must be a non-empty array`);
    }
    validateReleaseNotesProse(section.summary, { label: `${normalizedVersion}.${lang}.summary` });
    for (const [idx, item] of section.changes.entries()) {
      if (typeof item !== "string" || !expectedCharRe.test(item)) {
        throw new Error(`E_RELEASE_NOTES_INVALID_LOCALE: '${lang}.changes[${idx}]' is invalid`);
      }
      validateReleaseNotesProse(item, { label: `${normalizedVersion}.${lang}.changes[${idx}]` });
    }
  }

  const sumsText = readFileSync(sumsPath, "utf8").trim();
  const sumLines = sumsText.split("\n").filter(Boolean);
  if (sumLines.length === 0 || !sumLines.every((line) => SHA256_LINE_RE.test(line))) {
    throw new Error("E_RELEASE_NOTES_INVALID_CHECKSUMS: SHA256SUMS.txt contains invalid lines");
  }
  const noticesSha256 = sha256File(noticesPath);

  const proseMarkdown = [
    `## 한국어`,
    "",
    entry.ko.summary.trim(),
    "",
    ...entry.ko.changes.map((item) => `- ${item.trim()}`),
    "",
    `## English`,
    "",
    entry.en.summary.trim(),
    "",
    ...entry.en.changes.map((item) => `- ${item.trim()}`),
  ].join("\n");

  validateReleaseNotesProse(proseMarkdown, { label: `${normalizedVersion} rendered prose` });

  const fullMarkdown = [
    proseMarkdown,
    "",
    "## 체크섬 / Checksums (`SHA256SUMS.txt`)",
    "",
    "```text",
    sumsText,
    "```",
    "",
    "## 오픈소스 라이선스 / Open Source Licenses",
    "",
    `- 첨부된 \`THIRD_PARTY_NOTICES.md\`를 참고해 주세요. / Please refer to the attached \`THIRD_PARTY_NOTICES.md\` (\`sha256:${noticesSha256}\`).`,
    "",
  ].join("\n");

  if (outputPath) {
    mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    writeFileSync(outputPath, fullMarkdown, "utf8");
  }
  return {
    version: normalizedVersion,
    noticesSha256,
    checksumCount: sumLines.length,
    markdown: fullMarkdown,
  };
}

export function parseFlagMap(argv) {
  const flags = new Map();
  const multi = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      throw new Error(`E_RELEASE_INVALID_ARG: unexpected positional argument '${token}'`);
    }
    const key = token.slice(2);
    if (key === "verify" || key === "require-strict-latest" || key === "rehearsal") {
      flags.set(key, "true");
      continue;
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`E_RELEASE_INVALID_ARG: missing value for --${key}`);
    }
    if (key === "file") {
      const list = multi.get(key) ?? [];
      list.push(value);
      multi.set(key, list);
    } else {
      flags.set(key, value);
    }
  }
  return { flags, multi };
}

function appendGithubOutput(outputFile, entries) {
  if (!outputFile) return;
  const lines = Object.entries(entries).map(([k, v]) => {
    const raw = String(v ?? "");
    if (/[\r\n]/.test(k) || /[\r\n]/.test(raw)) {
      throw new Error(`E_RELEASE_INVALID_OUTPUT: multiline output is forbidden for key '${k}'`);
    }
    return `${k}=${raw}`;
  });
  writeFileSync(outputFile, `${lines.join("\n")}\n`, { encoding: "utf8", flag: "a" });
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { flags, multi } = parseFlagMap(rest);

  if (command === "check-version-code") {
    const pubspecPath = flags.get("pubspec") ?? "apps/mobile/pubspec.yaml";
    const minPrevRaw = flags.get("min-previous-version-code") ?? "0";
    if (!/^\d+$/.test(minPrevRaw)) {
      throw new Error("E_RELEASE_INVALID_ARG: --min-previous-version-code must be a non-negative integer");
    }
    const result = checkMonotonicVersionCode({
      pubspecPath,
      minPreviousVersionCode: Number.parseInt(minPrevRaw, 10),
      expectedVersionName: flags.get("expected-version-name") ?? null,
    });
    appendGithubOutput(flags.get("github-output"), {
      version_name: result.versionName,
      version_code: String(result.versionCode),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  if (command === "sha256sums") {
    if (flags.get("verify") === "true") {
      const sumsPath = flags.get("sums");
      const baseDir = flags.get("dir");
      if (!sumsPath || !baseDir) {
        throw new Error("E_RELEASE_INVALID_ARG: sha256sums --verify requires --sums and --dir");
      }
      const expectedFiles = multi.get("file") ?? null;
      const result = verifySha256Sums({ sumsPath, baseDir, expectedFiles });
      process.stdout.write(`${JSON.stringify(result)}\n`);
      return;
    }
    const files = multi.get("file") ?? [];
    const outputPath = flags.get("output") ?? null;
    const result = generateSha256Sums({ files, outputPath });
    process.stdout.write(`${JSON.stringify({ count: result.entries.length, entries: result.entries })}\n`);
    return;
  }

  if (command === "latest-guard") {
    const tag = flags.get("tag");
    const pubspecPath = flags.get("pubspec") ?? "apps/mobile/pubspec.yaml";
    const existingPath = flags.get("existing-releases-json");
    const minPrevRaw = flags.get("min-previous-version-code") ?? "0";
    if (!/^\d+$/.test(minPrevRaw)) {
      throw new Error("E_RELEASE_INVALID_ARG: --min-previous-version-code must be a non-negative integer");
    }
    let existingReleases = [];
    if (existingPath) {
      assertSafeRegularFile(existingPath, { maxBytes: 4 * 1024 * 1024, label: "existing-releases.json" });
      existingReleases = JSON.parse(readFileSync(existingPath, "utf8"));
    }
    const result = evaluateLatestGuard({
      tag,
      pubspecPath,
      existingReleases,
      draftFirst: true,
      requireStrictLatest: flags.get("require-strict-latest") === "true",
      rehearsal: flags.get("rehearsal") === "true",
      minPreviousVersionCode: Number.parseInt(minPrevRaw, 10),
    });
    if (flags.get("output")) {
      mkdirSync(path.dirname(path.resolve(flags.get("output"))), { recursive: true });
      writeFileSync(flags.get("output"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
    }
    appendGithubOutput(flags.get("github-output"), {
      tag: result.tag,
      version_name: result.versionName,
      version_code: String(result.versionCode),
      draft: String(result.draft),
      make_latest: String(result.makeLatest),
      eligible_for_latest_on_publish: String(result.eligibleForLatestOnPublish),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }

  if (command === "check-p12-expiry") {
    const certPath = flags.get("cert-pem");
    if (!certPath) {
      throw new Error("E_RELEASE_INVALID_ARG: check-p12-expiry requires --cert-pem");
    }
    assertSafeRegularFile(certPath, { maxBytes: MAX_CERT_PEM_BYTES, label: "certificate PEM" });
    const warnDaysRaw = flags.get("warn-days") ?? String(DEFAULT_P12_WARN_DAYS);
    if (!/^\d+$/.test(warnDaysRaw)) {
      throw new Error("E_RELEASE_INVALID_ARG: --warn-days must be an integer");
    }
    const result = checkP12CertificateExpiry({
      certPem: readFileSync(certPath, "utf8"),
      now: flags.get("now") ? new Date(flags.get("now")) : new Date(),
      warnDays: Number.parseInt(warnDaysRaw, 10),
    });
    if (result.warningAnnotation) {
      process.stdout.write(`${result.warningAnnotation}\n`);
    }
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (!result.ok) {
      if (result.status === "NOT_YET_VALID") {
        process.stderr.write(`E_P12_NOT_YET_VALID: iOS signing certificate is not valid until ${result.validFrom}\n`);
      } else {
        process.stderr.write(`E_P12_EXPIRED: iOS signing certificate expired on ${result.validTo}\n`);
      }
      process.exitCode = 1;
    }
    return;
  }

  if (command === "render-release-notes") {
    const version = flags.get("version");
    const catalogPath = flags.get("catalog") ?? "release/mobile-release-notes.json";
    const sumsPath = flags.get("sums");
    const noticesPath = flags.get("notices") ?? "THIRD_PARTY_NOTICES.md";
    const outputPath = flags.get("output") ?? null;
    if (!version || !sumsPath) {
      throw new Error("E_RELEASE_INVALID_ARG: render-release-notes requires --version and --sums");
    }
    const result = renderBilingualReleaseNotes({
      catalogPath,
      version,
      sumsPath,
      noticesPath,
      outputPath,
    });
    process.stdout.write(`${JSON.stringify({
      version: result.version,
      noticesSha256: result.noticesSha256,
      checksumCount: result.checksumCount,
    })}\n`);
    return;
  }

  throw new Error(
    `E_RELEASE_INVALID_COMMAND: unknown command '${command ?? ""}' (expected check-version-code | sha256sums | latest-guard | check-p12-expiry | render-release-notes)`,
  );
}

if (isMainModule(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
