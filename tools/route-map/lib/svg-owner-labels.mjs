// 오너 SVG 역명 라벨 실측 좌표 추출(#2068 6차).
//
// 자동 솔버가 밀집부에서 선을 가로지르는 한계를, 오너가 SVG에서 손으로 배치한
// 역명 라벨 앵커로 대체한다. station-name-labels-layer(및 gwangju의 동등
// 레이어)는 컴파일 대상(.vec)에서 제외되므로(제목·범례·역명은 구조화 오버레이가
// 담당) 원본 svgText에서 별도 추출해 sidecar JSON으로 낸다.
//
// 5권역 실측(2026-07) 결과 마크업이 서로 다르다:
//   - seoul/busan/daegu/daejeon: data-label-role이 <text> 태그 자체에 있다.
//   - gwangju: data-label-role이 감싸는 <g>에 있고 바로 안에 <text>가 온다.
// 위치도 2형식이 섞여 있다: x/y 속성형(대부분) / transform="translate(a b)"
// + tspan x="0" y="0" 형(예: 뚝섬). 드물게(인천 다중행 라벨 2건) 양쪽 다 있어
// "발견한 모든 translate 오프셋의 합 + text(또는 첫 tspan) x/y"라는 단일
// 공식을 쓴다 — SVG 렌더 의미(자신의 transform이 좌표계를 옮긴 뒤 그 안에서
// x/y를 해석)와 정확히 일치해 모든 형식을 하나로 포섭한다.
//
// 역명 키는 속성명이 권역마다 다르다(seoul/busan="data-station" 직접 한글명,
// daejeon="data-full-official-name", gwangju="data-station-name" g 래퍼) —
// 신뢰하지 않는다. 대신 렌더된 텍스트 내용(tspan 연결)을 station 키로 쓴다.
// 전 권역 실측 결과 텍스트 내용이 해당 속성값과 항상 일치해 더 단순·강건하다.
//
// role 필터: ordinary/transfer/terminal만 포함. code(대구 역번호 라벨) 제외.
// daejeon의 planned·regional 6+2건은 전부 data-status="construction"/"planned"
// (미개통 연장·충청권 광역철도 공사중 표기)이라 제외 — compile-basemap-vec.mjs의
// 기존 construction/planned 제외 관례와 일치한다.
//
// font-size는 대개 <text> 속성이지만 gwangju는 CSS class(.station-label-<role>)
// 에서만 온다 — 클래스 규칙을 role별로 미리 읽어 인라인 속성이 없을 때 쓴다.

import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { firstAttr, roundCoord } from "../basemap-svg-core.mjs";
import {
  BUSAN,
  DAEGU,
  DAEJEON,
  GWANGJU,
  SEOUL,
} from "../sma-region-configs.mjs";
import {
  applyMatrix,
  composeMatrix,
  firstCoordinateToken,
  mapScaleAndTranslateFrom,
  parseTransformChain,
} from "./svg-transform-geometry.mjs";
import { extractStyleContents } from "./svg-css-cascade.mjs";

const ownerLabelRoles = ["ordinary", "transfer", "terminal"];
const OWNER_LABEL_ROLE_PATTERN = ownerLabelRoles.join("|");
const STATION_LABEL_FONT_RULE_PATTERNS = Object.freeze(
  ownerLabelRoles.map((role) => [
    role,
    new RegExp(`\\.station-label-${role}\\s*\\{([^}]*)\\}`),
  ]),
);
const OWNER_LABEL_TEXT_RE = new RegExp(
  `<text\\b[^>]*\\bdata-label-role="(${OWNER_LABEL_ROLE_PATTERN})"[^>]*>[\\s\\S]*?<\\/text>`,
  "g",
);
const OWNER_LABEL_GROUP_RE = new RegExp(
  `<g\\b[^>]*\\bdata-label-role="(${OWNER_LABEL_ROLE_PATTERN})"[^>]*>\\s*<text\\b[^>]*>[\\s\\S]*?<\\/text>`,
  "g",
);

function stationLabelFontSizesByRole(svgText) {
  const css = extractStyleContents(svgText);
  const byRole = {};
  for (const [role, rulePattern] of STATION_LABEL_FONT_RULE_PATTERNS) {
    const rule = css.match(rulePattern);
    const fontSize = rule?.[1].match(/font-size:\s*([\d.]+)px/)?.[1];
    if (fontSize) byRole[role] = Number(fontSize);
  }
  return byRole;
}

