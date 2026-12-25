// GitHub hosted runner는 4 vCPU다. 한 job 안에서 그보다 많은 test 프로세스를 돌리지 않는다.
export const MAX_WORKERS_LIMIT = 4;
// 한 파일이 이 시간보다 길면(기록된 durationMs 기준) top-level test 이름으로 나눠 병렬 실행한다.
export const PARTITION_TARGET_MS = 120_000;

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'else',
  'in',
  'instanceof',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

export function compareStrings(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function startsRegexLiteral(output) {
  const prefix = output.trimEnd();
  if (prefix.length === 0) return true;
  if ('([{:;,=!?&|+-*%^~<>/'.includes(prefix.at(-1))) return true;
  const previousWord = /([A-Za-z_$][A-Za-z0-9_$]*)$/u.exec(prefix)?.[1];
  return REGEX_PREFIX_KEYWORDS.has(previousWord);
}

export function executableJavaScript(source) {
  let output = '';
  let state = 'code';
  let escaped = false;
  let regexCharacterClass = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (state === 'code') {
      if (character === '/' && next === '/') {
        state = 'line-comment';
        output += '  ';
        index += 1;
      } else if (character === '/' && next === '*') {
        state = 'block-comment';
        output += '  ';
        index += 1;
      } else if (character === '/' && startsRegexLiteral(output)) {
        state = 'regex';
        escaped = false;
        regexCharacterClass = false;
        output += ' ';
      } else if (character === "'") {
        state = 'single-quote';
        escaped = false;
        output += ' ';
      } else if (character === '"') {
        state = 'double-quote';
        escaped = false;
        output += ' ';
      } else if (character === '`') {
        state = 'template';
        escaped = false;
        output += ' ';
      } else {
        output += character;
      }
      continue;
    }

    if (state === 'regex') {
      output += character === '\n' ? '\n' : ' ';
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '[') {
        regexCharacterClass = true;
      } else if (character === ']') {
        regexCharacterClass = false;
      } else if (character === '/' && !regexCharacterClass) {
        state = 'code';
      } else if (character === '\n') {
        state = 'code';
      }
      continue;
    }

    if (state === 'line-comment') {
      if (character === '\n') {
        state = 'code';
        output += '\n';
      } else {
        output += ' ';
      }
      continue;
    }
    if (state === 'block-comment') {
      if (character === '*' && next === '/') {
        state = 'code';
        output += '  ';
        index += 1;
      } else {
        output += character === '\n' ? '\n' : ' ';
      }
      continue;
    }

    output += character === '\n' ? '\n' : ' ';
    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === '\\') {
      escaped = true;
      continue;
    }
    if (
      (state === 'single-quote' && character === "'") ||
      (state === 'double-quote' && character === '"') ||
      (state === 'template' && character === '`')
    ) {
      state = 'code';
    }
  }
  return output;
}

export function hasForbiddenSelection(source) {
  const executable = executableJavaScript(source);
  return (
    /\b(?:test|it|describe)\s*\.\s*(?:skip|only)\s*\(/.test(executable) ||
    /\b(?:skip|only)\s*:\s*true\b/.test(executable)
  );
}

export function buildDurationShards(entries, shardCount) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error('shard count must be a positive integer');
  }
  if (entries.length < shardCount) throw new Error('empty shard would be created');

  const ordered = [...entries].sort(
    (left, right) => right.durationMs - left.durationMs || compareStrings(left.path, right.path),
  );
  const shards = Array.from({ length: shardCount }, (_, index) => ({
    index: index + 1,
    estimatedDurationMs: 0,
    tests: [],
  }));

  for (const entry of ordered) {
    if (!Number.isFinite(entry.durationMs) || entry.durationMs <= 0) {
      throw new Error(`invalid duration for ${entry.path}`);
    }
    const target = [...shards].sort(
      (left, right) =>
        left.estimatedDurationMs - right.estimatedDurationMs || left.index - right.index,
    )[0];
    target.tests.push(entry.path);
    target.estimatedDurationMs += entry.durationMs;
  }

  for (const shard of shards) shard.tests.sort(compareStrings);
  return shards;
}

export function selectDurationShard(entries, shardCount, shardIndex) {
  const shards = buildDurationShards(entries, shardCount);
  if (!Number.isInteger(shardIndex) || shardIndex < 1 || shardIndex > shardCount) {
    throw new Error(`shard index must be between 1 and ${shardCount}`);
  }
  return shards[shardIndex - 1];
}

export function parseMaxWorkers(value) {
  const parsed = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_WORKERS_LIMIT) {
    throw new Error(`--max-workers must be an integer from 1 to ${MAX_WORKERS_LIMIT}`);
  }
  return parsed;
}

