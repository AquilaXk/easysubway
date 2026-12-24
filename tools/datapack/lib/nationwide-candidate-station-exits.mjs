import { validateDaeguRouteMapPositionsSnapshot } from "../collect-daegu-route-map-positions.mjs";
import { applyDaeguStationExitsToPack } from "../materialize-daegu-station-exits.mjs";
import { DAEGU_STATION_EXIT_SOURCE_ID } from "./daegu-station-exit-mapping-ledger.mjs";
import { exactInventorySource } from "./nationwide-candidate-snapshots.mjs";
import { sha256 } from "../../lib/hash.mjs";

/**
 * inventory의 admitted 출구 CSV snapshot을 전국 후보 pack의 stationExits에 반영한다.
 * snapshot은 prepare가 읽은 입력으로 고정되며, topology stationCode가 아니라
 * 이름 기반 매핑 원장으로 canonical stationId에 결속한다.
 */
export async function integrateDaeguStationExits({ finalPack, sourceInventory, read, evaluatedAt } = {}) {
  const matching = (sourceInventory?.sources ?? []).filter(({ id }) => id === DAEGU_STATION_EXIT_SOURCE_ID);
  if (matching.length > 1) throw new Error("Daegu station exit inventory source is ambiguous");
  const source = matching[0];
  if (!source?.stationExitAdmissionEvidence) return null;
  exactInventorySource(sourceInventory, DAEGU_STATION_EXIT_SOURCE_ID);
  const routeMap = source.routeMapAdmissionEvidence;
  if (typeof routeMap?.snapshotPath !== "string"
    || !/^tools\/datapack\/sources\/[^/]+\.json$/u.test(routeMap.snapshotPath)
    || !/^[a-f0-9]{64}$/u.test(routeMap.snapshotSha256 ?? "")) {
    throw new Error("Daegu station exit snapshot binding is invalid");
  }
  const bytes = await read(routeMap.snapshotPath);
  const snapshotSha256 = sha256(bytes);
  if (snapshotSha256 !== routeMap.snapshotSha256) {
    throw new Error("Daegu station exit snapshot byte identity mismatch");
  }
  let snapshot;
  try {
    snapshot = validateDaeguRouteMapPositionsSnapshot(JSON.parse(bytes));
  } catch (error) {
    throw new Error(
      error instanceof Error && error.message === "invalid Daegu route map positions snapshot"
        ? error.message
        : "Daegu station exit snapshot is invalid JSON",
    );
  }
  const { rows, hashes } = applyDaeguStationExitsToPack({
    pack: finalPack,
    snapshot,
    snapshotSha256,
    inventory: sourceInventory,
    now: new Date(evaluatedAt),
  });
  return {
    snapshotId: routeMap.snapshotId,
    exitRows: rows.length,
    mappingLedgerSha256: hashes.mappingLedgerSha256,
  };
}
