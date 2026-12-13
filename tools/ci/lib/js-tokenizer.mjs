function createTokenizerState(code) {
  return {
    code,
    len: code.length,
    i: 0,
    line: 1,
    braceDepth: 0,
    templateBraceStack: [],
    tokens: [],
  };
}

function countNewlinesInRange(code, start, end) {
  let count = 0;
  for (let p = start; p < end; p++) {
    if (code[p] === '\n') count += 1;
  }
  return count;
}

function skipLineComment(state) {
  const nlIdx = state.code.indexOf('\n', state.i + 2);
  state.i = nlIdx === -1 ? state.len : nlIdx;
}

function skipBlockComment(state) {
  const closeIdx = state.code.indexOf('*/', state.i + 2);
  const endIdx = closeIdx === -1 ? state.len : closeIdx + 2;
  state.line += countNewlinesInRange(state.code, state.i + 2, endIdx);
  state.i = endIdx;
}

function scanTemplateBody(state) {
  const { code, len, tokens } = state;
  const start = state.i;
  let pos = start;
  while (pos < len) {
    const ch = code[pos];
    if (ch === '\\') {
      pos += 2;
      continue;
    }
    if (ch === '$' && code[pos + 1] === '{') {
      state.line += countNewlinesInRange(code, start, pos);
      tokens.push(
        { type: 'string', value: code.slice(start, pos), start, end: pos, line: state.line },
        { type: 'punct', value: '(', start: pos, end: pos + 2, line: state.line },
      );
      state.i = pos + 2;
      state.templateBraceStack.push(state.braceDepth);
      return;
    }
    if (ch === '`') {
      const endPos = pos + 1;
      state.line += countNewlinesInRange(code, start, endPos);
      tokens.push(
        { type: 'string', value: code.slice(start, endPos), start, end: endPos, line: state.line },
        { type: 'punct', value: ')', start: pos, end: endPos, line: state.line },
      );
      state.i = endPos;
      return;
    }
    pos += 1;
  }
  state.line += countNewlinesInRange(code, start, len);
  state.i = len;
  tokens.push({ type: 'punct', value: ')', start: len, end: len, line: state.line });
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'typeof', 'void', 'delete',
  'await', 'yield', 'in', 'of', 'instanceof', 'new', 'else', 'do',
]);
const REGEX_DISALLOWED_PREV_PUNCTS = new Set([')', ']', '++', '--']);

function canStartRegex(tokens) {
  const prev = tokens.at(-1);
  if (!prev) return true;
  if (prev.type === 'punct') {
    return !REGEX_DISALLOWED_PREV_PUNCTS.has(prev.value);
  }
  return prev.type === 'id' && REGEX_PRECEDING_KEYWORDS.has(prev.value);
}

function readQuotedString(state) {
  const { code, len } = state;
  const start = state.i;
  const startLine = state.line;
  const quote = code[start];
  let pos = start + 1;
  while (pos < len) {
    const c = code[pos];
    if (c === '\\') {
      pos += 2;
      continue;
    }
    pos += 1;
    if (c === quote) break;
  }
  const endPos = Math.min(pos, len);
  state.line += countNewlinesInRange(code, start, endPos);
  state.i = endPos;
  state.tokens.push({ type: 'string', value: code.slice(start, endPos), start, end: endPos, line: startLine });
}

function findRegexBodyEnd(code, startPos, len) {
  let pos = startPos;
  let inClass = false;
  while (pos < len) {
    const c = code[pos];
    if (c === '\n') break;
    pos += 1;
    if (c === '\\') {
      if (code[pos] !== '\n') pos = Math.min(len, pos + 1);
    } else if (c === '/' && !inClass) {
      return pos;
    } else if (c === '[') {
      inClass = true;
    } else if (c === ']') {
      inClass = false;
    }
  }
  return pos;
}

function readRegexLiteral(state) {
  const { code, len } = state;
  const start = state.i;
  const startLine = state.line;
  let pos = findRegexBodyEnd(code, start + 1, len);
  if (pos <= len && code[pos - 1] === '/') {
    while (pos < len && /[a-z]/i.test(code[pos])) pos += 1;
  }
  state.i = pos;
  state.tokens.push({ type: 'literal', value: code.slice(start, pos), start, end: pos, line: startLine });
}

function readNumberLiteral(state) {
  const { code, len } = state;
  const start = state.i;
  let pos = start + 1;
  while (pos < len && /[\da-fA-FxXoOn_.]/.test(code[pos])) pos += 1;
  state.i = pos;
  state.tokens.push({ type: 'literal', value: code.slice(start, pos), start, end: pos, line: state.line });
}