// SVG x/y/dx/dy는 **글리프별 값 리스트**가 올 수 있다(예: 부산 벡스코 첫 줄
// tspan의 dy="0 0 0 … 59.27" — 3글자 라벨에 19개 값). 첫 값이 그 청크(줄)의
// 위치를 결정하고 나머지는 뒤 글리프 개별 이동이다. Number("0 0 … 59.27")은
// NaN이라 그대로 쓰면 그 줄이 조용히 버려진다(#2068 벡스코 실측: 다줄 라벨
// "벡스코"/"(시립미술관)" 중 첫 줄이 NaN으로 탈락해 lines가 1건→빈 배열이
// 되고 둘째 줄이 통째로 사라졌다). 컴파일 입력 정규화(normalizeSvgForCompile)가
// 같은 규칙으로 첫 토큰만 남기므로 .vec과 sidecar가 같은 값을 본다.
function ownerLabelTextContent(textBlock) {
  let stripped = textBlock
    .replace(/^<text\b[^>]*>/, "")
    .replace(/<\/text>$/, "");
  for (;;) {
    const next = stripped.replace(/<[^>]+>/g, "");
    if (next === stripped) break;
    stripped = next;
  }
  return stripped
    .replace(/[<>]/g, "")
    .replace(/\s+/g, "")
    .trim();
}

// station 키 결정: daejeon 환승 라벨(v1 5역)은 텍스트 내용이 메인+부기 tspan을
// 이어붙인 복합 표기("1호선 대동"+"하늘공원" → "대동하늘공원")라 카탈로그 표기
// ("대동")와 매치되지 않는다(#2068 실기기 확정 — 좌열 왼쪽 폴백 배치로 화면 밖
// 잘림). 오너가 <text>에 직접 단 data-full-official-name("1호선 대동 | 2호선
// 208 대동(하늘공원)")이 역 신원의 제1 원천이고, sma-region-configs.mjs의 권역
// canonicalRules가 이미 정확히 같은 정규화를 파이프라인 노드 매칭에 쓰고 있으므로
// 그 정본 규칙을 그대로 재사용해 station 키를 뽑는다 — 텍스트 flatten보다
// 우선한다.
//
// #2068 대전·광주 v3(2026-07-25): 오너가 재제작하며 **광주 라벨도** 이 속성으로
// 통일했다(대전 22건·광주 20건). 규칙을 DAEJEON.canonicalRules로 고정해 두면
// 광주가 대전 규칙(역 접미 제거·가운뎃점 보존)으로 뽑혀 카탈로그와 어긋난다 —
// 광주송정역→"광주송정"(카탈로그 "광주송정역"), 학동·증심사입구는 가운뎃점이
// 남아 "학동증심사입구"와 불일치. 두 역만 조용히 폴백 미니 크기로 회귀하는
// #2068 광주송정역 사례와 동형이라, 권역 규칙([canonicalize])으로 뽑는다.
// [canonicalize]가 없으면(regionId 미지정 호출) 마크업 값을 그대로 쓴다.
//
// daegu/busan(#2068 QA): 오너 라벨 <text> 내용이 카탈로그 name_ko와 어긋나는
// 역이 data-full-official-name 없이 순수 <text> 내용으로만 온다 — daegu 3역
// (부호(경일대·호산대)→부호, 하양(대구가톨릭대)→하양, 서대구→서대구역), busan
// 4역(벡스코(시립미술관)→벡스코, 부산역→부산, 경성대·부경대→경성대.부경대,
// 국제금융센터·부산은행→국제금융센터.부산은행). 같은 정본 규칙을 flatten
// 텍스트에 적용해 station 키를 카탈로그 표기와 맞춘다 — 매칭 실패로 앱이 폴백
// 미니 크기로 잘못 배치하던 회귀(실기기)를 없앤다.
export function ownerLabelStationKey(textOpenTag, textBlock, canonicalize) {
  const fullOfficialName = firstAttr(textOpenTag, "data-full-official-name");
  if (fullOfficialName) {
    return canonicalize?.(fullOfficialName)?.name ?? fullOfficialName;
  }
  // #2068 오너 v4 실측: 오너가 라벨에 직접 단 data-station이 역 신원의 제1
  // 원천이다. v2까지는 렌더 텍스트가 그 값과 (콜론 접미 표기를 빼면) 항상
  // 같아 텍스트만 써도 됐지만, v4의 성신여대입구는 오너가 둘째 줄 tspan
  // ("입구")을 걷어내 렌더 텍스트가 "성신여대"가 됐다 — 텍스트를 키로 쓰면
  // 카탈로그 "성신여대입구"와 어긋나 그 역만 폴백 미니 크기로 회귀한다
  // (#2068 광주송정역 사례와 동형). 명시 신원 속성을 우선한다.
  // 실측 영향 범위: seoul v4 1건(성신여대입구)뿐 — busan은 147건 전부
  // 텍스트와 동일하고, daegu·daejeon·gwangju 라벨엔 이 속성이 없어 기존
  // 텍스트 경로를 그대로 탄다(산출물 불변).
  const dataStation =
    firstAttr(textOpenTag, "data-station") ??
    firstAttr(textOpenTag, "data-station-name");
  const textContent = dataStation || ownerLabelTextContent(textBlock);
  if (canonicalize) {
    const canonical = canonicalize(textContent)?.name;
    if (canonical) return canonical;
  }
  return textContent;
}

