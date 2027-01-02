#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import {
  ADMIN_SURFACE_INVENTORY,
  ADMIN_TEXT_SCALE_PAGES,
  OPERATOR_SURFACE_INVENTORY,
  OPERATOR_TEXT_SCALE_PAGES,
  REFLOW_PAGES,
  RETRY_WARNING_COPY,
  VIEWPORTS,
  auditPage,
  chromePath,
  dashboardKpiHierarchyCheck,
  finalizeReport,
  keyboardSmoke,
  keyboardTableCheck,
  listToolbarSheetCheck,
  login,
  masterListStatusSignalCheck,
  noCurrentWorkspaceDisclosure,
  reflowPass,
  reportQueueActionSignalCheck,
  runLoginStatePass,
  textScalePass,
} from "./admin-accessibility-qa.mjs";

const ADMIN_USER = "qa-admin";
const ADMIN_PASS = "qa-admin-pass";
const OPERATOR_USER = "qa-operator";
const OPERATOR_PASS = "qa-operator-pass";

const BASE_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; max-width: 100%; font-family: sans-serif; color: #111827; background: #ffffff; }
  main { padding: 12px; max-width: 100%; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; }
  .admin-nav-workspace-programs[hidden] { display: none; }
  .admin-table-scroll {
    max-width: 100%;
    overflow-x: auto;
    border: 1px solid #d1d5db;
  }
  .admin-table-scroll:focus {
    outline: 2px solid #1d4ed8;
    outline-offset: 2px;
  }
  .admin-table-scroll table {
    width: 760px;
    border-collapse: collapse;
  }
  .admin-table-scroll th, .admin-table-scroll td {
    padding: 8px 12px;
    border-bottom: 1px solid #e5e7eb;
    text-align: left;
    white-space: nowrap;
  }
  .admin-table-scroll tbody td:first-child {
    position: sticky;
    left: 0;
    background: #ffffff;
  }
  .admin-status::before { content: "● "; color: #15803d; }
  .admin-toolbar-filter-sheet { display: none; border: 1px solid #cbd5e1; padding: 8px; }
  .admin-toolbar-filter-sheet.is-open { display: block; }
  .bulk-actionbar button.primary { background: #1d4ed8; color: #ffffff; }
  .bulk-actionbar button.danger { background: #b91c1c; color: #ffffff; }
  .dashboard-cards { display: grid; gap: 8px; }
  .dashboard-card { border: 1px solid #d1d5db; padding: 8px; }
  .command-palette-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); }
`;

function renderShell({ title, heading, body, noCurrent = false }) {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>${BASE_CSS}</style>
</head>
<body class="has-js-ready">
  <header>
    <button type="button" class="admin-alert-bell" aria-expanded="false">알림</button>
  </header>
  <nav aria-label="통합 관리자 메뉴">
    <div class="admin-nav-scroll${noCurrent ? " is-no-current" : ""}">
      <section class="admin-nav-workspace" data-persistent="true">
        <div class="admin-nav-workspace-programs">
          <a class="admin-nav-item" href="/admin/dashboard/page">대시보드</a>
        </div>
      </section>
      <section class="admin-nav-workspace">
        <button type="button" class="admin-nav-workspace-toggle" aria-expanded="false">운영</button>
        <div class="admin-nav-workspace-programs" hidden>
          <a class="admin-nav-item" href="/admin/reports/page">제보</a>
        </div>
      </section>
      <section class="admin-nav-workspace">
        <button type="button" class="admin-nav-workspace-toggle" aria-expanded="false">데이터</button>
        <div class="admin-nav-workspace-programs" hidden>
          <a class="admin-nav-item" href="/admin/stations/page">역 목록</a>
        </div>
      </section>
    </div>
  </nav>
  <div class="command-palette-overlay" role="dialog" aria-modal="true" aria-label="통합 검색" style="display: none">
    <label for="cmd-search" class="sr-only">메뉴·역 검색</label>
    <input id="cmd-search" type="search" placeholder="메뉴·역 검색">
  </div>
  <main>
    <h1>${heading}</h1>
    ${body}
  </main>
  <script>
    document.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const overlay = document.querySelector(".command-palette-overlay");
        overlay.style.display = "block";
        document.getElementById("cmd-search").focus();
      } else if (event.key === "Escape") {
        const overlay = document.querySelector(".command-palette-overlay");
        if (overlay && overlay.style.display !== "none") {
          overlay.style.display = "none";
        }
        const sheet = document.querySelector(".admin-toolbar-filter-sheet");
        const trigger = document.querySelector(".admin-toolbar-filter-trigger");
        if (sheet && sheet.classList.contains("is-open")) {
          sheet.classList.remove("is-open");
          if (trigger) trigger.focus();
        }
      }
    });
    const bell = document.querySelector(".admin-alert-bell");
    if (bell) {
      bell.addEventListener("click", () => {
        const expanded = bell.getAttribute("aria-expanded") === "true";
        bell.setAttribute("aria-expanded", expanded ? "false" : "true");
      });
    }
    const filterTrigger = document.querySelector(".admin-toolbar-filter-trigger");
    const filterSheet = document.querySelector(".admin-toolbar-filter-sheet");
    if (filterTrigger && filterSheet) {
      filterTrigger.addEventListener("click", (event) => {
        event.stopPropagation();
        filterSheet.classList.toggle("is-open");
      });
      document.addEventListener("click", (event) => {
        if (!filterSheet.contains(event.target) && event.target !== filterTrigger) {
          filterSheet.classList.remove("is-open");
        }
      });
    }
  </script>
</body>
</html>`;
}

function renderLoginPage(title, loginPath, showError) {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
</head>
<body>
  <main>
    <h1>${title}</h1>
    ${showError ? `<div role="alert">${RETRY_WARNING_COPY}</div>` : ""}
    <form method="post" action="${loginPath}">
      <label for="username">아이디</label>
      <input id="username" name="username" type="text" required>
      <label for="password">비밀번호</label>
      <input id="password" name="password" type="password" required>
      <button type="submit">로그인</button>
    </form>
  </main>
</body>
</html>`;
}

function createFixtureServer() {
  return createServer((req, res) => {
    const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = parsedUrl.pathname;

    if (req.method === "POST" && (pathname === "/admin/login" || pathname === "/operator/login")) {
      let rawBody = "";
      req.on("data", (chunk) => {
        rawBody += chunk;
      });
      req.on("end", () => {
        const params = new URLSearchParams(rawBody);
        const username = params.get("username");
        const password = params.get("password");
        if (pathname === "/admin/login" && username === ADMIN_USER && password === ADMIN_PASS) {
          res.writeHead(302, { location: "/admin/dashboard/page" });
          res.end();
          return;
        }
        if (pathname === "/operator/login" && username === OPERATOR_USER && password === OPERATOR_PASS) {
          res.writeHead(302, { location: "/operator/accessibility-report/page" });
          res.end();
          return;
        }
        res.writeHead(302, { location: `${pathname}?error=1` });
        res.end();
      });
      return;
    }

    res.setHeader("content-type", "text/html; charset=utf-8");

    if (pathname === "/admin/login") {
      res.end(renderLoginPage("관리자 로그인", "/admin/login", parsedUrl.searchParams.get("error") === "1"));
      return;
    }
    if (pathname === "/operator/login") {
      res.end(renderLoginPage("운영기관 로그인", "/operator/login", parsedUrl.searchParams.get("error") === "1"));
      return;
    }
    if (pathname === "/admin/dashboard/page") {
      res.end(renderShell({
        title: "통합 관리자 대시보드",
        heading: "오늘의 운영 현황",
        body: `
          <section class="dashboard-metric-panel">
            <p class="section-hint">현재 값 · 최근 7일 추세 · 전일 대비</p>
            <div class="dashboard-cards">
              <article class="dashboard-card" data-metric-key="reports.pending"><h2>대기 제보</h2><p>3</p></article>
              <article class="dashboard-card" data-metric-key="facilities.broken"><h2>고장 시설</h2><p>1</p></article>
              <article class="dashboard-card" data-metric-key="collections.failed"><h2>수집 실패</h2><p>0</p></article>
            </div>
            <details class="dashboard-more">
              <summary>보조 지표 더 보기</summary>
              <div class="dashboard-cards">
                <article class="dashboard-card" data-metric-key="push.failed"><h2>푸시 누적 실패</h2><p>2</p></article>
              </div>
            </details>
          </section>
        `,
      }));
      return;
    }
    if (pathname === "/admin/search") {
      res.end(renderShell({
        title: "관리자 통합 검색",
        heading: "통합 검색",
        noCurrent: true,
        body: `<p>검색 결과 없음</p>`,
      }));
      return;
    }
    if (pathname === "/admin/stations/page") {
      res.end(renderShell({
        title: "역 마스터 목록",
        heading: "역 목록",
        body: `
          <div class="admin-table-scroll" tabindex="0" aria-label="역 목록 표">
            <table>
              <thead>
                <tr>
                  <th scope="col">역명</th>
                  <th scope="col">상태</th>
                  <th scope="col">노선</th>
                  <th scope="col">시설 수</th>
                  <th scope="col">최종 갱신</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>상록수역</td>
                  <td><span class="admin-status">정상</span></td>
                  <td>4호선</td>
                  <td>6</td>
                  <td>2027-01-02</td>
                </tr>
              </tbody>
            </table>
          </div>
        `,
      }));
      return;
    }
    if (pathname === "/admin/reports/page") {
      res.end(renderShell({
        title: "제보 확인 대기열",
        heading: "제보 확인 대기열",
        body: `
          <div class="admin-list-toolbar">
            <button type="button" class="admin-toolbar-filter-trigger">필터</button>
            <div class="admin-toolbar-filter-sheet">
              <label for="report-filter-query">검색어</label>
              <input id="report-filter-query" type="text" value="">
            </div>
          </div>
          <div class="bulk-actionbar">
            <button type="button" name="decision" value="ACCEPT" class="primary">승인</button>
            <button type="button" name="decision" value="REJECT" class="danger">반려</button>
          </div>
          <a class="report-thumb" href="/admin/reports/rep-1/photo/original">제보 사진 원본 보기</a>
        `,
      }));
      return;
    }
    if (pathname === "/admin/stations/station-sangnoksu/page" || pathname === "/admin/datapack/pipeline/page") {
      res.end(renderShell({
        title: pathname.includes("datapack") ? "데이터팩 파이프라인" : "상록수역 상세",
        heading: pathname.includes("datapack") ? "데이터팩 파이프라인" : "상록수역 상세",
        body: `<section><p>정상 상태</p></section>`,
      }));
      return;
    }
    if (pathname === "/operator/accessibility-report/page") {
      res.end(renderShell({
        title: "운영기관 접근성 리포트",
        heading: "접근성 리포트",
        body: `
          <section>
            <canvas id="accessibility-trend" role="img" aria-label="접근성 추세 차트" data-operator-chart-table="accessibility-trend-table" width="240" height="80"></canvas>
            <table id="accessibility-trend-table">
              <thead><tr><th scope="col">날짜</th><th scope="col">정상 비율</th></tr></thead>
              <tbody><tr><td>2027-01-02</td><td>99%</td></tr></tbody>
            </table>
          </section>
        `,
      }));
      return;
    }
    if (pathname === "/qa/axe-violation") {
      res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Axe Violation</title></head><body><main><h1>Broken</h1><button type="button"></button></main></body></html>`);
      return;
    }
    if (pathname === "/qa/reflow-violation") {
      res.end(`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Reflow Violation</title></head><body style="margin:0"><main><div style="width:640px;height:40px">overflow</div></main></body></html>`);
      return;
    }

    res.statusCode = 404;
    res.end("<!doctype html><html lang=\"ko\"><head><title>Not Found</title></head><body><main><h1>Not Found</h1></main></body></html>");
  });
}