function decodeStringLiteral(source, start) {
  const quote = source[start];
  if (quote !== '"' && quote !== "'") return null;
  let value = '';
  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index];
    if (character === quote) return { value, end: index + 1 };
    if (character === '\n') return null;
    if (character !== '\\') {
      value += character;
      continue;
    }
    const next = source[index + 1];
    const simple = { n: '\n', t: '\t', r: '\r', '\\': '\\', '"': '"', "'": "'", '0': '\0' };
    if (Object.hasOwn(simple, next)) {
      value += simple[next];
      index += 1;
    } else if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(index + 2, index + 6))) {
      value += String.fromCharCode(Number.parseInt(source.slice(index + 2, index + 6), 16));
      index += 5;
    } else {
      return null;
    }
  }
  return null;
}

// 한 파일의 top-level test 이름을 정적으로 읽는다. 이름 목록이 파일의 top-level test 전체라고
// 확신할 수 있는 모양일 때만 이름을 돌려준다(default import `test`, 0열 `test("literal", ...)`
// 호출뿐, top-level suite·hook·test 멤버 호출 없음). 그 밖에는 null이고 파일 전체를 한 번에
// 실행한다. 정적 판정이 놓친 test는 실행 시 remainder 검사가 드러낸다.
export function extractTopLevelTestNames(source) {
  const refuse = (reason) => ({ names: null, reason });
  const imports = source.match(/^import[^;]*from\s+["']node:test["'];?\s*$/gm) ?? [];
  if (imports.length !== 1 || !/^import test from ["']node:test["'];?\s*$/.test(imports[0])) {
    return refuse('node:test must be a single default import named test');
  }
  const executable = executableJavaScript(source);
  if (/^(?:describe|suite|it|before|after|beforeEach|afterEach)\s*\(/m.test(executable)) {
    return refuse('top-level hook or suite is not partitionable');
  }
  if (/(?:^|[^.\w$])test\s*\.\s*[A-Za-z_$]/.test(executable)) {
    return refuse('test member calls are not partitionable');
  }
  const names = [];
  for (const match of executable.matchAll(/(^|[^.\w$])test\s*\(/gm)) {
    const callStart = match.index + match[1].length;
    const lineStart = executable.lastIndexOf('\n', callStart - 1) + 1;
    if (callStart !== lineStart) return refuse('every test call must start at column 0');
    let cursor = callStart + match[0].length - match[1].length;
    while (/\s/.test(source[cursor] ?? '')) cursor += 1;
    const literal = decodeStringLiteral(source, cursor);
    if (literal === null) return refuse('top-level test name must be a plain string literal');
    let after = literal.end;
    while (/\s/.test(source[after] ?? '')) after += 1;
    if (source[after] !== ',' && source[after] !== ')') {
      return refuse('top-level test name must be a plain string literal');
    }
    names.push(literal.value);
  }
  if (names.length === 0) return refuse('no top-level tests');
  return { names, reason: null };
}

// 실행 그룹: 파일 하나가 하나의 그룹이다. 긴 파일은 정적으로 읽은 top-level test 이름을
// 라운드로빈으로 나눈 partition 여러 개로 실행한다. CI shard 배정은 그룹(파일) 단위라서 한
// 파일의 partition은 항상 같은 job 안에 모이고, 그 job이 이름 집합을 대조한다.
export function buildExecutionGroups(
  entries,
  { maxWorkers, sources, partitionTargetMs = PARTITION_TARGET_MS },
) {
  return entries.map(({ path, durationMs }) => {
    const group = { path, durationMs, partitions: null };
    const wanted = Math.min(maxWorkers, Math.ceil(durationMs / partitionTargetMs));
    if (maxWorkers < 2 || wanted < 2) return group;
    if (typeof sources?.[path] !== 'string') throw new Error(`missing test source: ${path}`);
    const { names } = extractTopLevelTestNames(sources[path]);
    if (names === null || names.length < 2) return group;
    const count = Math.min(wanted, names.length);
    const partitions = Array.from({ length: count }, (_, index) => ({ index: index + 1, names: [] }));
    names.forEach((name, index) => partitions[index % count].names.push(name));
    return { ...group, partitions };
  });
}

export function planWorkerUnits(groups) {
  const units = [];
  for (const group of groups) {
    if (group.partitions === null) {
      units.push({ path: group.path, partition: null, estimatedDurationMs: group.durationMs });
      continue;
    }
    for (const partition of group.partitions) {
      units.push({
        path: group.path,
        partition,
        estimatedDurationMs: Math.max(1, Math.round(group.durationMs / group.partitions.length)),
      });
    }
  }
  return units.sort(
    (left, right) =>
      right.estimatedDurationMs - left.estimatedDurationMs ||
      compareStrings(left.path, right.path) ||
      (left.partition?.index ?? 0) - (right.partition?.index ?? 0),
  );
}

function nameMultiset(names) {
  const counts = new Map();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

export function verifyPartitionCoverage(group, executedPerPartition, remainderNames) {
  if (remainderNames.length > 0) {
    throw new Error(
      `${group.path}: top-level tests ran outside the static partition names: ${remainderNames.join(', ')}`,
    );
  }
  const expected = nameMultiset(group.partitions.flatMap(({ names }) => names));
  const actual = nameMultiset(executedPerPartition.flat());
  const same =
    expected.size === actual.size &&
    [...expected].every(([name, count]) => actual.get(name) === count);
  if (!same) throw new Error(`${group.path}: partition coverage mismatch`);
}

// required class의 모든 테스트가 profile 실행 또는 기본 shard 실행 중 정확히 한 곳에서 돈다.
export function validateExecutionCoverage({ tests, className, profiles, defaultShardCount }) {
  const plan = [];
  const selected = tests.filter(({ classes }) => classes?.includes(className));
  for (const entry of selected) {
    const profile = entry.executionProfile ?? null;
    const runs =
      profile === null
        ? Number.isInteger(defaultShardCount) && defaultShardCount >= 1 ? 1 : 0
        : profiles.filter((name) => name === profile).length;
    if (runs === 0) throw new Error(`required test is not executed: ${entry.path}`);
    if (runs > 1) throw new Error(`required test is executed more than once: ${entry.path}`);
    plan.push({ path: entry.path, executionProfile: profile, runs });
  }
  const defaults = selected.filter(({ executionProfile }) => (executionProfile ?? null) === null);
  if (defaults.length > 0) {
    const shards = buildDurationShards(
      defaults.map(({ path, durationMs }) => ({ path, durationMs: durationMs ?? 1 })),
      defaultShardCount,
    );
    const counts = nameMultiset(shards.flatMap(({ tests: paths }) => paths));
    for (const { path } of defaults) {
      if (counts.get(path) !== 1) throw new Error(`default shard coverage mismatch: ${path}`);
    }
    if (counts.size !== defaults.length) throw new Error('default shards contain unknown tests');
  }
  return plan;
}

export function optionValue(args, option, fallback) {
  const index = args.indexOf(option);
  if (index === -1) return fallback;
  if (index + 1 >= args.length) throw new Error(`missing value for ${option}`);
  return args[index + 1];
}

export function optionValues(args, option) {
  const values = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== option) continue;
    if (index + 1 >= args.length) throw new Error(`missing value for ${option}`);
    values.push(args[index + 1]);
  }
  return values;
}

function parseStrictPositiveInteger(value, option) {
  if (!/^\d+$/u.test(value)) throw new Error(`${option} must be a positive integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${option} must be a positive integer`);
  }
  return parsed;
}

export function parseRunShardOptions(args) {
  const shardCounts = optionValues(args, '--shard-count');
  const shardIndexes = optionValues(args, '--shard-index');
  if (shardCounts.length === 0 && shardIndexes.length === 0) {
    return { shardCount: null, shardIndex: null };
  }
  if (shardCounts.length !== 1 || shardIndexes.length !== 1) {
    throw new Error('--shard-count and --shard-index must be provided together exactly once');
  }
  const shardCount = parseStrictPositiveInteger(shardCounts[0], '--shard-count');
  const shardIndex = parseStrictPositiveInteger(shardIndexes[0], '--shard-index');
  if (shardIndex > shardCount) {
    throw new Error(`shard index must be between 1 and ${shardCount}`);
  }
  return { shardCount, shardIndex };
}

export function combineDurationEvidence({ verification, evidence, expectedHead, className }) {
  if (!/^[a-f0-9]{40}$/.test(expectedHead ?? '')) {
    throw new Error('combined duration evidence requires an exact expected head');
  }
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new Error('combined duration evidence requires at least one input');
  }
  const expected = verification.tests.filter(({ classes }) => classes.includes(className));
  const expectedByPath = new Map(expected.map((entry) => [entry.path, entry]));
  const combined = [];
  const seen = new Set();
  for (const document of evidence) {
    if (
      document?.version !== 1 ||
      document.headSha !== expectedHead ||
      document.inventoryDigest !== verification.inventoryDigest ||
      document.className !== className ||
      !Array.isArray(document.tests)
    ) {
      throw new Error('duration evidence identity mismatch');
    }
    const profile = document.executionProfile ?? null;
    for (const result of document.tests) {
      const entry = expectedByPath.get(result?.path);
      if (!entry || entry.executionProfile !== profile) {
        throw new Error(`duration evidence profile mismatch: ${String(result?.path)}`);
      }
      if (seen.has(result.path)) throw new Error(`duplicate duration evidence: ${result.path}`);
      if (
        result.ok !== true ||
        result.code !== 0 ||
        result.signal !== null ||
        !Number.isInteger(result.durationMs) ||
        result.durationMs < 1
      ) {
        throw new Error(`unsuccessful duration evidence: ${result.path}`);
      }
      seen.add(result.path);
      combined.push(result);
    }
  }
  const missing = [...expectedByPath.keys()].filter((path) => !seen.has(path));
  if (missing.length > 0) throw new Error(`missing duration evidence: ${missing.join(',')}`);
  return {
    version: 1,
    headSha: expectedHead,
    inventoryDigest: verification.inventoryDigest,
    className,
    maxWorkers: Math.max(...evidence.map(({ maxWorkers }) => maxWorkers ?? 0)),
    wallDurationMs: evidence.reduce((total, { wallDurationMs }) => total + wallDurationMs, 0),
    tests: combined.sort((left, right) => compareStrings(left.path, right.path)),
  };
}
