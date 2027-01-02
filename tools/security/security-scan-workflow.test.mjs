import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url)).replace(/\/$/u, "");
const read = (relative) => readFileSync(fileURLToPath(new URL(`../../${relative}`, import.meta.url)), "utf8");
const collectFiles = (relativeRoot, suffixes) => {
  const root = fileURLToPath(new URL(`../../${relativeRoot}/`, import.meta.url)).replace(/\/$/u, "");
  const files = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (suffixes.some((suffix) => entry.name.endsWith(suffix))) files.push(path);
    }
  };
  walk(root);
  return files;
};
const forbiddenApiTokens = [
  "SseEmitter",
  "ServerSentEvent",
  "FragmentsRendering",
  "text/event-stream",
  "XsltView",
  "EscapedErrors",
  "RequestContext.getErrors",
  "BindStatus",
  "RouterFunction",
  "org.springframework.web.reactive",
  "io.projectreactor",
  "reactor.core",
  "ELRequestMatcher",
  "EndpointRequest",
  "PathRequest",
  "DigestAuthenticationFilter",
  "KeyBasedPersistenceTokenService",
  "InMemoryOAuth2AuthorizationService",
  "password4j",
  "LazyList",
];
const forbiddenApiPatterns = [
  /RequestContext\s*\.\s*getErrors\b/u,
  /ServerResponse\s*\.\s*sse\s*\(/u,
  /\.bufferTimeout\s*\(/u,
  /\.windowTimeout\s*\(/u,
  /\bFlux\b/u,
  /\bMono\b/u,
];
const assertUnusedApisAbsent = (content, scope) => {
  for (const token of forbiddenApiTokens) {
    assert.equal(content.includes(token), false, `reviewed unused API ${token} must stay absent from ${scope}`);
  }
  for (const pattern of forbiddenApiPatterns) {
    assert.doesNotMatch(content, pattern, `reviewed unused API pattern ${pattern} must stay absent from ${scope}`);
  }
};

test("security-scan.yml pins Trivy and Semgrep immutably, fails closed, and uploads distinct SARIF categories", () => {
  const workflow = read(".github/workflows/security-scan.yml");
  const onSection = workflow.slice(0, workflow.indexOf("\njobs:"));
  assert.doesNotMatch(onSection, /pull_request:\n(?: {4}[^\n]+\n)* {4}paths:/u);
  assert.doesNotMatch(onSection, /paths-ignore:/u);
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.doesNotMatch(workflow, /continue-on-error/u);
  assert.doesNotMatch(workflow, /SEMGREP_APP_TOKEN/u);

  // Scope: 신뢰 기준선(BASE_SHA) 분류기를 사용해 분류기 누락·push 기준선 불능·정기/수동 이벤트에서 scan=true로 fail-closed한다
  assert.match(workflow, /scope:\n    name: Security Scan \/ Scope/);
  assert.match(workflow, /git show "\$\{BASE_SHA\}:tools\/ci\/security-scan-scope\.mjs"/);
  assert.match(workflow, /printf 'scan=true\\nreason=BASE_CLASSIFIER_ABSENT\\n' >> "\$\{GITHUB_OUTPUT\}"/);
  assert.match(workflow, /printf 'scan=true\\nreason=PUSH_BASE_UNAVAILABLE\\n' >> "\$\{GITHUB_OUTPUT\}"/);
  assert.match(workflow, /printf 'scan=true\\nreason=EVENT_FULL_SCAN\\n' >> "\$\{GITHUB_OUTPUT\}"/);

  // Trivy: CVE-2026-33634 이후 SHA 고정 v0.36.0 + v0.77.0
  assert.match(
    workflow,
    /trivy:\n    name: Security Scan \/ Trivy\n    needs: scope\n    if: \$\{\{ needs\.scope\.outputs\.scan == 'true' \}\}/,
  );
  assert.match(workflow, /uses: aquasecurity\/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0\.36\.0/);
  assert.match(workflow, /version: v0\.77\.0/);
  assert.match(workflow, /scanners: vuln,secret,misconfig/);
  assert.match(workflow, /severity: CRITICAL,HIGH/);
  assert.match(workflow, /limit-severities-for-sarif: true/);
  assert.match(workflow, /ignore-unfixed: true/);
  assert.match(workflow, /trivyignores: \.trivyignore\.yaml/);
  assert.match(workflow, /skip-dirs: tools\/datapack\/sources,tools\/datapack\/release,tools\/route-map\/vendor,backend\/build/);
  assert.match(workflow, /exit-code: "1"/);
  assert.match(workflow, /category: trivy-fs/);

  // Semgrep OSS: 불변 다이제스트 고정 컨테이너, 텔레메트리 차단, PR diff 기준선
  assert.match(
    workflow,
    /semgrep:\n    name: Security Scan \/ Semgrep\n    needs: scope\n    if: \$\{\{ needs\.scope\.outputs\.scan == 'true' \}\}/,
  );
  assert.match(workflow, /semgrep\/semgrep:1\.189\.0@sha256:[0-9a-f]{64}/);
  assert.match(workflow, /SEMGREP_SEND_METRICS=off/);
  assert.match(workflow, /--metrics=off/);
  assert.match(workflow, /--error/);
  assert.match(workflow, /--baseline-commit "\$\{PR_BASE_SHA\}"/);
  assert.match(workflow, /src_mount_mode="ro"/);
  assert.match(workflow, /src_mount_mode="rw"/);
  assert.match(workflow, /-v "\$\{GITHUB_WORKSPACE\}:\/src:\$\{src_mount_mode\}"/);
  assert.match(workflow, /steps\.semgrep_scan\.outputs\.sarif_exists == 'true'/);
  assert.match(workflow, /category: semgrep-oss/);

  // SARIF 업로드는 실패 시에도 실행되도록 always()를 가진다
  assert.equal((workflow.match(/uses: github\/codeql-action\/upload-sarif@9b3254085494b55a0f7c4c2b3d2d52cc712ce370/g) ?? []).length, 2);
  assert.equal((workflow.match(/if: always\(\) && !cancelled\(\)/g) ?? []).length, 2);

  // 주간·수동 OSV 의존성 취약점 스캔이 security-scan.yml에 통합되어 있다
  assert.match(workflow, /name: Scheduled OSV Scan/);
  assert.match(workflow, /if: \$\{\{ github\.event_name == 'schedule' \|\| github\.event_name == 'workflow_dispatch' \}\}/);
  assert.match(workflow, /uses: google\/osv-scanner-action\/\.github\/workflows\/osv-scanner-reusable\.yml@9a96bc4d2b09685b6142bcfe25a3dc17cb2d7347/);
  assert.match(workflow, /fail-on-vuln: true/);
  for (const lockfile of [
    "backend/gradle.lockfile",
    "tools/qa/package-lock.json",
    "apps/mobile/pubspec.lock",
    "apps/mobile/android/app/gradle.lockfile",
  ]) {
    assert.match(workflow, new RegExp(`--lockfile=${lockfile.replaceAll(".", "\\.")}`));
  }
  // 실패 알림은 scope·trivy·semgrep·osv-scan 어느 잡이 실패·취소되어도 놓치지 않도록 4개 잡을 모두 needs로 묶는다
  assert.match(
    workflow,
    /notify-slack-security-failure:[\s\S]*?needs:\n      - scope\n      - trivy\n      - semgrep\n      - osv-scan\n    if: >-\n      \$\{\{\n        always\(\) &&\n[\s\S]*?\(contains\(needs\.\*\.result, 'failure'\) \|\| contains\(needs\.\*\.result, 'cancelled'\)\)/u,
  );
});

test("backend-release-artifacts.yml scans both preflight and published backend OCI images with Trivy", () => {
  const workflow = read(".github/workflows/backend-release-artifacts.yml");
  assert.equal(
    (workflow.match(/uses: aquasecurity\/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0\.36\.0/g) ?? []).length,
    2,
    "both image-preflight and backend-release must run SHA-pinned Trivy image scans",
  );
  assert.match(workflow, /image-ref: easysubway-backend:preflight-\$\{\{ github\.sha \}\}/);
  assert.match(workflow, /image-ref: \$\{\{ steps\.publish_image\.outputs\.image \}\}/);
  assert.match(workflow, /category: trivy-backend-image-preflight/);
  assert.match(workflow, /category: trivy-backend-image-release/);
  assert.equal((workflow.match(/trivyignores: \.trivyignore\.yaml/g) ?? []).length, 2);
  assert.equal((workflow.match(/exit-code: "1"/g) ?? []).length, 2);
});

test(".trivyignore.yaml enforces time-boxed purl-scoped vulnerability exceptions synced with backend/osv-scanner.toml", () => {
  const ignore = read(".trivyignore.yaml");
  const osv = read("backend/osv-scanner.toml");
  const vulnSection = ignore.slice(ignore.indexOf("vulnerabilities:"), ignore.indexOf("misconfigurations:"));
  const entries = vulnSection.split(/\n  - id: /).slice(1);
  assert.ok(entries.length >= 1, "expected audited lockfile dependency entries");
  const allowedPurls = new Set([
    "pkg:maven/org.springframework.boot/spring-boot-autoconfigure@3.5.16",
    "pkg:maven/org.springframework.boot/spring-boot-actuator-autoconfigure@3.5.16",
    "pkg:maven/org.springframework.security/spring-security-web@6.5.11-egov.2",
  ]);
  for (const entry of entries) {
    const purls = [...entry.matchAll(/^      - (pkg:maven\/\S+)$/gmu)].map((match) => match[1]);
    assert.ok(purls.length >= 1, "each vulnerability exception needs at least one purl");
    for (const purl of purls) {
      assert.equal(allowedPurls.has(purl), true, `unexpected vulnerability exception purl ${purl}`);
    }
    assert.match(entry, /expired_at: 2027-02-05/);
    assert.match(entry, /statement: "[^"]{20,}"/);
  }
  assert.match(osv, /ignoreUntil = 2027-02-05/);
  assert.match(ignore, /CVE-2026-59414[\s\S]*?GHSA-qrf8-rpgm-gx6r/);
  assert.match(ignore, /CVE-2026-59273[\s\S]*?GHSA-jvvm-h938-83p5/);
  for (const resolved of [
    "CVE-2026-47884",
    "CVE-2026-47890",
    "CVE-2026-47889",
    "CVE-2026-47863",
    "CVE-2026-47857",
    "CVE-2026-59281",
    "CVE-2026-59276",
    "CVE-2026-59282",
    "CVE-2026-59313",
  ]) {
    assert.doesNotMatch(ignore, new RegExp(resolved));
    assert.doesNotMatch(osv, new RegExp(resolved));
  }
  assert.doesNotMatch(ignore, /KSV-0118/);
  assert.doesNotMatch(ignore, /CVE-2026-9704[4-9]|CVE-2026-97053/);
  assert.doesNotMatch(ignore, /CVE-2026-150246/);

  const dockerfile = read("backend/Dockerfile");
  assert.match(
    dockerfile,
    /--only-upgrade libc6 libc-bin libc-gconv-modules-extra locales login login\.defs passwd/,
  );
  assert.match(dockerfile, /rm -f \/usr\/bin\/pebble/);
  assert.match(dockerfile, /rm -rf \/var\/lib\/apt\/lists\/\*/);
});

test("backend/osv-scanner.toml CVE exceptions and .trivyignore.yaml vulnerabilities match exactly with measured lockfile purls", () => {
  const ignore = read(".trivyignore.yaml");
  const osv = read("backend/osv-scanner.toml");
  const lockedCoordinates = new Set(read("backend/gradle.lockfile").split("\n").map((line) => line.split("=")[0]));

  // 설계: OSV 각 IgnoredVulns의 reason은 정확히 하나의 CVE ID를 명시한다.
  // GHSA→CVE 대응이 reason에 없는 항목은 허용하지 않으므로 양쪽 CVE ID 집합을 직접 비교한다.
  const osvByCve = new Map();
  for (const block of osv.split("[[IgnoredVulns]]").slice(1)) {
    const ghsa = /^id = "(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})"$/mu.exec(block)?.[1];
    assert.ok(ghsa, "each OSV exception needs one GHSA id");
    const reason = /^reason = "([^"]{20,})"$/mu.exec(block)?.[1];
    assert.ok(reason, `OSV exception ${ghsa} needs a reviewed reason`);
    const cves = [...new Set(reason.match(/\bCVE-\d{4}-\d{4,}\b/gu) ?? [])];
    assert.equal(cves.length, 1, `OSV exception ${ghsa} must name exactly one CVE in reason`);
    const [cve] = cves;
    assert.equal(osvByCve.has(cve), false, `duplicate OSV exception for ${cve}`);
    const ignoreUntil = /^ignoreUntil = (\d{4}-\d{2}-\d{2})$/mu.exec(block)?.[1];
    assert.ok(ignoreUntil, `OSV exception ${ghsa} needs ignoreUntil`);
    osvByCve.set(cve, { ghsa, ignoreUntil });
  }

  const vulnSection = ignore.slice(ignore.indexOf("vulnerabilities:"), ignore.indexOf("misconfigurations:"));
  const trivyByCve = new Map();
  for (const entry of vulnSection.split(/\n  - id: /).slice(1)) {
    const cve = /^(CVE-\d{4}-\d{4,})$/mu.exec(entry)?.[1];
    assert.ok(cve, "each Trivy vulnerability exception needs one CVE id");
    assert.equal(trivyByCve.has(cve), false, `duplicate Trivy exception for ${cve}`);
    const expiredAt = /^    expired_at: (\d{4}-\d{2}-\d{2})$/mu.exec(entry)?.[1];
    assert.ok(expiredAt, `Trivy exception ${cve} needs expired_at`);
    const statement = /^    statement: "([^"]{20,})"$/mu.exec(entry)?.[1];
    assert.ok(statement, `Trivy exception ${cve} needs a statement`);
    const purls = [...entry.matchAll(/^      - (pkg:maven\/\S+)$/gmu)].map((match) => match[1]);
    assert.ok(purls.length >= 1, `Trivy exception ${cve} needs at least one purl`);
    for (const purl of purls) {
      const coordinate = /^pkg:maven\/([^/]+)\/([^@]+)@([^@]+)$/u.exec(purl);
      assert.ok(coordinate, `Trivy exception ${cve} has malformed purl ${purl}`);
      const [, group, artifact, version] = coordinate;
      assert.equal(
        lockedCoordinates.has(`${group}:${artifact}:${version}`),
        true,
        `Trivy exception ${cve} purl ${purl} must match backend/gradle.lockfile`,
      );
    }
    trivyByCve.set(cve, { expiredAt, statement });
  }

  assert.deepEqual([...trivyByCve.keys()].sort(), [...osvByCve.keys()].sort());
  for (const [cve, trivy] of trivyByCve) {
    const osvEntry = osvByCve.get(cve);
    assert.equal(trivy.expiredAt, osvEntry.ignoreUntil, `${cve} expiry must match OSV ignoreUntil`);
    assert.match(trivy.statement, new RegExp(osvEntry.ghsa), `${cve} statement must reference ${osvEntry.ghsa}`);
  }
});

test("backend dependency advisory exceptions keep their reviewed unused-API preconditions", () => {
  const javaFiles = collectFiles("backend/src/main/java", [".java"]);
  const templateFiles = collectFiles("backend/src/main/resources/templates", [".html"]);
  assert.ok(javaFiles.length > 0, "expected production Java sources");
  assert.ok(templateFiles.length > 0, "expected admin templates");
  const java = javaFiles.map((path) => readFileSync(path, "utf8")).join("\n");
  const templates = templateFiles.map((path) => readFileSync(path, "utf8")).join("\n");
  assertUnusedApisAbsent(java, "backend production Java");
  assert.doesNotMatch(templates, /th:utext\b/u);
  assert.match(java, /MessageDigest\s*\.\s*isEqual\s*\(/u);
  assert.match(java, /\.requestMatchers\s*\(/u);
  assert.doesNotMatch(read("backend/gradle.lockfile"), /^(?:org\.springframework:spring-webflux|org\.eclipse\.jetty:)/mu);
});

test("backend configuration resources keep reviewed unused APIs absent", () => {
  const configFiles = collectFiles("backend/src/main/resources", [".yml", ".yaml", ".properties", ".xml", ".json"]).map((path) =>
    relative(repoRoot, path),
  );
  assert.ok(configFiles.length > 0, "expected backend configuration resources");
  // 수집 대상 중 예외는 없다. 예외를 추가하면 사유를 남기고, 실제 파일과 더 이상 일치하지 않으면 실패시킨다.
  const excludedConfigResources = new Map();
  for (const [excludedPath, reason] of excludedConfigResources) {
    assert.match(reason, /\S/u, `config guard exclusion ${excludedPath} needs a reason`);
    assert.equal(configFiles.includes(excludedPath), true, `stale config guard exclusion ${excludedPath}`);
  }
  const scannedConfigFiles = configFiles.filter((path) => !excludedConfigResources.has(path));
  assert.ok(scannedConfigFiles.length > 0, "expected configuration resources to scan");
  for (const path of scannedConfigFiles) {
    assertUnusedApisAbsent(read(path), `backend config resource ${path}`);
  }
});

test("backend/osv-scanner.toml exceptions stay time-boxed, justified, tracked, and unique", () => {
  const osv = read("backend/osv-scanner.toml");
  const blocks = osv.split("[[IgnoredVulns]]").slice(1);
  assert.ok(blocks.length >= 1, "expected current backend exception entries");
  const ids = new Set();
  for (const block of blocks) {
    const id = /^id = "(GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})"$/mu.exec(block)?.[1];
    assert.ok(id, "each OSV exception needs one GHSA id");
    assert.equal(ids.has(id), false, `duplicate OSV exception ${id}`);
    ids.add(id);
    assert.match(block, /^ignoreUntil = 2027-02-05$/mu);
    const reason = /^reason = "([^"]{20,})"$/mu.exec(block)?.[1];
    assert.ok(reason, `OSV exception ${id} needs a reviewed reason`);
    assert.match(reason, /\(#\d+\)/u, `OSV exception ${id} needs a tracking issue`);
    assert.match(reason, /Spring Boot 4 이전 전 재검토/u, `OSV exception ${id} needs a Boot 4 review trigger`);
  }
  for (const id of [
    "GHSA-qrf8-rpgm-gx6r",
    "GHSA-jvvm-h938-83p5",
  ]) {
    assert.equal(ids.has(id), true, `${id} must remain explicitly reviewed`);
  }
  for (const resolvedId of [
    "GHSA-53cv-4frm-9p27",
    "GHSA-5jp2-w3vg-5w3x",
    "GHSA-p9xf-3946-vr35",
    "GHSA-vj7f-9q44-g5xv",
    "GHSA-96vf-qc2m-7q49",
    "GHSA-cqhh-73qg-8434",
    "GHSA-j9f9-w8pj-32f8",
    "GHSA-pc63-qcmh-9cmg",
    "GHSA-549f-4rpc-3rw9",
  ]) {
    assert.equal(ids.has(resolvedId), false, `${resolvedId} is fixed by eGovFrame 5.1.0 and must not be ignored`);
  }
});

const isValidIsoCalendarDate = (value) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const currentUtcDate = () => new Date().toISOString().slice(0, 10);

const validateTrivyIgnoreExpiry = (yamlText, { today = currentUtcDate() } = {}) => {
  const allowedSections = new Set(["vulnerabilities", "misconfigurations", "secrets", "licenses"]);
  const parsed = new Map([...allowedSections].map((section) => [section, []]));
  const lines = yamlText.split(/\r?\n/u);
  let currentSection = null;
  let currentEntry = null;
  let currentListKey = null;

  const flushEntry = () => {
    if (!currentEntry) return;
    if (!currentEntry.id) {
      throw new Error(`trivyignore ${currentSection} entry is missing id`);
    }
    if (!currentEntry.expiredAt || !isValidIsoCalendarDate(currentEntry.expiredAt)) {
      throw new Error(`trivyignore ${currentSection}/${currentEntry.id} requires valid calendar expired_at (YYYY-MM-DD)`);
    }
    if (today !== null && currentEntry.expiredAt <= today) {
      throw new Error(`trivyignore ${currentSection}/${currentEntry.id} is expired (${currentEntry.expiredAt} <= ${today})`);
    }
    if (!currentEntry.statement || currentEntry.statement.length < 20) {
      throw new Error(`trivyignore ${currentSection}/${currentEntry.id} requires a non-trivial statement`);
    }
    if (currentSection === "vulnerabilities" && currentEntry.purls.length === 0) {
      throw new Error(`trivyignore vulnerabilities/${currentEntry.id} requires at least one purl`);
    }
    if (currentSection === "misconfigurations" && currentEntry.paths.length === 0) {
      throw new Error(`trivyignore misconfigurations/${currentEntry.id} requires at least one path`);
    }
    const sectionEntries = parsed.get(currentSection);
    if (sectionEntries.some((entry) => entry.id === currentEntry.id)) {
      throw new Error(`duplicate trivyignore entry ${currentSection}/${currentEntry.id}`);
    }
    sectionEntries.push(currentEntry);
    currentEntry = null;
    currentListKey = null;
  };

  for (const rawLine of lines) {
    if (/^\s*(?:#.*)?$/u.test(rawLine)) continue;
    const sectionMatch = /^([a-z_]+):\s*$/u.exec(rawLine);
    if (sectionMatch) {
      flushEntry();
      const section = sectionMatch[1];
      if (!allowedSections.has(section)) {
        throw new Error(`unexpected trivyignore section: ${section}`);
      }
      currentSection = section;
      continue;
    }
    if (!currentSection) {
      throw new Error(`trivyignore content outside section: ${rawLine}`);
    }
    const idMatch = /^  - id:\s*(\S+)\s*$/u.exec(rawLine);
    if (idMatch) {
      flushEntry();
      currentEntry = { id: idMatch[1], expiredAt: null, statement: null, purls: [], paths: [] };
      continue;
    }
    if (!currentEntry) {
      throw new Error(`trivyignore field before entry id: ${rawLine}`);
    }
    const listHeader = /^    (purls|paths):\s*$/u.exec(rawLine);
    if (listHeader) {
      currentListKey = listHeader[1];
      continue;
    }
    const listItem = /^      - (\S+)\s*$/u.exec(rawLine);
    if (listItem && currentListKey) {
      currentEntry[currentListKey].push(listItem[1]);
      continue;
    }
    const expiredMatch = /^    expired_at:\s*(\S+)\s*$/u.exec(rawLine);
    if (expiredMatch) {
      currentListKey = null;
      currentEntry.expiredAt = expiredMatch[1];
      continue;
    }
    const statementMatch = /^    statement:\s*"([^"]+)"\s*$/u.exec(rawLine);
    if (statementMatch) {
      currentListKey = null;
      currentEntry.statement = statementMatch[1];
      continue;
    }
    throw new Error(`unsupported trivyignore line in ${currentSection}/${currentEntry.id}: ${rawLine}`);
  }
  flushEntry();
  return parsed;
};

const validateOsvScannerExpiry = (tomlText, { today = currentUtcDate() } = {}) => {
  const entries = [];
  const ids = new Set();
  for (const block of tomlText.split("[[IgnoredVulns]]").slice(1)) {
    const id = /^id = "([^"]+)"$/mu.exec(block)?.[1];
    if (!id) throw new Error("osv-scanner entry is missing id");
    if (ids.has(id)) throw new Error(`duplicate osv-scanner entry ${id}`);
    ids.add(id);
    const ignoreUntil = /^ignoreUntil = (\S+)$/mu.exec(block)?.[1];
    if (!ignoreUntil || !isValidIsoCalendarDate(ignoreUntil)) {
      throw new Error(`osv-scanner ${id} requires valid calendar ignoreUntil (YYYY-MM-DD)`);
    }
    if (today !== null && ignoreUntil <= today) {
      throw new Error(`osv-scanner ${id} is expired (${ignoreUntil} <= ${today})`);
    }
    const reason = /^reason = "([^"]{20,})"$/mu.exec(block)?.[1];
    if (!reason) throw new Error(`osv-scanner ${id} requires a non-trivial reason`);
    entries.push({ id, ignoreUntil, reason });
  }
  return entries;
};