function emptyReport(baseUrl) {
  return {
    baseUrl,
    generatedAt: new Date().toISOString(),
    viewports: VIEWPORTS,
    axe: [],
    screenshots: [],
    keyboard: [],
    noJs: [],
    charts: [],
    axTree: [],
    textScale: [],
    reflow: [],
    loginStates: [],
    loginParity: null,
  };
}

async function run() {
  assert.ok(Array.isArray(ADMIN_SURFACE_INVENTORY) && ADMIN_SURFACE_INVENTORY.length > 0);
  assert.ok(Array.isArray(OPERATOR_SURFACE_INVENTORY) && OPERATOR_SURFACE_INVENTORY.length > 0);

  const server = createFixtureServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const outputDir = await mkdtemp(path.join(tmpdir(), "admin-qa-smoke-"));
  const browser = await chromium.launch({
    executablePath: chromePath(),
    headless: true,
    args: process.env.ADMIN_QA_CHROME_NO_SANDBOX === "1" ? ["--no-sandbox"] : [],
  });

  try {
    // 1. Positive end-to-end execution of the real QA harness passes & finalizeReport
    const report = emptyReport(baseUrl);
    const adminContext = await browser.newContext({ viewport: VIEWPORTS[0] });
    try {
      const page = await adminContext.newPage();
      await login(page, baseUrl, "/admin/login", ADMIN_USER, ADMIN_PASS);
      await auditPage(page, baseUrl, outputDir, "/admin/dashboard/page", "dashboard-smoke", report);
      await keyboardSmoke(page, baseUrl, report);
      await dashboardKpiHierarchyCheck(page, baseUrl, report);
      await noCurrentWorkspaceDisclosure(page, baseUrl, report);
      await keyboardTableCheck(page, baseUrl, report);
      await masterListStatusSignalCheck(page, baseUrl, report);
      await reportQueueActionSignalCheck(page, baseUrl, report);
      await listToolbarSheetCheck(page, baseUrl, report);
      await textScalePass(page, baseUrl, outputDir, report, ADMIN_TEXT_SCALE_PAGES);
      await reflowPass(page, baseUrl, outputDir, report, REFLOW_PAGES);
    } finally {
      await adminContext.close();
    }

    const operatorContext = await browser.newContext({ viewport: VIEWPORTS[0] });
    try {
      const operatorPage = await operatorContext.newPage();
      await login(operatorPage, baseUrl, "/operator/login", OPERATOR_USER, OPERATOR_PASS);
      await auditPage(operatorPage, baseUrl, outputDir, "/operator/accessibility-report/page", "operator-smoke", report);
      await textScalePass(operatorPage, baseUrl, outputDir, report, OPERATOR_TEXT_SCALE_PAGES);
    } finally {
      await operatorContext.close();
    }

    await runLoginStatePass(browser, baseUrl, outputDir, report);
    finalizeReport(report);

    assert.equal(
      report.blockingViolations.length,
      0,
      `expected 0 blocking violations on clean fixture suite, got ${JSON.stringify(report.blockingViolations)}`,
    );
    assert.equal(report.summary.loginParityOk, true, "expected admin/operator login parity to pass");
    assert.equal(report.summary.reflowChecks, REFLOW_PAGES.length);
    assert.equal(report.summary.reflowHorizontalScrollFailures, 0);
    assert.equal(report.summary.chartChecks, 1);
    assert.ok(report.summary.keyboardChecks >= 8, `expected >=8 keyboard/DOM checks, got ${report.summary.keyboardChecks}`);

    // 2. Fail-closed negative checks: real Axe violation, 320px reflow violation, missing KPI check
    const negativeReport = emptyReport(baseUrl);
    const negativeContext = await browser.newContext({ viewport: VIEWPORTS[0] });
    try {
      const negPage = await negativeContext.newPage();
      await auditPage(negPage, baseUrl, outputDir, "/qa/axe-violation", "axe-violation", negativeReport);
      await reflowPass(negPage, baseUrl, outputDir, negativeReport, [["/qa/reflow-violation", "reflow-violation"]]);
    } finally {
      await negativeContext.close();
    }
    finalizeReport(negativeReport);

    const violationIds = negativeReport.blockingViolations.map((entry) => entry.id);
    assert.ok(
      violationIds.includes("button-name"),
      `expected axe-core button-name blocking violation, got ${JSON.stringify(violationIds)}`,
    );
    assert.ok(
      violationIds.includes("reflow-400-horizontal-scroll"),
      `expected reflow-400-horizontal-scroll blocking violation, got ${JSON.stringify(violationIds)}`,
    );
    assert.ok(
      violationIds.includes("dashboard-kpi-hierarchy-missing"),
      `expected dashboard-kpi-hierarchy-missing blocking violation, got ${JSON.stringify(violationIds)}`,
    );

    console.log(
      `admin accessibility QA Playwright smoke ok: checks=${report.summary.keyboardChecks} reflow=${report.summary.reflowChecks} textScale=${report.summary.textScaleChecks} charts=${report.summary.chartChecks} negativeViolations=${violationIds.length}`,
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(outputDir, { recursive: true, force: true });
  }
}

run().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exitCode = 1;
});