function readIdentifier(state) {
  const { code, len } = state;
  const start = state.i;
  let pos = start + 1;
  while (pos < len && /[\w$]/.test(code[pos])) pos += 1;
  state.i = pos;
  state.tokens.push({ type: 'id', value: code.slice(start, pos), start, end: pos, line: state.line });
}

const MULTI_PUNCTS = [
  '===', '!==', '>>>', '...', '==', '!=', '<=', '>=', '=>',
  '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '**', '<<', '>>',
];

function handleCloseBrace(state) {
  const start = state.i;
  state.i += 1;
  if (state.templateBraceStack.length > 0 && state.braceDepth === state.templateBraceStack.at(-1)) {
    state.templateBraceStack.pop();
    state.tokens.push(
      { type: 'punct', value: ')', start, end: state.i, line: state.line },
      { type: 'punct', value: ',', start, end: state.i, line: state.line },
    );
    scanTemplateBody(state);
    return;
  }
  state.braceDepth = Math.max(0, state.braceDepth - 1);
  state.tokens.push({ type: 'punct', value: '}', start, end: state.i, line: state.line });
}

function readPunctuation(state) {
  const { code, i: start, line } = state;
  if (code[start] === '{') {
    state.i += 1;
    state.braceDepth += 1;
    state.tokens.push({ type: 'punct', value: '{', start, end: state.i, line });
    return;
  }
  if (code[start] === '}') {
    handleCloseBrace(state);
    return;
  }
  for (const mp of MULTI_PUNCTS) {
    if (code.startsWith(mp, start)) {
      state.i += mp.length;
      state.tokens.push({ type: 'punct', value: mp, start, end: state.i, line });
      return;
    }
  }
  state.i += 1;
  state.tokens.push({ type: 'punct', value: code[start], start, end: state.i, line });
}

function isWhitespaceChar(ch) {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
}

function skipWhitespace(state, ch) {
  if (ch === '\n') state.line += 1;
  state.i += 1;
}

function tokenizeSlash(state) {
  const nextCh = state.code[state.i + 1];
  if (nextCh === '/') {
    skipLineComment(state);
  } else if (nextCh === '*') {
    skipBlockComment(state);
  } else if (canStartRegex(state.tokens)) {
    readRegexLiteral(state);
  } else {
    readPunctuation(state);
  }
}

export function tokenizeJs(code) {
  const state = createTokenizerState(code);
  while (state.i < state.len) {
    const ch = code[state.i];
    if (isWhitespaceChar(ch)) {
      skipWhitespace(state, ch);
    } else if (ch === '/') {
      tokenizeSlash(state);
    } else if (ch === "'" || ch === '"') {
      readQuotedString(state);
    } else if (ch === '`') {
      const start = state.i;
      state.i += 1;
      state.tokens.push({ type: 'punct', value: '(', start, end: state.i, line: state.line });
      scanTemplateBody(state);
    } else if (/\d/.test(ch)) {
      readNumberLiteral(state);
    } else if (/[A-Za-z_$]/.test(ch)) {
      readIdentifier(state);
    } else {
      readPunctuation(state);
    }
  }
  return state.tokens;
}

const MATCHING_CLOSE_PUNCT = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
]);

export function findMatchingClose(tokens, openIdx) {
  const openVal = tokens[openIdx]?.value;
  const closeVal = MATCHING_CLOSE_PUNCT.get(openVal);
  if (!closeVal) return -1;
  let depth = 1;
  for (let i = openIdx + 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type !== 'punct') continue;
    if (tok.value === openVal) {
      depth += 1;
    } else if (tok.value === closeVal) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const OPEN_BRACKETS = new Set(['(', '[', '{']);
const CLOSE_BRACKETS = new Set([')', ']', '}']);

export function updateBracketDepth(tok, depth) {
  if (tok.type !== 'punct') return depth;
  if (OPEN_BRACKETS.has(tok.value)) return depth + 1;
  if (CLOSE_BRACKETS.has(tok.value)) return Math.max(0, depth - 1);
  return depth;
}

export function splitTopLevelItems(tokens, startIdx, endIdx, delimiter = ',') {
  const ranges = [];
  let itemStart = startIdx;
  let depth = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const t = tokens[i];
    if (depth === 0 && t.type === 'punct' && t.value === delimiter) {
      ranges.push([itemStart, i]);
      itemStart = i + 1;
    } else {
      depth = updateBracketDepth(t, depth);
    }
  }
  ranges.push([itemStart, endIdx]);
  return ranges;
}