// 여러 줄(2단) 라벨의 줄 구성을 local(pre-transform) 단위로 뽑는다(#2068
// 다줄 라벨 렌더 — 앱이 오너 매치 라벨을 늘 단일 줄로 측정·렌더해, 오너가 2줄로
// 좁게 배치한 이름(예: 검단사거리="검단"/"사거리")을 풀네임 1줄 폭으로 오판해
// 이웃 라벨과 오탐 겹침을 만들었다).
//
// "leaf" tspan(직계 텍스트만 담고 다른 태그를 안 감싸는 tspan)만 대상으로 한다
// — 중첩 wrapper tspan(이수형 sodipodi:role="line")은 자기 텍스트가 없어(다음
// 문자가 바로 `<tspan`) 자동 제외된다. y는 절대값이 있으면 그 값을, 없고 dy만
// 있으면(daegu·busan·daejeon 관례) 직전 커서 + dy로 누적한다(seoul·gwangju는
// 절대 y만 씀, 관측 확인). x도 tspan 자체 값이 있으면 갱신하고 없으면 직전
// 커서를 이어받는다.
//
// class="station-sub"(daejeon 부기 캡션 — 예: "오정" 메인 + "한남대" 부기, 메인과
// 다른 축소 font-size)는 표시 라벨의 일부가 아니라 장식 주석이라 제외한다 —
// 포함하면 카탈로그가 모르는 텍스트가 둘째 줄로 렌더되고 per-line 별도 font-size
// 지원도 필요해진다(범위 밖). daejeon 환승 5역(대동 등)은 이 필터로 "station-main"
// 한 줄만 남아 lines.length<=1이 되므로 기존 단일 줄 렌더가 그대로 유지된다.
//
// 반환이 2줄 미만이면 호출부가 entry에 lines를 붙이지 않는다(스키마 최소화 —
// 기존 단일 줄 엔트리·매치 키(ownerLabelStationKey는 무관)와 100% 호환).
function extractOwnerLabelLineLocalPositions(textOpenTag, textBlock) {
  // 다음 `<`는 **선행 탐색으로만** 확인하고 소비하지 않는다(#2068 벡스코 실측):
  // 소비하면 wrapper tspan을 건너뛴 직후 그 안쪽 leaf tspan의 여는 `<`까지 함께
  // 먹어 leaf 줄 하나가 통째로 사라진다. 부산 벡스코가 정확히 이 형태
  // (`<tspan role=line><tspan dy=…>벡스코</tspan></tspan><tspan …>(시립미술관)`)
  // 라 첫 줄 "벡스코"를 잃고 남은 1줄이 임계(2줄) 미만이 돼 다줄 정보가 통째로
  // 비었다.
  const leafTspanRe = /<tspan\b([^>]*)>([^<]*)(?=<)/g;
  let cursorX = firstAttr(textOpenTag, "x");
  let cursorY = firstAttr(textOpenTag, "y");
  const lines = [];
  for (const match of textBlock.matchAll(leafTspanRe)) {
    const tspanAttrs = match[1];
    const rawText = match[2];
    // 커서 갱신은 **빈 텍스트 wrapper tspan에도** 적용한다 — SVG에서 x/y를 단
    // tspan은 자기 텍스트가 없어도 그 자리에서 새 텍스트 청크를 연다. 종전처럼
    // 먼저 continue하면 wrapper가 준 위치를 잃고 안쪽 leaf 줄이 부모 <text>의
    // x/y로 되돌아간다(부산 벡스코 wrapper x=9301.377 / text x=9646).
    const tspanX = firstCoordinateToken(firstAttr(tspanAttrs, "x"));
    if (tspanX != null) cursorX = tspanX;
    const tspanY = firstCoordinateToken(firstAttr(tspanAttrs, "y"));
    const tspanDy = firstCoordinateToken(firstAttr(tspanAttrs, "dy"));
    if (tspanY != null) {
      cursorY = tspanY;
    } else if (tspanDy != null && cursorY != null) {
      cursorY = String(Number(cursorY) + Number(tspanDy));
    }
    if (!rawText || !rawText.trim()) continue; // wrapper-only(빈 텍스트) 제외.
    if ((firstAttr(tspanAttrs, "class") ?? "").includes("station-sub")) {
      continue; // 부기 캡션 제외.
    }
    if (cursorX == null || cursorY == null) continue; // 위치 미상 줄은 제외.
    const localX = Number(cursorX);
    const localY = Number(cursorY);
    if (!Number.isFinite(localX) || !Number.isFinite(localY)) continue;
    lines.push({ text: rawText.trim(), localX, localY });
  }
  return lines;
}

