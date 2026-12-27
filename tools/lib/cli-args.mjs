// Node 24 내장 `node:util` `parseArgs` 기반 공용 Fail-Closed CLI 인자 파서.
// 미지 플래그, 위치 인자 혼입, 값 누락, 플래그 형태 값 오주입, 중복 플래그를 모두 명시적으로 거부한다.
import { parseArgs as nodeParseArgs } from "node:util";

/**
 * 엄격한 Fail-Closed CLI 인자 파싱.
 *
 * @param {string[]} argv
 * @param {{
 *   options: Record<string, { type: "string" | "boolean", short?: string, multiple?: boolean, default?: string | boolean | string[] | boolean[] }>,
 *   allowPositionals?: boolean,
 *   allowFlagLikeValues?: boolean,
 * }} config
 * @returns {{ values: Record<string, unknown>, positionals: string[] }}
 */
export function parseCliArgs(argv, {
  options,
  allowPositionals = false,
  allowFlagLikeValues = false,
} = {}) {
  if (!Array.isArray(argv)) {
    throw new Error("argv must be an array of strings");
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new Error("options schema must be an object");
  }

  let parsed;
  try {
    parsed = nodeParseArgs({
      args: argv,
      options,
      strict: true,
      allowPositionals,
      tokens: true,
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error), { cause: error });
  }

  const seenOptions = new Set();
  for (const token of parsed.tokens) {
    if (token.kind !== "option") continue;
    const optionSpec = options[token.name];
    if (!optionSpec?.multiple) {
      if (seenOptions.has(token.name)) {
        throw new Error(`duplicate argument: --${token.name}`);
      }
      seenOptions.add(token.name);
    }
    if (optionSpec?.type === "string") {
      if (typeof token.value !== "string" || token.value.length === 0) {
        throw new Error(`missing value for argument: --${token.name}`);
      }
      if (!allowFlagLikeValues && token.value.startsWith("--")) {
        throw new Error(`invalid argument near --${token.name}`);
      }
    }
  }

  return {
    values: parsed.values,
    positionals: parsed.positionals,
  };
}

/**
 * 필수 문자열 인자를 꺼낸다. 없거나 빈 문자열이면 예외를 던진다.
 */
export function requireCliArg(values, name) {
  const value = values instanceof Map ? values.get(name) : values?.[name];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`missing required argument: --${name}`);
  }
  return value;
}

/**
 * 선택적 양의 정수 CLI 인자를 파싱한다(미지정 시 null).
 */
export function optionalPositiveIntCliArg(value, flagName) {
  if (value === undefined) return null;
  if (typeof value !== "string" || !/^[1-9]\d*$/u.test(value)) {
    throw new Error(`${flagName} must be a positive integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${flagName} must be a positive integer`);
  }
  return parsed;
}

/**
 * 선택적 음이 아닌 정수 CLI 인자를 파싱한다(미지정 시 defaultValue).
 */
export function optionalNonNegativeIntCliArg(value, flagName, defaultValue = null) {
  if (value === undefined) return defaultValue;
  if (typeof value !== "string" || !/^\d+$/u.test(value)) {
    throw new Error(`${flagName} must be a non-negative integer`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`${flagName} must be a non-negative integer`);
  }
  return parsed;
}

/**
 * `--flag value`와 boolean 플래그를 Map으로 반환하는 어댑터.
 * 기존 Map 기반 CLI 스크립트를 점진적으로 `node:util parseArgs`로 이관할 때 사용한다.
 */
export function parseFlagMap(argv, {
  valueFlags = [],
  booleanFlags = [],
  allowFlagLikeValues = false,
} = {}) {
  const options = {};
  for (const name of valueFlags) {
    options[name] = { type: "string" };
  }
  for (const name of booleanFlags) {
    options[name] = { type: "boolean" };
  }
  const { values } = parseCliArgs(argv, {
    options,
    allowPositionals: false,
    allowFlagLikeValues,
  });
  const result = new Map();
  for (const [key, value] of Object.entries(values)) {
    if (value === true) {
      result.set(key, "true");
    } else if (typeof value === "string") {
      result.set(key, value);
    }
  }
  return result;
}
