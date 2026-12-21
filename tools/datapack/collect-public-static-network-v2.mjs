import { normalizeDataGoKrServiceKey } from "./lib/provider-call-integrity.mjs";
import { isHttpResponseSizeLimitError } from "./lib/bounded-zlib.mjs";
import { fetchBytesWithSourceRetry, isRetryAfterExceedsCap } from "./lib/source-collection-retry.mjs";
import { errorCodeOf } from "./lib/source-fetch-telemetry.mjs";
import {
  MOLIT_URL, SEOUL_POSITIONS_URL, projectMolit, projectPositions,
} from "./collect-current-static-network-successors.mjs";

const fail = (code) => { throw new Error(`PUBLIC_STATIC_NETWORK_V2_${code}`); };
// 안전 예산(공공 정적 철도망 단일 응답 상한): 16 MiB
const MAX_PUBLIC_STATIC_NETWORK_BODY_BYTES = 16 * 1024 * 1024;

function capturedAt(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value)
    || !Number.isFinite(Date.parse(value))) fail("ARGUMENT");
  return value;
}

async function officialBytes(fetchImpl, url, { source, sourceId, label, accept, contentType, retry }) {
  let response;
  let value;
  try {
    ({ response, bytes: value } = await fetchBytesWithSourceRetry({
      url,
      fetchImpl,
      accept,
      label,
      sourceId,
      maxBytes: MAX_PUBLIC_STATIC_NETWORK_BODY_BYTES,
      transportFailure: (failure) => {
        if (isHttpResponseSizeLimitError(failure)) {
          return new Error(`PUBLIC_STATIC_NETWORK_V2_${source}_BODY`);
        }
        return new Error(`PUBLIC_STATIC_NETWORK_V2_${source}_TRANSPORT; code=${errorCodeOf(failure)}`);
      },
      sleep: retry.sleepImpl,
      budget: retry.retryBudget,
      random: retry.randomImpl,
    }));
  } catch (error) {
    if (isRetryAfterExceedsCap(error)) fail(`${source}_RETRY_AFTER_EXCEEDS_CAP`);
    throw error;
  }
  if (!response?.ok || response.status !== 200) {
    const status = Number.isInteger(response?.status) && response.status >= 100 && response.status <= 599 ? `_${response.status}` : "";
    fail(`${source}_HTTP${status}`);
  }
  if (!contentType.test(response.headers?.get("content-type") ?? "")) fail(`${source}_CONTENT_TYPE`);
  if (value.length === 0) fail(`${source}_BODY`);
  return value;
}

// This collector is intentionally limited to the two cataloged official
// responses. It returns no legacy lineage, alternate provider, or fallback.
export async function collectPublicStaticNetworkV2({
  fetchImpl = fetch,
  capturedAt: observedAt,
  serviceKey = process.env.DATA_GO_KR_SERVICE_KEY,
  sleepImpl,
  retryBudget,
  randomImpl,
} = {}) {
  const now = capturedAt(observedAt);
  let key;
  try { key = normalizeDataGoKrServiceKey(serviceKey); } catch { fail("ARGUMENT"); }
  const retry = { sleepImpl, retryBudget, randomImpl };
  const positionUrl = new URL(SEOUL_POSITIONS_URL);
  positionUrl.search = new URLSearchParams({ serviceKey: key, page: "1", perPage: "1000", returnType: "JSON" }).toString();
  const [positionRawBytes, molitRawBytes] = await Promise.all([
    officialBytes(fetchImpl, positionUrl, {
      source: "POSITIONS",
      sourceId: "seoul-metro-route-map-positions",
      label: "Seoul metro route map positions",
      accept: "application/json",
      contentType: /^application\/json(?:;|$)/iu,
      retry,
    }),
    officialBytes(fetchImpl, new URL(MOLIT_URL), {
      source: "MOLIT",
      sourceId: "molit-urban-rail-full-route",
      label: "MOLIT urban rail full route",
      accept: "application/octet-stream,text/csv,*/*",
      contentType: /^(?:application\/octet-stream|text\/csv)(?:;|$)/iu,
      retry,
    }),
  ]);
  try { projectPositions(positionRawBytes, now); } catch { fail("POSITIONS_SCHEMA"); }
  try { projectMolit(molitRawBytes); } catch { fail("MOLIT_SCHEMA"); }
  return { capturedAt: now, positionRawBytes, molitRawBytes };
}
