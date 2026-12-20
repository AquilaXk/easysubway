#!/usr/bin/env node
import { isMainModule } from "../lib/is-main-module.mjs";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { loadJson } from "./check-contracts.mjs";

const MAX_BOUNDARY_FILE_BYTES = 64 * 1024 * 1024; // 64 MiB Fail-Closed cap (실측 안전 제약 상한)
const REGEX_META_CHARS = new Set(["^", "$", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|", "."]);
const ESCAPABLE_LITERAL_PUNCT = new Set(["^", "$", "\\", ".", "*", "+", "?", "(", ")", "[", "]", "{", "}", "|", "/", "-"]);

// UTF-8에서 ASCII 바이트(0x00..0x7F)는 다중 바이트 문자 내부에 절대 나타나지 않으므로
// 순수 ASCII 리터럴 패턴은 Buffer.includes() 바이트 스캔이 UTF-8 디코딩 + RegExp와 수학적으로 동치다.
export function extractAsciiLiteralNeedle(pattern) {
  if (typeof pattern !== "string" || pattern.length === 0) return null;
  let literal = "";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "\\") {
      if (i + 1 >= pattern.length) return null;
      const escaped = pattern[++i];
      if (!ESCAPABLE_LITERAL_PUNCT.has(escaped)) return null;
      literal += escaped;
      continue;
    }
    if (REGEX_META_CHARS.has(ch) || ch.charCodeAt(0) > 0x7f) return null;
    literal += ch;
  }
  return literal.length > 0 ? Buffer.from(literal, "utf8") : null;
}

export function findViolations(rules, { root = ".", allowlist = [], maxFileBytes = MAX_BOUNDARY_FILE_BYTES } = {}) {
  const now = Date.now();
  const allow = new Map();
  for (const entry of allowlist) {
    allow.set(entry.file, {
      reason: entry.reason,
      expires: entry.expires,
      expiresAt: entry.expires ? Date.parse(entry.expires) : Number.NaN,
    });
  }

  // Pre-compile rule regexes once, group by `from` root so each subtree is walked once,
  // and map each unique file to its applicable rules so each file is read once without retaining file contents in memory.
  const rulesByFrom = new Map();
  for (const rule of rules) {
    const compiled = {
      from: rule.from,
      reason: rule.reason,
      regex: new RegExp(rule.pattern),
      needle: extractAsciiLiteralNeedle(rule.pattern),
    };
    let group = rulesByFrom.get(rule.from);
    if (!group) {
      group = [];
      rulesByFrom.set(rule.from, group);
    }
    group.push(compiled);
  }

  const rulesByFile = new Map();
  for (const [from, compiledRules] of rulesByFrom.entries()) {
    const files = filesForRule(root, from);
    for (const file of files) {
      let applicable = rulesByFile.get(file);
      if (!applicable) {
        applicable = [];
        rulesByFile.set(file, applicable);
      }
      for (const compiled of compiledRules) {
        applicable.push(compiled);
      }
    }
  }

  const violations = [];
  for (const [file, compiledRules] of rulesByFile.entries()) {
    const fullPath = path.join(root, file);
    const stat = statSync(fullPath);
    if (stat.size > maxFileBytes) {
      throw new Error(`Boundary scan input exceeds maxFileBytes (${stat.size} > ${maxFileBytes}): ${file}`);
    }
    const buffer = readFileSync(fullPath);
    let text = null;
    const allowed = allow.get(file);
    for (const rule of compiledRules) {
      if (rule.needle !== null) {
        if (!buffer.includes(rule.needle)) continue;
      } else {
        if (text === null) text = buffer.toString("utf8");
        if (!rule.regex.test(text)) continue;
      }
      if (allowed) {
        if (!allowed.reason || !allowed.expires) {
          violations.push({ file, why: "allowlist reason/expires 누락" });
        } else if (Number.isNaN(allowed.expiresAt)) {
          violations.push({ file, why: `allowlist 만료일 불량: ${allowed.expires}` });
        } else if (allowed.expiresAt < now) {
          violations.push({ file, why: `allowlist 만료: ${allowed.expires}` });
        }
        continue;
      }
      violations.push({ file, why: rule.reason });
    }
  }
  return violations;
}

function filesForRule(root, from) {
  return walk(path.join(root, from)).map((file) => path.relative(root, file));
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true });
    for (let i = entries.length - 1; i >= 0; i--) {
      const dirent = entries[i];
      const fullPath = path.join(current, dirent.name);
      if (dirent.isDirectory()) {
        stack.push(fullPath);
      } else if (dirent.isSymbolicLink()) {
        if (statSync(fullPath).isDirectory()) stack.push(fullPath);
        else out.push(fullPath);
      } else {
        out.push(fullPath);
      }
    }
  }
  return out;
}

if (isMainModule(import.meta.url)) {
  const boundaries = loadJson("contracts/boundaries.json");
  const violations = findViolations(boundaries.forbiddenReferences ?? [], {
    root: ".",
    allowlist: boundaries.allowlist ?? [],
  });
  if (violations.length) {
    console.error(violations.map((v) => `- ${v.file}: ${v.why}`).join("\n"));
    process.exit(1);
  }
}