function extractNamesFromPatternItem(tokens, iStart, iEnd, isObj) {
  if (iStart >= iEnd) return [];
  const [lhsStart, lhsEnd] = splitTopLevelItems(tokens, iStart, iEnd, '=')[0];
  if (lhsStart >= lhsEnd) return [];
  if (tokens[lhsStart].type === 'punct' && tokens[lhsStart].value === '...') {
    return extractBoundNamesFromPattern(tokens, lhsStart + 1).names;
  }
  if (!isObj) {
    return extractBoundNamesFromPattern(tokens, lhsStart).names;
  }
  const colonParts = splitTopLevelItems(tokens, lhsStart, lhsEnd, ':');
  if (colonParts.length > 1) {
    return extractBoundNamesFromPattern(tokens, colonParts[1][0]).names;
  }
  return tokens[lhsStart].type === 'id' ? [tokens[lhsStart].value] : [];
}

export function extractBoundNamesFromPattern(tokens, startIdx) {
  const first = tokens[startIdx];
  if (!first) return { names: [], nextIdx: startIdx };
  if (first.type === 'id') {
    return { names: [first.value], nextIdx: startIdx + 1 };
  }
  if (first.type === 'punct' && (first.value === '{' || first.value === '[')) {
    const closeIdx = findMatchingClose(tokens, startIdx);
    if (closeIdx === -1) return { names: [], nextIdx: startIdx + 1 };
    const isObj = first.value === '{';
    const items = splitTopLevelItems(tokens, startIdx + 1, closeIdx, ',');
    const names = items.flatMap(([iStart, iEnd]) => extractNamesFromPatternItem(tokens, iStart, iEnd, isObj));
    return { names, nextIdx: closeIdx + 1 };
  }
  return { names: [], nextIdx: startIdx + 1 };
}

const PREV_CONTINUES_PUNCTS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '+', '-', '*', '/', '%', '**',
  '&&', '||', '??', '?', ':', '.', '?.', '=>', '!', '~',
  '==', '===', '!=', '!==', '<', '>', '<=', '>=', '(', '[', '{',
]);
const PREV_CONTINUES_IDS = new Set([
  'await', 'new', 'typeof', 'void', 'delete', 'in', 'instanceof', 'of', 'return', 'throw', 'yield', 'async',
]);
const NEXT_CONTINUES_PUNCTS = new Set([
  '.', '?.', '[', '(', '?', ':', '+', '-', '*', '/', '%', '**',
  '&&', '||', '??', '==', '===', '!=', '!==', '<', '>', '<=', '>=', '=>',
]);
const NEXT_CONTINUES_IDS = new Set(['in', 'instanceof']);

function isContinuationToken(tok, punctSet, idSet) {
  if (tok.type === 'punct') return punctSet.has(tok.value);
  if (tok.type === 'id') return idSet.has(tok.value);
  return false;
}

function isNewlineStatementBoundary(currTok, nextTok) {
  if (!nextTok || nextTok.line <= currTok.line) return false;
  return (
    !isContinuationToken(currTok, PREV_CONTINUES_PUNCTS, PREV_CONTINUES_IDS) &&
    !isContinuationToken(nextTok, NEXT_CONTINUES_PUNCTS, NEXT_CONTINUES_IDS)
  );
}

function stepExpressionToken(tok, depth) {
  if (tok.type !== 'punct') return { depth, stop: false };
  if (OPEN_BRACKETS.has(tok.value)) return { depth: depth + 1, stop: false };
  if (CLOSE_BRACKETS.has(tok.value)) {
    return depth === 0 ? { depth: 0, stop: true } : { depth: depth - 1, stop: false };
  }
  if (depth === 0 && (tok.value === ';' || tok.value === ',')) {
    return { depth: 0, stop: true };
  }
  return { depth, stop: false };
}

export function findExpressionEnd(tokens, startIdx) {
  let depth = 0;
  for (let k = startIdx; k < tokens.length; k++) {
    const step = stepExpressionToken(tokens[k], depth);
    if (step.stop) return k;
    depth = step.depth;
    if (depth === 0 && isNewlineStatementBoundary(tokens[k], tokens[k + 1])) {
      return k + 1;
    }
  }
  return tokens.length;
}