// [groupOpenTag]는 gwangju처럼 role이 감싸는 <g>에 있을 때만 넘긴다(그 외 null).
function ownerLabelEntryFrom(
  groupOpenTag,
  textBlock,
  role,
  mapScale,
  mapTranslate,
  cssFontSizeByRole,
  canonicalize,
) {
  const textOpenTagMatch = textBlock.match(/^<text\b[^>]*>/);
  if (!textOpenTagMatch) return null;
  const textOpenTag = textOpenTagMatch[0];
  // 미개통(공사중) 라벨 제외 — role만으로는 못 거른다(daejeon 2호선 트램 39건이
  // role="ordinary/transfer/terminal"이면서 data-status="construction"). 기존
  // compile-basemap-vec.mjs의 construction/planned 제외 관례와 일치시킨다.
  const constructionPattern = /data-(?:status|state)="(?:construction|planned)"/;
  if (
    constructionPattern.test(textOpenTag) ||
    (groupOpenTag && constructionPattern.test(groupOpenTag))
  ) {
    return null;
  }
  // #2068 SVG 충실도(2026-07-26): 라벨 로컬 변환은 translate 합이 아니라 **행렬
  // 합성**으로 계산한다. 오너 수도권 v4는 라벨 10건에 `transform="rotate(±0.1~0.7)"`
  // (미세 기울임)을 쓰는데, translate만 더하던 종전 계산은 그 회전을 통째로
  // 무시해 앵커가 로컬 기준 최대 (-54, +33) → 최종 좌표계로 약 25px 어긋났다
  // (병점·동오·새말·경기도청북부청사·효자·곤제·어룡·송산·범골·흥선 — 전수 대조
  // 게이트가 실측으로 잡아냈다). translate만 있는 라벨은 결과가 완전히 동일하다.
  const localMatrix = composeMatrix(
    parseTransformChain(
      groupOpenTag ? firstAttr(groupOpenTag, "transform") : null,
    ),
    parseTransformChain(firstAttr(textOpenTag, "transform")),
  );
  // 첫 tspan이 스스로 x/y를 선언하면 SVG 텍스트 청크 규칙상 그 지점이 실제
  // 앵커 기준이다(text-anchor는 그 청크 기준으로 계산됨) — 부모 <text>의 x/y
  // 보다 우선한다. 일반 라벨은 tspan이 부모와 같은 x/y를 반복해(무의미) 결과가
  // 같지만, 여러 줄 라벨 4건(#2068 수도권 게이트 조사 실측 — 영등포구청·이수·
  // 부천종합운동장·신검단중앙)은 tspan이 부모보다 작은 x를 가져, 부모 값을
  // 쓰면 앵커가 실제보다 오른쪽으로 밀려 이웃 라벨과 오탐 겹침을 만들었다.
  // tspan에 x/y가 없으면(daegu 등 transform 전용 다음 줄 tspan 관례, 뚝섬형
  // 위치형 포함) 부모 값을 그대로 쓴다.
  // 글리프별 좌표 리스트(`x="9301.4 9355.9 9410.5"`)는 entry-level x/y에도 올 수
  // 있다 — 줄 단위 경로(extractOwnerLabelLineLocalPositions)에만
  // firstCoordinateToken을 적용하면 비대칭이 되고, 리스트를 만난 라벨은
  // Number()가 NaN을 내 아래 유한성 검사에서 엔트리가 통째로 사라진다(lines는
  // 정상 좌표인데 entry만 없어지는 자기모순). 컴파일 입력 정규화
  // (normalizeSvgForCompile)가 이미 같은 "첫 토큰만" 규칙을 쓰므로 .vec와
  // sidecar가 같은 값을 본다.
  const firstTspan = textBlock.match(/<tspan\b[^>]*>/)?.[0] ?? null;
  const x =
    firstCoordinateToken(firstTspan && firstAttr(firstTspan, "x")) ??
    firstCoordinateToken(firstAttr(textOpenTag, "x"));
  const y =
    firstCoordinateToken(firstTspan && firstAttr(firstTspan, "y")) ??
    firstCoordinateToken(firstAttr(textOpenTag, "y"));
  const [localX, localY] = applyMatrix(
    localMatrix,
    Number(x ?? NaN),
    Number(y ?? NaN),
  );
  // text-anchor는 속성형(`text-anchor="middle"`)뿐 아니라 style 선언 안
  // (`style="text-align:center;text-anchor:middle"`, Inkscape 수작업 라벨 —
  // sma-v2 6건 실측: 영등포구청·이수·부천종합운동장·송도달빛축제공원·
  // 신검단중앙·국제업무지구)으로도 온다. 속성형만 읽으면 이 라벨들이 전부
  // "start"로 오판돼 앵커가 실제보다 좌측으로 쏠려 이웃 라벨과 겹친다(#2068
  // 수도권 게이트 회귀 조사). style font-size를 이미 파싱하는 관례
  // (scaleStyleFontSize)와 같은 자리에서 style text-anchor도 폴백으로 읽는다.
  const styleValue = firstAttr(textOpenTag, "style");
  const styleAnchorRaw = styleValue?.match(
    /text-anchor\s*:\s*(start|middle|end)/,
  )?.[1];
  // #2068 벡스코 오배치 원인(2026-07-26 실측 확정): SVG/CSS 명세상 **style
  // 선언이 동명 presentation attribute를 이긴다**. 종전 코드는 속성을 먼저 읽어
  // 두 값이 어긋나는 라벨에서 앵커를 뒤집었다. 부산 벡스코는
  // `text-anchor="start"` + `style="text-align:end;text-anchor:end"`라 실제
  // 렌더는 end(=x가 오른쪽 끝)인데 sidecar는 start로 기록돼, 앱이 앵커 x에서
  // **오른쪽으로** 라벨 폭(4자×54.6px ≈ 218px)만큼 밀어 그렸다 — 오너가 왼쪽에
  // 배치한 라벨이 노드 반대편에 찍혀 "완전히 다른 곳"으로 보였다.
  // 실측 영향 범위: busan 4건(벡스코·부산대양산캠퍼스·서부산유통지구·괘법르네시떼)
  // + daegu 3건 = 7건. 나머지 권역은 두 값이 일치하거나 한쪽만 있어 산출 불변.
  const anchorRaw =
    styleAnchorRaw ?? firstAttr(textOpenTag, "text-anchor") ?? "start";
  const anchor = ["start", "middle", "end"].includes(anchorRaw)
    ? anchorRaw
    : "start";
  const fontSizeAttr = firstAttr(textOpenTag, "font-size");
  const fontSizeLocal = fontSizeAttr
    ? Number(fontSizeAttr.replace(/px$/, ""))
    : cssFontSizeByRole[role];
  const station = ownerLabelStationKey(textOpenTag, textBlock, canonicalize);
  if (
    !station ||
    !Number.isFinite(localX) ||
    !Number.isFinite(localY) ||
    !Number.isFinite(fontSizeLocal)
  ) {
    return null;
  }
  // 2줄 이상일 때만 lines에 항목을 채운다(#2068 다줄 라벨 렌더) — entry-level
  // x/y와 같은 변환 파이프라인(localMatrix 합성 후 ×mapScale+mapTranslate)을
  // 줄마다 적용해 최종 좌표계(entry.x/y와 동일 단위)로 낸다. 단일 줄이면 빈
  // 배열(스키마 항상 존재, 호출부가 length로 분기).
  const lineLocalPositions = extractOwnerLabelLineLocalPositions(
    textOpenTag,
    textBlock,
  );
  const lines =
    lineLocalPositions.length >= 2
      ? lineLocalPositions.map((line) => {
          const [lineX, lineY] = applyMatrix(
            localMatrix,
            line.localX,
            line.localY,
          );
          return {
            text: line.text,
            x: roundCoord(mapTranslate.dx + lineX * mapScale),
            y: roundCoord(mapTranslate.dy + lineY * mapScale),
          };
        })
      : [];
  return {
    station,
    role,
    x: roundCoord(mapTranslate.dx + localX * mapScale),
    y: roundCoord(mapTranslate.dy + localY * mapScale),
    anchor,
    fontSizePx: roundCoord(fontSizeLocal * mapScale),
    lines,
  };
}

