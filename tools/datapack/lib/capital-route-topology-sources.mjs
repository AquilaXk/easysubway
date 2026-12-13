export const SOURCE_ID = "capital-route-topology";
export const ARTIFACT_KIND = "capital-route-topology-snapshot";
// Kept in lockstep with the capital-route-topology operation contract.
export const CAPITAL_TOPOLOGY_REQUEST_TIMEOUT_MS = 30_000;
export const MOLIT_FULL_ROUTE_DETAIL_URL = "https://www.data.go.kr/data/15122916/fileData.do";

/** Capital map lineIds that topology apply may replace (SUBWAY LOCAL RIDE). */
export const CAPITAL_MAP_LINE_IDS = Object.freeze([
  "line-472a81add377",
  "seoul-2",
  "line-41a8c75ec9d8",
  "seoul-4",
  "line-80fc4d5350d4",
  "line-3f41718e0833",
  "line-15b3b8a93259",
  "line-2b2d9eaa53d0",
  "line-f0e747248a31",
  "line-8604048b6430",
  "line-e4939a4b4713",
  "line-6e39be0cb6e2",
  "line-54a7b980b7c3",
  "line-e9e9a5b520a4",
  "line-5500c1600f71",
  "line-051552e50435",
  "line-558d0bd8312d",
  "line-aefa08ccc0a9",
  "shinbundang",
  "line-828f04afc588",
  "line-30886152e4f8",
  "line-62096860ab09",
  "line-98718184f016",
  "line-42b5805f3b5a",
]);

/**
 * Per-line official FILE catalog.
 * downloadUrl uses contentUrl-style fileDownload (no login).
 */
