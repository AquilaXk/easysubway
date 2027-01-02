#!/usr/bin/env node
// Backend CI 실행 범위 분류와 결과 집계 (Backend #416).
//
// pull_request에서 PR이 바꾼 경로(merge commit의 first parent 대비)가 모두 아래 LIGHT 규칙에
// 들면 무거운 단계(Gradle test·JaCoCo·coverage gate·SpotBugs·Sonar·image preflight)를 건너뛰고
// Node 계약 단계만 실행한다. 규칙에 없는 경로는 무거운 단계를 실행한다(보수적 기본값).
// push·workflow_dispatch는 항상 전체 실행이다. 집계 job `Backend CI`는 verify-jobs로
// 실행 대상 job이 모두 success인지, 범위 밖이면 skipped인지 확인하고 skipped-by-scope를 기록한다.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { isMainModule } from '../lib/is-main-module.mjs';

const fail = (message) => { throw new Error(`backend CI scope: ${message}`); };

// 경로 표에서 light가 아닌 경로는 heavy다. .github/actions/** (backend-setup composite)는 Gradle job의 환경을 정하므로 어떤 light 패턴과도 겹치지 않아야 한다.
// Node 계약 테스트만으로 검증되는 경로. 여기 없는 경로는 모두 무거운 단계 대상이다.
export const LIGHT_PATHS = [
  { pattern: /^README(?:\.ko)?\.md$/, reason: 'product README' },
  { pattern: /^SECURITY\.md$/, reason: 'security policy' },
  { pattern: /^THIRD_PARTY_NOTICES\.md$/, reason: 'third-party notices' },
  { pattern: /^\.github\/dependabot\.yml$/, reason: 'Dependabot configuration' },
  { pattern: /^\.github\/workflows\/(?!backend-ci\.ya?ml$)[^/]+\.ya?ml$/, reason: 'workflow other than Backend CI (Node workflow contracts)' },
  { pattern: /^apps\/mobile\/[^\0]+$/, reason: 'mobile workspace outside Backend CI' },
  { pattern: /^infra\/[^\0]+$/, reason: 'platform infrastructure outside Backend CI' },
  { pattern: /^release\/[^\0]+$/, reason: 'release governance outside Backend CI' },
  { pattern: /^tools\/(?:datapack|route-map|mobile|platform|deploy|ops|design|release|security|realtime|routes|qa|repo)\/[^\0]+$/, reason: 'Node-only or non-backend monorepo tooling' },
  { pattern: /^tools\/ci\/(?!backend-)[^/]+$/, reason: 'Node-only CI tooling outside backend gates' },
  { pattern: /^contracts\/(?:documentation|mobile|datapack|platform|release|repo|env|workspaces)\/[^\0]+$/, reason: 'non-backend monorepo contracts' },
  { pattern: /^package\.json$/, reason: 'Node test scripts' },
  { pattern: /^\.nvmrc$/, reason: 'Node version' },
];

// Backend contracts lane이 읽지 않는 순수 타 영역 경로.
// backend/**, contracts/(api|bundles|route)/**, tools/ci/**, tools/routes/**, tools/realtime/**,
// tools/lib/**, .github/**, README*/SECURITY/THIRD_PARTY_NOTICES, package.json, .nvmrc는 보수적으로 실행한다.
export const CONTRACTS_SKIP_PATHS = [
  { pattern: /^apps\/mobile\/[^\0]+$/, reason: 'mobile workspace outside Backend contracts' },
  { pattern: /^infra\/[^\0]+$/, reason: 'platform infrastructure outside Backend contracts' },
  { pattern: /^release\/[^\0]+$/, reason: 'release governance outside Backend contracts' },
  { pattern: /^tools\/(?:datapack|route-map|mobile|platform|deploy|ops|design|release|qa|repo|security)\/[^\0]+$/, reason: 'non-backend monorepo tooling' },
  { pattern: /^contracts\/(?:documentation|mobile|datapack|platform|release|repo|env|workspaces)\/[^\0]+$/, reason: 'non-backend monorepo contracts' },
];

const OSV_REQUIRED_EXACT = new Set([
  'backend/gradle.lockfile',
  'backend/osv-scanner.toml',
  'backend/build.gradle',
  'backend/build.gradle.kts',
  'backend/settings.gradle',
  'backend/settings.gradle.kts',
  'tools/qa/package-lock.json',
  'tools/qa/package.json',
  '.github/workflows/backend-ci.yml',
  'tools/ci/backend-ci-lifecycle.mjs',
  'tools/ci/backend-ci-scope.mjs',
  'backend/quality/ci-execution-control.json',
]);

export function isContractsSkipPath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.startsWith('/') || path.split('/').includes('..')) fail(`invalid changed path ${JSON.stringify(path)}`);
  return CONTRACTS_SKIP_PATHS.some(({ pattern }) => pattern.test(path));
}

export function isOsvRequiredPath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.startsWith('/') || path.split('/').includes('..')) fail(`invalid changed path ${JSON.stringify(path)}`);
  if (OSV_REQUIRED_EXACT.has(path)) return true;
  if (/^\.github\/actions\//.test(path)) return true;
  return false;
}