// 오너 라벨 sidecar의 station 키를 카탈로그 표기로 정규화하는 권역별 정본 규칙.
// 파이프라인 노드 매칭(apply-sma-svg-positions)이 이미 쓰는 그 규칙을 그대로
// 재사용한다 — 도식 표기와 카탈로그 표기가 다른 역이 매칭에 실패하면 그 역만
// 조용히 솔버 폴백(미니 크기)으로 렌더되기 때문이다(#2068 광주송정역 사례).
// 실측 교정 이력:
//   daegu  — 부호(경일대·호산대)→부호 · 하양(대구가톨릭대)→하양 · 서대구→서대구역
//   busan  — 벡스코(시립미술관)→벡스코 · 부산역→부산 · 경성대·부경대→경성대.부경대 ·
//            국제금융센터·부산은행→국제금융센터.부산은행
//   seoul  — 총신대입구(이수)→총신대입구 · 신촌(경의중앙선)→신촌 · 하남검단산→하남검단산역
//   daejeon— "1호선 대동 | 2호선 208 대동(하늘공원)"→대동 · 대전역→대전
//   gwangju— 광주송정역(유지) · 학동·증심사입구→학동증심사입구 ·
//            김대중컨벤션센터(마륵)→김대중컨벤션센터 · 문화전당(구도청)→문화전당
// regionId를 넘기지 않는 호출(단위 테스트 등)은 null이라 마크업 값을 그대로 쓴다.
const OWNER_LABEL_CANONICAL_RULES = {
  seoul: SEOUL.canonicalRules,
  busan: BUSAN.canonicalRules,
  daegu: DAEGU.canonicalRules,
  daejeon: DAEJEON.canonicalRules,
  gwangju: GWANGJU.canonicalRules,
};