export const LINE_SOURCES = Object.freeze([
  {
    slug: "line1",
    lineId: "line-472a81add377",
    datasetId: "15041460",
    detailUrl: "https://www.data.go.kr/data/15041460/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003521015&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line1-distance-20260724.csv",
    kind: "line1",
  },
  {
    slug: "line2",
    lineId: "seoul-2",
    datasetId: "15041425",
    detailUrl: "https://www.data.go.kr/data/15041425/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003521017&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line2-distance-20260724.csv",
    kind: "csv",
    closeCycleOnFirstSegmentOnly: true,
  },
  {
    slug: "line3",
    lineId: "line-41a8c75ec9d8",
    datasetId: "15041423",
    detailUrl: "https://www.data.go.kr/data/15041423/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003513274&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line3-distance-20260724.csv",
    kind: "csv",
    splices: [{ from: "삼송", to: "지축", useTrailingFrom: "삼송" }],
  },
  {
    slug: "line4",
    lineId: "seoul-4",
    datasetId: "15041350",
    detailUrl: "https://www.data.go.kr/data/15041350/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003636914&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line4-distance-20260724.csv",
    kind: "csv",
    chainAcrossOperators: true,
  },
  {
    slug: "line5",
    lineId: "line-80fc4d5350d4",
    datasetId: "15041348",
    detailUrl: "https://www.data.go.kr/data/15041348/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003521020&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line5-distance-20260724.csv",
    kind: "csv",
    restartOnFirstStation: true,
  },
  {
    slug: "line6",
    lineId: "line-3f41718e0833",
    datasetId: "15041297",
    detailUrl: "https://www.data.go.kr/data/15041297/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003515229&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line6-distance-20260724.csv",
    kind: "line6",
  },
  {
    slug: "line7",
    lineId: "line-15b3b8a93259",
    datasetId: "15041340",
    detailUrl: "https://www.data.go.kr/data/15041340/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003521023&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line7-distance-20260724.csv",
    kind: "csv",
    splices: [{ from: "온수", to: "까치울", useDistanceOf: "까치울" }],
  },
  {
    slug: "line8",
    lineId: "line-2b2d9eaa53d0",
    datasetId: "15041299",
    detailUrl: "https://www.data.go.kr/data/15041299/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003515516&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line8-distance-20260724.csv",
    kind: "csv",
    chainAcrossOperators: true,
  },
  {
    slug: "line9",
    lineId: "line-f0e747248a31",
    datasetId: "15041298",
    detailUrl: "https://www.data.go.kr/data/15041298/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003515511&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-line9-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "shinbundang",
    lineId: "shinbundang",
    datasetId: "15041074",
    detailUrl: "https://www.data.go.kr/data/15041074/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003514009&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-shinbundang-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "airport",
    lineId: "line-e9e9a5b520a4",
    datasetId: "15041310",
    detailUrl: "https://www.data.go.kr/data/15041310/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003508648&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-airport-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "gyeongui",
    lineId: "line-6e39be0cb6e2",
    datasetId: "15041327",
    detailUrl: "https://www.data.go.kr/data/15041327/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003508646&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-gyeongui-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "gyeongchun",
    lineId: "line-54a7b980b7c3",
    datasetId: "15041295",
    detailUrl: "https://www.data.go.kr/data/15041295/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003508652&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-gyeongchun-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "gyeonggang",
    lineId: "line-e4939a4b4713",
    datasetId: "15041296",
    detailUrl: "https://www.data.go.kr/data/15041296/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003515231&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-gyeonggang-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "suinbundang",
    lineId: "line-558d0bd8312d",
    datasetId: "15041284",
    detailUrl: "https://www.data.go.kr/data/15041284/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003508650&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-suinbundang-distance-20260724.csv",
    kind: "csv",
    note: "수인선 15041269 와 동일 수인분당 CSV",
  },
  {
    slug: "everline",
    lineId: "line-828f04afc588",
    datasetId: "15081850",
    detailUrl: "https://www.data.go.kr/data/15081850/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003639182&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-everline-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "ui",
    lineId: "line-30886152e4f8",
    datasetId: "15081853",
    detailUrl: "https://www.data.go.kr/data/15081853/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003545531&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-ui-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "uijeongbu",
    lineId: "line-62096860ab09",
    datasetId: "15081852",
    detailUrl: "https://www.data.go.kr/data/15081852/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000002426143&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-uijeongbu-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "incheon1",
    lineId: "line-98718184f016",
    datasetId: "15081855",
    detailUrl: "https://www.data.go.kr/data/15081855/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003545376&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-incheon1-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "incheon2",
    lineId: "line-42b5805f3b5a",
    datasetId: "15081856",
    detailUrl: "https://www.data.go.kr/data/15081856/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003639180&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-incheon2-distance-20260724.csv",
    kind: "csv",
  },
  {
    slug: "gtxa",
    lineId: "line-8604048b6430",
    datasetId: "15138908",
    detailUrl: "https://www.data.go.kr/data/15138908/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003046980&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-gtxa-distance-20260724.xlsx",
    kind: "gtxa-xlsx",
  },
  {
    slug: "gimpo",
    lineId: "line-5500c1600f71",
    datasetId: "15122916",
    detailUrl: "https://www.data.go.kr/data/15122916/fileData.do",
    downloadUrl: MOLIT_FULL_ROUTE_DETAIL_URL,
    resolveDownloadFromDetail: true,
    localCsv: "tools/datapack/sources/molit-urban-rail-full-route-20251211.csv",
    kind: "molit-sequence",
    molitRouteName: "김포골드라인",
  },
  {
    slug: "sillim",
    lineId: "line-aefa08ccc0a9",
    datasetId: "15122916",
    detailUrl: "https://www.data.go.kr/data/15122916/fileData.do",
    downloadUrl: MOLIT_FULL_ROUTE_DETAIL_URL,
    resolveDownloadFromDetail: true,
    localCsv: "tools/datapack/sources/molit-urban-rail-full-route-20251211.csv",
    kind: "molit-sequence",
    molitRouteName: "신림선",
  },
  {
    slug: "seohae",
    lineId: "line-051552e50435",
    datasetId: "15081858",
    detailUrl: "https://www.data.go.kr/data/15081858/fileData.do",
    downloadUrl:
      "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=FILE_000000003639143&fileDetailSn=1&insertDataPrcus=N",
    localCsv: "tools/datapack/sources/capital-seohae-korail-distance-20260724.csv",
    localMolitCsv: "tools/datapack/sources/molit-urban-rail-full-route-20251211.csv",
    molitDatasetId: "15122916",
    molitDownloadUrl: MOLIT_FULL_ROUTE_DETAIL_URL,
    kind: "seohae-merged",
    acceptedBranchNames: ["서해선"],
    molitRouteName: "서해선",
    molitMinSequence: 10,
    note: "코레일 15081858 서해선(원종 포함)+MOLIT 순번≥10(소사~원시)+부천종합운동장↔소사 스플라이스",
  },
]);

/** 공식 소스로 모두 채워진 뒤 비움. */
export const TOPOLOGY_GAPS = Object.freeze([]);
