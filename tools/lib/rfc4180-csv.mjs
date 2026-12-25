// Cleanroom strict RFC 4180 CSV parser with Fail-Closed byte, row, and column bounds.

export const DEFAULT_MAX_CSV_BYTES = 16 * 1024 * 1024; // 16 MiB Fail-Closed default
export const DEFAULT_MAX_CSV_ROWS = 100_000;
export const DEFAULT_MAX_CSV_COLUMNS = 1_000;

/**
 * RFC 4180 규칙에 따라 CSV 문자열을 2차원 문자열 배열로 파싱한다.
 * 비신뢰 입력 방어를 위해 바이트·행·열 상한 초과와 잘못된 따옴표 구문을 즉시 거부한다.
 *
 * @param {string} text
 * @param {{ maxBytes?: number, maxRows?: number, maxColumns?: number, skipEmptyRows?: boolean }} [options]
 * @returns {string[][]}
 */
function requirePositiveLimit(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive safe integer`);
  }
  return value;
}

export function parseRfc4180Csv(
  text,
  {
    maxBytes = DEFAULT_MAX_CSV_BYTES,
    maxRows = DEFAULT_MAX_CSV_ROWS,
    maxColumns = DEFAULT_MAX_CSV_COLUMNS,
    skipEmptyRows = true,
  } = {},
) {
  if (typeof text !== "string") {
    throw new Error("CSV input must be a string");
  }
  requirePositiveLimit(maxBytes, "maxBytes");
  requirePositiveLimit(maxRows, "maxRows");
  requirePositiveLimit(maxColumns, "maxColumns");
  const byteLength = Buffer.byteLength(text, "utf8");
  if (byteLength > maxBytes) {
    throw new Error(`CSV input size exceeds limit (${maxBytes}): exceeds max bytes`);
  }

  const rows = [];
  let row = [];
  let field = "";
  let fieldPrefix = "";
  let spanStart = 0;
  let quoted = false;
  let justClosedQuote = false;
  let fieldWasQuoted = false;

  const pushField = (value) => {
    if (row.length >= maxColumns) {
      throw new Error(`CSV column count exceeds limit of ${maxColumns}`);
    }
    row.push(value);
  };

  const commitRow = (finalField, wasQuoted) => {
    const normalized = !wasQuoted && finalField.endsWith("\r")
      ? finalField.slice(0, -1)
      : finalField;
    pushField(normalized);
    if (!skipEmptyRows || row.some((value) => value !== "")) {
      if (rows.length >= maxRows) {
        throw new Error(`CSV row count exceeds limit of ${maxRows}`);
      }
      rows.push(row);
    }
    row = [];
  };

  const len = text.length;
  for (let offset = 0; offset < len; offset += 1) {
    const ch = text[offset];

    if (quoted) {
      if (ch === '"') {
        if (offset + 1 < len && text[offset + 1] === '"') {
          fieldPrefix += text.slice(spanStart, offset + 1);
          offset += 1;
          spanStart = offset + 1;
        } else {
          field = fieldPrefix.length === 0
            ? text.slice(spanStart, offset)
            : fieldPrefix + text.slice(spanStart, offset);
          fieldPrefix = "";
          quoted = false;
          justClosedQuote = true;
        }
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === "\r" && (offset + 1 === len || text[offset + 1] === "\n")) {
        continue;
      }
      if (ch === ",") {
        pushField(field);
        field = "";
        justClosedQuote = false;
        fieldWasQuoted = false;
        spanStart = offset + 1;
        continue;
      }
      if (ch === "\n") {
        commitRow(field, true);
        field = "";
        justClosedQuote = false;
        fieldWasQuoted = false;
        spanStart = offset + 1;
        continue;
      }
      throw new Error(`unexpected character after closing quote at offset ${offset}`);
    }

    if (ch === '"') {
      if (offset !== spanStart) {
        throw new Error(`unexpected quote in unquoted CSV field at offset ${offset}`);
      }
      quoted = true;
      fieldWasQuoted = true;
      fieldPrefix = "";
      spanStart = offset + 1;
      continue;
    }

    if (ch === ",") {
      pushField(spanStart === offset ? "" : text.slice(spanStart, offset));
      fieldWasQuoted = false;
      spanStart = offset + 1;
      continue;
    }

    if (ch === "\n") {
      commitRow(spanStart === offset ? "" : text.slice(spanStart, offset), fieldWasQuoted);
      fieldWasQuoted = false;
      spanStart = offset + 1;
      continue;
    }
  }

  if (quoted) {
    throw new Error("unterminated CSV quote");
  }

  const tail = justClosedQuote ? field : (spanStart === len ? "" : text.slice(spanStart, len));
  if (tail !== "" || row.length > 0 || justClosedQuote) {
    commitRow(tail, fieldWasQuoted || justClosedQuote);
  }

  return rows;
}