// 원본 svgText(정규화·레이어 추출 이전)에서 오너 라벨 앵커 목록을 뽑는다.
// 반환은 station 오름차순(로케일 정렬) → role 오름차순으로 정렬해 결정적이다.
export function extractOwnerLabels(svgText, regionId) {
  const { mapScale, mapTranslate } = mapScaleAndTranslateFrom(svgText);
  const cssFontSizeByRole = stationLabelFontSizesByRole(svgText);
  const canonicalize = OWNER_LABEL_CANONICAL_RULES[regionId] ?? null;

  const entries = [];
  for (const match of svgText.matchAll(OWNER_LABEL_TEXT_RE)) {
    // #2068 오너 기준본 전환(2026-07-19) 실측 버그 수정: 오너 v2.1 일부 라벨은
    // data-label-role이 <text> 자신에 있지만(이 정규식 경로), 그 <text>가
    // <g id="station-label-group-<name>" transform="...">로 한 겹 더 감싸여
    // 있다(수도권 기존 관례에 없던 패턴 — 인천1·2호선 다수). 이 그룹 변환을
    // 못 읽으면 라벨이 station-label-group의 transform만큼(관측 최대
    // 500px대) 엉뚱한 곳에 앉아 오너 매치율이 붕괴한다(실측: 601/656 중
    // 다수가 이 패턴). 매치 직전 512자 이내에서 가장 가까운
    // station-label-group 열림 태그를 찾아 감싸는지 확인한다.
    const before = svgText.slice(Math.max(0, match.index - 512), match.index);
    // #2068 대구 오너 직접 제작본 전환(2026-07-20) 실측 버그 수정: 대구 오너는
    // 밀집 회랑(line3 매천~북구청 등)의 라벨 17건을 per-라벨 그룹
    // <g class="horizontal-station-label-group" id="lineN-N-horizontal-label"
    // transform="translate(...)">로 감싸 nudge한다 — seoul/gwangju의
    // id="station-label-group-…" 래퍼와 문법만 다를 뿐 같은 "라벨 감싸는 그룹
    // transform"이다. 이 래퍼를 못 읽으면 라벨이 translate만큼(관측 최대 ~215px)
    // 엉뚱한 곳(예: 팔달 라벨이 매천시장 노드 위)에 앉아 라벨-노드 겹침 게이트
    // 오탐·실기기 오배치를 낸다. 두 래퍼 문법을 모두 인식한다(다른 권역 SVG엔
    // horizontal-station-label-group 클래스가 없어 산출물 불변).
    const wrapMatch =
      before.match(/<g\b[^>]*\bid="station-label-group-[^"]*"[^>]*>\s*$/) ??
      before.match(
        /<g\b[^>]*\bclass="[^"]*horizontal-station-label-group[^"]*"[^>]*>\s*$/,
      );
    const entry = ownerLabelEntryFrom(
      wrapMatch ? wrapMatch[0] : null,
      match[0],
      match[1],
      mapScale,
      mapTranslate,
      cssFontSizeByRole,
      canonicalize,
    );
    if (entry) entries.push(entry);
  }
  for (const match of svgText.matchAll(OWNER_LABEL_GROUP_RE)) {
    const groupOpenTag = match[0].match(/^<g\b[^>]*>/)[0];
    const textBlock = match[0].slice(groupOpenTag.length).trim();
    const entry = ownerLabelEntryFrom(
      groupOpenTag,
      textBlock,
      match[1],
      mapScale,
      mapTranslate,
      cssFontSizeByRole,
      canonicalize,
    );
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) =>
    a.station === b.station
      ? codepointCompare(a.role, b.role)
      : a.station.localeCompare(b.station, "ko"),
  );
  return entries;
}