test(".trivyignore.yaml misconfiguration exceptions stay path-scoped, time-boxed, and justified", () => {
  const ignore = read(".trivyignore.yaml");
  const misconfigSection = ignore.slice(ignore.indexOf("misconfigurations:"));
  assert.match(
    misconfigSection,
    /^misconfigurations:\n  - id: KSV-0056\n    paths:\n      - infra\/homeserver\/k3s\/00-namespace-rbac\.yaml\n    expired_at: 2027-02-06\n    statement: "[^"]{20,}"\n  - id: KSV-0014\n    paths:\n      - infra\/homeserver\/k3s\/10-data\.yaml\n    expired_at: 2027-02-06\n    statement: "[^"]{20,}"\n$/u,
  );
  assert.match(ignore, /KSV-0056\n    paths:\n      - infra\/homeserver\/k3s\/00-namespace-rbac\.yaml\n    expired_at: 2027-02-06/);
  assert.match(ignore, /KSV-0014\n    paths:\n      - infra\/homeserver\/k3s\/10-data\.yaml\n    expired_at: 2027-02-06/);
});

test("security ignore expiry guard rejects missing, malformed, or expired dates across all Trivy and OSV sections", () => {
  const ignore = read(".trivyignore.yaml");
  const osv = read("backend/osv-scanner.toml");

  const parsedTrivy = validateTrivyIgnoreExpiry(ignore);
  assert.equal(parsedTrivy.get("vulnerabilities").length, 2);
  assert.equal(parsedTrivy.get("misconfigurations").length, 2);
  assert.equal(parsedTrivy.get("secrets").length, 0);
  assert.equal(parsedTrivy.get("licenses").length, 0);

  const parsedOsv = validateOsvScannerExpiry(osv);
  assert.equal(parsedOsv.length, 2);

  const today = currentUtcDate();
  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore.replace("expired_at: 2027-02-05", `expired_at: ${today}`)),
    /is expired/,
    "default trivyignore expiry check must use current UTC date",
  );
  assert.throws(
    () => validateOsvScannerExpiry(osv.replace("ignoreUntil = 2027-02-05", `ignoreUntil = ${today}`)),
    /is expired/,
    "default osv-scanner expiry check must use current UTC date",
  );

  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore.replace("    expired_at: 2027-02-06\n", "")),
    /requires valid calendar expired_at/,
    "misconfiguration without expired_at must fail closed",
  );
  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore.replace("    expired_at: 2027-02-05\n", "")),
    /requires valid calendar expired_at/,
    "vulnerability without expired_at must fail closed",
  );
  assert.throws(
    () =>
      validateTrivyIgnoreExpiry(
        `${ignore}\nsecrets:\n  - id: generic-api-key\n    statement: "unbounded secret exception should never pass without expiry"\n`,
      ),
    /requires valid calendar expired_at/,
    "secrets entry without expired_at must fail closed",
  );
  assert.throws(
    () =>
      validateTrivyIgnoreExpiry(
        `${ignore}\nlicenses:\n  - id: GPL-3.0\n    statement: "unbounded license exception should never pass without expiry"\n`,
      ),
    /requires valid calendar expired_at/,
    "licenses entry without expired_at must fail closed",
  );
  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore.replace("expired_at: 2027-02-06", "expired_at: 2027-02-30")),
    /requires valid calendar expired_at/,
    "malformed calendar date in trivyignore must fail closed",
  );
  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore, { today: "2027-02-05" }),
    /is expired/,
    "expired trivyignore vulnerability must fail closed at expiry date",
  );
  assert.throws(
    () => validateTrivyIgnoreExpiry(ignore.slice(ignore.indexOf("misconfigurations:")), { today: "2027-02-06" }),
    /is expired/,
    "expired trivyignore misconfiguration must fail closed at expiry date",
  );
  assert.throws(
    () => validateTrivyIgnoreExpiry(`${ignore}\nunknown_section:\n  - id: X-1\n`),
    /unexpected trivyignore section/,
    "unknown trivyignore section must fail closed",
  );

  assert.throws(
    () => validateOsvScannerExpiry(osv.replace("ignoreUntil = 2027-02-05\n", "")),
    /requires valid calendar ignoreUntil/,
    "osv-scanner entry without ignoreUntil must fail closed",
  );
  assert.throws(
    () => validateOsvScannerExpiry(osv.replace("ignoreUntil = 2027-02-05", "ignoreUntil = 2027-02-30")),
    /requires valid calendar ignoreUntil/,
    "malformed calendar date in osv-scanner must fail closed",
  );
  assert.throws(
    () => validateOsvScannerExpiry(osv, { today: "2027-02-05" }),
    /is expired/,
    "expired osv-scanner entry must fail closed at expiry date",
  );
});

test("root SonarCloud Automatic Analysis excludes mobile and backend and notifies Slack on check_run failure", () => {
  const props = read(".sonarcloud.properties");
  assert.match(props, /apps\/mobile\/\*\*/);
  assert.match(props, /backend\/\*\*/);

  const workflow = read(".github/workflows/sonarcloud.yml");
  assert.match(workflow, /check_run:\n    types:\n      - completed/);
  assert.match(workflow, /github\.event\.check_run\.app\.slug == 'sonarqubecloud'/);
  assert.match(workflow, /github\.event\.check_run\.name == 'SonarCloud Code Analysis'/);
  assert.match(workflow, /github\.event\.check_run\.check_suite\.head_branch == 'main'/);
  assert.match(workflow, /toJSON\(github\.event\.check_run\.pull_requests\) == '\[\]'/);
  assert.match(workflow, /github\.event_name != 'check_run'/);
});