export function classifyPath(path) {
  if (typeof path !== 'string' || path.length === 0 || path.startsWith('/') || path.split('/').includes('..')) fail(`invalid changed path ${JSON.stringify(path)}`);
  const light = LIGHT_PATHS.find(({ pattern }) => pattern.test(path));
  return light ? { path, heavy: false, reason: light.reason } : { path, heavy: true, reason: 'backend build, gate, or unclassified path' };
}

export function classifyChanges({ event, paths }) {
  if (event !== 'pull_request') return { heavy: true, contracts: true, osv: true, reason: `${event} always runs the full Backend CI`, paths: [] };
  if (!Array.isArray(paths)) fail('changed paths are required for pull_request');
  if (paths.length === 0) return { heavy: true, contracts: true, osv: true, reason: 'no changed paths were detected; running the full Backend CI', paths: [] };
  const classified = paths.map(classifyPath);
  const heavy = classified.some((entry) => entry.heavy);
  const contracts = heavy || paths.some((changed) => !isContractsSkipPath(changed));
  const osv = paths.some((changed) => isOsvRequiredPath(changed));
  return { heavy, contracts, osv, reason: heavy ? 'backend build, gate, or unclassified path changed' : 'only Node-contract paths changed', paths: classified };
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function changedPathsFromMergeCommit(run = git) {
  const parents = run(['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ');
  if (parents.length !== 3 || !parents.every((sha) => /^[a-f0-9]{40}$/.test(sha))) fail('pull_request checkout must be a two-parent merge commit');
  return run(['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD']).split('\0').filter((path) => path.length > 0);
}

const RESULTS = ['success', 'failure', 'cancelled', 'skipped'];
export function verifyJobs({ event, needs }) {
  if (needs === null || typeof needs !== 'object' || Array.isArray(needs)) fail('needs must be an object');
  const result = (job) => {
    const value = needs[job]?.result;
    if (!RESULTS.includes(value)) fail(`${job} result is missing`);
    return value;
  };
  if (result('scope') !== 'success') fail('scope job did not succeed');
  const heavyOutput = needs.scope.outputs?.heavy;
  if (heavyOutput !== 'true' && heavyOutput !== 'false') fail('scope heavy output is missing');
  const heavy = heavyOutput === 'true';
  const contractsOutput = needs.scope.outputs?.contracts ?? 'true';
  if (contractsOutput !== 'true' && contractsOutput !== 'false') fail('scope contracts output is invalid');
  const contracts = contractsOutput === 'true';
  if (event !== 'pull_request' && (!heavy || !contracts)) fail(`${event} must run the full Backend CI`);
  if (heavy && !contracts) fail('backend-contracts cannot be skipped when heavy is true');
  const contractsResult = result('backend-contracts');
  if (contracts && contractsResult !== 'success') fail('backend-contracts did not succeed');
  if (!contracts && contractsResult !== 'skipped') fail(`backend-contracts is out of scope but ended ${contractsResult}`);
  const lines = ['## Backend CI scope', '', `- event: ${event}`, `- heavy: ${heavy}`, `- contracts: ${contracts}`, `- backend-contracts: ${contracts ? contractsResult : 'skipped-by-scope'}`];
  for (const job of ['backend-test', 'backend-spotbugs']) {
    const value = result(job);
    if (heavy && value !== 'success') fail(`${job} is in scope but ended ${value}`);
    if (!heavy && value !== 'skipped') fail(`${job} is out of scope but ended ${value}`);
    lines.push(`- ${job}: ${heavy ? value : 'skipped-by-scope'}`);
  }
  return { heavy, contracts, summary: `${lines.join('\n')}\n` };
}

const options = (values) => {
  if (values.length % 2 !== 0) fail('named options required');
  const result = {};
  for (let index = 0; index < values.length; index += 2) {
    if (!/^--[a-z][a-z-]*$/.test(values[index]) || Object.hasOwn(result, values[index].slice(2))) fail('options must be unique --name value pairs');
    result[values[index].slice(2)] = values[index + 1];
  }
  return result;
};

export function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv, option = options(rest);
  for (const key of ['event', 'summary']) if (!option[key]) fail(`--${key} is required`);
  if (command === 'classify') {
    if (!option.output) fail('--output is required');
    const decision = classifyChanges({ event: option.event, paths: option.event === 'pull_request' ? changedPathsFromMergeCommit() : undefined });
    appendFileSync(option.output, `heavy=${decision.heavy}\ncontracts=${decision.contracts}\nosv=${decision.osv}\n`);
    const rows = decision.paths.map(({ path, heavy, reason }) => `- ${heavy ? 'run' : 'node-only'}: \`${path}\` (${reason})`);
    appendFileSync(option.summary, `${['## Backend CI scope', '', `- heavy: ${decision.heavy} — ${decision.reason}`, `- contracts: ${decision.contracts}`, `- osv: ${decision.osv}`, ...rows].join('\n')}\n`);
    return;
  }
  if (command === 'verify-jobs') {
    if (!option.needs) fail('--needs is required');
    let needs;
    try { needs = JSON.parse(option.needs); } catch { fail('--needs must be JSON'); }
    appendFileSync(option.summary, verifyJobs({ event: option.event, needs }).summary);
    return;
  }
  fail('usage is classify or verify-jobs');
}

if (isMainModule(import.meta.url)) {
  try { main(); } catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