// 종점 호선 마크 sidecar 플래그(#2068 광주 2차) — region의 원본 SVG가 자체
// 종점 배지를 그리면 앱 솔버가 같은 자리에 노선 뱃지 pill을 중복해 그리지 않도록
// terminal role 오너 라벨 엔트리에 hasLineTerminalBadge:true를 표시한다. 감지
// 대상 자체 배지는 두 형식이다:
//   1) 광주·대전형: route-lines-layer 내 <g data-role="line-terminal-badge"> 원+숫자.
//   2) #2408 수도권형: 오너 직접 제작 종점 심볼(terminal-route-badges-layer의 캡슐
//      칩). 수도권은 기계 이식 배지를 걷어내고 이 오너 칩을 렌더하므로, 같은 자리에
//      앱 pill을 중복하지 않도록 이 레이어가 있으면 동일하게 플래그를 켠다.
// region 단위 감지(개별 역 좌표 매칭 불필요 — terminal 엔트리 전부에 표시해도
// 의미가 동일하다). 두 형식 모두 없는 권역은 기존 엔트리 그대로 — 하위 호환.
export function markLineTerminalBadgeEntries(ownerLabels, sourceText) {
  const hasOwnTerminalBadges =
    /data-role="line-terminal-badge"/.test(sourceText) ||
    /id="terminal-route-badges-layer"/.test(sourceText);
  if (!hasOwnTerminalBadges) {
    return ownerLabels;
  }
  return ownerLabels.map((entry) =>
    entry.role === "terminal"
      ? { ...entry, hasLineTerminalBadge: true }
      : entry,
  );
}
