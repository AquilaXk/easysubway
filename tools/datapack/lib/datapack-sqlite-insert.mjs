import { sha256 } from "../../lib/hash.mjs";
import { canonicalJson } from "./manifest-validation.mjs";

export function insertRows(database, table, columns, rows, mapRow) {
  const rowList = rows ?? [];
  const total = rowList.length;
  if (total === 0) return;

  const colCount = columns.length;
  const singlePlaceholder = `(${columns.map(() => "?").join(", ")})`;
  const singleStmt = database.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${singlePlaceholder}`,
  );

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

  // SQLite 3.32+ 기본 파라미터 상한(32766) 내에서 배치 크기 결정 (최대 250행)
  const batchSize = Math.min(250, Math.floor(32766 / colCount));

  if (total < batchSize || batchSize < 2) {
    for (let i = 0; i < total; i += 1) {
      const values = mapRow(rowList[i]);
      try {
        singleStmt.run(...values);
      } catch (error) {
        handleSingleError(values, error);
      }
    }
    return;
  }

  const batchPlaceholders = Array(batchSize).fill(singlePlaceholder).join(", ");
  const batchStmt = database.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${batchPlaceholders}`,
  );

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
      for (let j = 0; j < batchSize; j += 1) {
        const start = j * colCount;
        const values = flatValues.slice(start, start + colCount);
        try {
          singleStmt.run(...values);
        } catch (error) {
          handleSingleError(values, error);
        }
      }
      throw batchError;
    }
  }

  for (; i < total; i += 1) {
    const values = mapRow(rowList[i]);
    try {
      singleStmt.run(...values);
    } catch (error) {
      handleSingleError(values, error);
    }
  }
}
