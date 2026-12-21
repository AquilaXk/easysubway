import { sha256 } from "../../lib/hash.mjs";
import { canonicalJson } from "./manifest-validation.mjs";

const MAX_BATCH_ROWS = 250;
// Node 24.19.0 번들 SQLite 3.53.3 기본 SQLITE_MAX_VARIABLE_NUMBER(32766)와 같다.
const SQLITE_MAX_VARIABLE_NUMBER = 32766;

function isTooManySqlVariables(error) {
  return error instanceof Error && /too many SQL variables/i.test(error.message);
}

export function insertRows(database, table, columns, rows, mapRow) {
  const rowList = rows ?? [];
  const total = rowList.length;
  if (total === 0) return;

  const colCount = columns.length;
  const singlePlaceholder = `(${columns.map(() => "?").join(", ")})`;
  const prepareInsert = (rowCount) => database.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${Array(rowCount).fill(singlePlaceholder).join(", ")}`,
  );
  const singleStmt = prepareInsert(1);

  const handleSingleError = (values, error) => {
    if (error instanceof Error && error.message.includes("FOREIGN KEY constraint failed")) {
      const rowIdentity = sha256(Buffer.from(canonicalJson({
        table,
        values: Object.fromEntries(columns.map((column, index) => [column, values[index]])),
      })));
      throw new Error(`SQLite foreign-key insert failed: ${table} row_sha256=${rowIdentity}: ${error.message}`);
    }
    throw error;
  };

  const insertSingle = (values) => {
    try {
      singleStmt.run(...values);
    } catch (error) {
      handleSingleError(values, error);
    }
  };

  const retryIndividually = (flatValues, rowCount) => {
    for (let j = 0; j < rowCount; j += 1) {
      const start = j * colCount;
      insertSingle(flatValues.slice(start, start + colCount));
    }
  };

  // 배치 중 파라미터 수 초과가 나면 이미 매핑한 값을 반씩 나눠 재시도한다.
  const insertMappedChunk = (mappedValues, rowCount) => {
    if (rowCount === 1) {
      insertSingle(mappedValues);
      return;
    }
    const chunkStmt = prepareInsert(rowCount);
    try {
      chunkStmt.run(...mappedValues);
      return;
    } catch (chunkError) {
      if (!isTooManySqlVariables(chunkError)) {
        retryIndividually(mappedValues, rowCount);
        throw chunkError;
      }
    }
    const half = Math.floor(rowCount / 2);
    insertMappedChunk(mappedValues.slice(0, half * colCount), half);
    insertMappedChunk(mappedValues.slice(half * colCount), rowCount - half);
  };

  // SQLite 3.32+ 기본 파라미터 상한(32766) 내에서 배치 크기 결정 (최대 250행)
  const batchSize = Math.min(MAX_BATCH_ROWS, Math.floor(SQLITE_MAX_VARIABLE_NUMBER / colCount));

  if (total < batchSize || batchSize < 2) {
    for (let i = 0; i < total; i += 1) {
      insertSingle(mapRow(rowList[i]));
    }
    return;
  }

  const batchStmt = prepareInsert(batchSize);

  let i = 0;
  const fullBatchesEnd = total - (total % batchSize);
  const flatValues = new Array(batchSize * colCount);

  for (; i < fullBatchesEnd; i += batchSize) {
    let offset = 0;
    for (let j = 0; j < batchSize; j += 1) {
      const values = mapRow(rowList[i + j]);
      for (let k = 0; k < colCount; k += 1) {
        flatValues[offset++] = values[k];
      }
    }
    try {
      batchStmt.run(...flatValues);
    } catch (batchError) {
      if (isTooManySqlVariables(batchError)) {
        insertMappedChunk(flatValues.slice(), batchSize);
        continue;
      }
      retryIndividually(flatValues, batchSize);
      throw batchError;
    }
  }

  for (; i < total; i += 1) {
    insertSingle(mapRow(rowList[i]));
  }
}
