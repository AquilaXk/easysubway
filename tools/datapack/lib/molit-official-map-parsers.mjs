import { parseSeoulMetroLineData } from "./seoulmetro-line-data-parser.mjs";

export const seoulMetroSourceId = "seoulmetro-cyberstation";
export const humetroSourceId = "humetro-cyberstation";
export const grtcSourceId = "grtc-cyberstation";
export const dtroSourceId = "dtro-cyberstation";
export const djtcSourceId = "djtc-cyberstation";

export function officialRegionCodes() {
  return new Set(["01", "02", "03", "04", "05"]);
}

export function officialRowsByKey(sources) {
  return new Map([
    ...seoulMetroRowsByKey(sources.seoulMetroJs),
    ...humetroRowsByKey(sources.humetroHtml, sources.humetroCss),
    ...grtcRowsByKey(sources.grtcHtml),
    ...dtroRowsByKey(sources.dtroHtml),
    ...djtcRowsByKey(sources.djtcHtml, sources.djtcCss),
  ]);
}

function seoulMetroRowsByKey(source) {
  if (!source.trim()) {
    return new Map();
  }
  const parsed = parseSeoulMetroLineData(source);
  const rows = new Map();
  for (const line of Object.values(parsed)) {
    const lineName = lineNameFromSeoulMetro(line.attr?.["data-label"]);
    if (!lineName) {
      continue;
    }
    const color = line.attr?.["data-color"] ?? "#000000";
    const nodes = cyberNodes(line, color);
    for (const row of cyberRouteRows(nodes)) {
      if (!row.stationName || !row.path) {
        continue;
      }
      const keyedRow = {
        ...row,
        x: row.scaledX,
        y: row.scaledY,
        sourceId: seoulMetroSourceId,
        sourceName: "서울교통공사 사이버스테이션",
        // 서울교통공사 사이버스테이션은 HTTP만 연다(2026-10-20 실측: https://www.seoulmetro.co.kr 는 TLS 연결 직후 reset). 등록된 원천 URL 그대로 쓴다.
        sourceUrl: "http://www.seoulmetro.co.kr/kr/cyberStation.do",
      };
      rows.set(svgKey("01", lineName, row.stationName), keyedRow);
      rows.set(svgKey("01", "__any__", row.stationName), keyedRow);
    }
  }
  return rows;
}

function humetroRowsByKey(html, css) {
  if (!html.trim() || !css.trim()) {
    return new Map();
  }
  const stationCss = cssPositionRules(css, /^\.s(\d+)$/);
  const labelCss = cssPositionRules(css, /^\.s(\d+) \.sta-title$/);
  const byLine = new Map();
  const stationPattern = /<div class="([^"]*\bs(\d+)\b[^"]*)">[\s\S]*?one_point\('(\d+)', '(\d+)', '([^']+)'[\s\S]*?<span class="sta-title[^"]*">([\s\S]*?)<\/span>/g;
  let match;
  while ((match = stationPattern.exec(html)) !== null) {
    const [, className, stationCode, , lineCode, stationNameArg, titleHtml] = match;
    const position = stationCss.get(stationCode);
    if (!position) {
      continue;
    }
    const lineName = humetroLineName(lineCode);
    if (!lineName) {
      continue;
    }
    const label = labelCss.get(stationCode) ?? { left: 13, top: 0 };
    const titleName = normalizeHtmlText(titleHtml);
    const stationName = titleName && !titleName.includes("환승역") && !titleHtml.includes("<span")
      ? titleName
      : stationNameArg;
    const row = {
      stationName,
      x: position.left + (className.includes("trans") ? 12.5 : 5.5),
      y: position.top + (className.includes("trans") ? 13 : 5),
      labelDx: (label.left ?? 13) - 5,
      labelDy: label.top ?? 0,
      sourceId: humetroSourceId,
      sourceName: "부산교통공사 사이버스테이션",
      sourceUrl: "https://www2.humetro.busan.kr/homepage/cyberstation/map.do",
    };
    byLine.set(lineName, [...(byLine.get(lineName) ?? []), row]);
  }
  return lineRowsToKeyedRows("02", byLine);
}

function humetroLineName(code) {
  return {
    "1": "1호선",
    "2": "2호선",
    "3": "3호선",
    "4": "4호선",
    "8": "동해선",
    "9": "부산김해경전철",
  }[code] ?? null;
}

function grtcRowsByKey(html) {
  if (!html.trim()) {
    return new Map();
  }
  const names = [];
  const section = /<div class="line-box pc">([\s\S]*?)<div class="line-box mobile">/.exec(html)?.[1] ?? "";
  const stationPattern = /data-subwayid="(\d+)"[\s\S]*?<p>\s*([\s\S]*?)\s*<span class="icon">/g;
  let match;
  while ((match = stationPattern.exec(section)) !== null) {
    names.push(normalizeHtmlText(match[2]));
  }
  const positions = [
    [73, 212],
    [215, 212],
    [361, 212],
    [527, 212],
    [624, 212],
    [724, 212],
    [865, 212],
    [994, 212],
    [1075, 212],
    [1166, 212],
    [1249, 212],
    [1335, 212],
    [1428, 212],
    [1532, 212],
    [1640, 212],
    [1746, 212],
    [1836, 212],
    [1921, 212],
    [2004, 212],
    [2087, 212],
  ];
  const rows = [];
  for (let index = 0; index < names.length; index += 1) {
    const [x, y] = positions[index] ?? [220 + index * 72, 190];
    rows.push({
      stationName: names[index],
      x,
      y,
      labelDx: 0,
      labelDy: 40,
      sourceId: grtcSourceId,
      sourceName: "광주교통공사 사이버스테이션",
      sourceUrl: "https://www.grtc.co.kr/cyber/simple",
    });
  }
  return lineRowsToKeyedRows("04", new Map([["1호선", rows]]));
}

function dtroRowsByKey(html) {
  if (!html.trim()) {
    return new Map();
  }
  const byLine = new Map();
  const areaPattern = /<area[^>]+alt="([^"]+)"[^>]+parent_line="cyberStation(\d+)"[^>]+coords="(\d+),(\d+),\d+"/g;
  let match;
  while ((match = areaPattern.exec(html)) !== null) {
    const [, alt, lineCode, x, y] = match;
    const lineName = `${lineCode}호선`;
    byLine.set(lineName, [
      ...(byLine.get(lineName) ?? []),
      {
        stationName: alt.replace(/\(.*/, ""),
        x: Number(x),
        y: Number(y),
        labelDx: 12,
        labelDy: 0,
        sourceId: dtroSourceId,
        sourceName: "대구교통공사 사이버스테이션",
        sourceUrl: "https://www.dtro.or.kr/front/dtro/cyberstation/station/cyberstation.do",
      },
    ]);
    if (alt.startsWith("대공원")) {
      byLine.set(lineName, [
        ...(byLine.get(lineName) ?? []),
        {
          stationName: "수성알파시티",
          x: Number(x),
          y: Number(y),
          labelDx: 12,
          labelDy: 0,
          sourceId: dtroSourceId,
          sourceName: "대구교통공사 사이버스테이션",
          sourceUrl: "https://www.dtro.or.kr/front/dtro/cyberstation/station/cyberstation.do",
        },
      ]);
    }
  }
  return lineRowsToKeyedRows("03", byLine);
}

function djtcRowsByKey(html, css) {
  if (!html.trim() || !css.trim()) {
    return new Map();
  }
  const cssRows = cssPositionRules(css, /^\.routrack(\d+)$/);
  const rows = [];
  const stationPattern = /<a class="routrack(\d+)"[^>]+title="([^"]+)역"[^>]+index="(\d+)"/g;
  let match;
  while ((match = stationPattern.exec(html)) !== null) {
    const [, trackCode, name, index] = match;
    const position = cssRows.get(trackCode);
    if (!position) {
      continue;
    }
    rows.push({
      stationName: name,
      index: Number(index),
      x: position.left + 10,
      y: position.top + 10,
      labelDx: 0,
      labelDy: 22,
      sourceId: djtcSourceId,
      sourceName: "대전교통공사 사이버스테이션",
      sourceUrl: "https://www.djtc.kr/kor/cyberStation.do?menuIdx=28",
    });
  }
  rows.sort((a, b) => a.index - b.index);
  return lineRowsToKeyedRows("05", new Map([["1호선", rows]]));
}

function lineRowsToKeyedRows(regionCode, byLine) {
  const rows = new Map();
  for (const [lineName, lineRows] of byLine.entries()) {
    const sortedRows = [...lineRows];
    for (let index = 0; index < sortedRows.length; index += 1) {
      const row = sortedRows[index];
      const previous = sortedRows[index - 1];
      const path = previous
        ? `${moveTo(previous.x, previous.y)} ${lineTo(row.x, row.y).trim()}`
        : "";
      const keyedRow = { ...row, path };
      rows.set(svgKey(regionCode, lineName, row.stationName), keyedRow);
      rows.set(svgKey(regionCode, "__any__", row.stationName), keyedRow);
    }
  }
  return rows;
}

function cssPositionRules(css, selectorPattern) {
  const rows = new Map();
  const rulePattern = /([^{]+)\{([^}]+)\}/g;
  let match;
  while ((match = rulePattern.exec(css)) !== null) {
    const selector = match[1].trim().split(/[\n,]/).at(-1).trim();
    const body = match[2];
    const selectorMatch = selectorPattern.exec(selector);
    if (!selectorMatch) {
      continue;
    }
    const top = cssNumber(body, "top");
    const left = cssNumber(body, "left");
    if (top == null && left == null) {
      continue;
    }
    rows.set(selectorMatch[1], { top, left });
  }
  return rows;
}

function cssNumber(body, name) {
  const match = new RegExp(`${name}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)px`).exec(body);
  return match ? Number(match[1]) : null;
}

function cyberNodes(line, color) {
  const scale = 5;
  return (line.stations ?? [])
    .filter((station) => !String(station["data-marker"] ?? "").startsWith("@"))
    .map((station, index) => {
      const [x, y] = String(station["data-coords"] ?? "0,0").split(",").map(Number);
      const labelPos = station["data-labelPos"] ?? "s";
      return {
        x,
        y,
        scaledX: x * scale,
        scaledY: y * scale,
        direction: station["data-dir"] ?? "",
        moveTo: station["data-moveTo"] ?? "",
        stationName: normalizeStationName(station["station-nm"] ?? ""),
        stationCode: station["station-cd"] ?? "",
        labelDx: labelDx(labelPos, station["data-marker"] ?? "", scale),
        labelDy: labelDy(labelPos, station["data-marker"] ?? "", scale),
        color,
        index,
      };
    });
}

function cyberRouteRows(nodes) {
  const rows = [];
  let path = "";
  for (let index = 0; index < nodes.length; index += 1) {
    const current = nodes[index];
    if (!path) {
      path = moveTo(current.scaledX, current.scaledY);
      if (current.stationName) {
        rows.push({ ...current, path });
      }
      continue;
    }
    if (current.moveTo) {
      const [moveX, moveY] = current.moveTo.split(",").map(Number);
      path = moveTo(moveX * 5, moveY * 5);
      if (current.stationName) {
        rows.push({ ...current, path });
      }
      continue;
    }
    const previous = nodes[index - 1];
    const next = nodes[index + 1];
    const post = nodes[index - 2];
    path += pathToNode(previous, current, next, post);
    if (current.stationName) {
      rows.push({ ...current, path });
      path = moveTo(current.scaledX, current.scaledY);
    }
  }
  return rows;
}

function pathToNode(previous, current, next, post) {
  const xDiff = Math.round(Math.abs(current.x - previous.x));
  const yDiff = Math.round(Math.abs(current.y - previous.y));
  if (xDiff === 0) {
    return verticalTo(current.scaledY);
  }
  if (yDiff === 0) {
    return horizonTo(current.scaledX);
  }
  const direction = current.direction.toLowerCase();
  if (!direction) {
    return lineTo(current.scaledX, current.scaledY);
  }
  let xVal = previous.scaledX;
  let yVal = previous.scaledY;
  if (direction === "auto" && next && post) {
    const x1 = post.x, x2 = previous.x, x3 = current.x, x4 = next.x;
    const y1 = post.y, y2 = previous.y, y3 = current.y, y4 = next.y;
    const divisor = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (divisor !== 0) {
      xVal = (((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / divisor) * 5;
      yVal = (((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / divisor) * 5;
    }
  } else {
    const xDiffVal = 5 * (current.x - previous.x);
    const yDiffVal = 5 * (current.y - previous.y);
    const t = { e: 100, w: 100, sc: 5, nc: 5, ec: 95, wc: 95 }[direction] ?? 0;
    xVal += xDiffVal * (t / 100);
    yVal += yDiffVal * ((100 - t) / 100);
  }
  return curveTo(xVal, yVal, current.scaledX, current.scaledY);
}

function lineNameFromSeoulMetro(label) {
  return {
    "GTX-A": "GTX-A",
    "1호선": "1호선",
    "2호선": "2호선",
    "3호선": "3호선",
    "4호선": "4호선",
    "5호선": "5호선",
    "6호선": "6호선",
    "7호선": "7호선",
    "8호선": "8호선",
    "9호선": "9호선",
    "김포골드라인": "김포골드라인",
    "의정부경전철": "의정부",
    "인천1호선": "인천1호선",
    "인천2호선": "인천2호선",
    "경춘선": "경춘",
    "경의·중앙선": "경의중앙",
    "공항철도": "공항",
    "수인분당선": "수인분당",
    "신분당선": "신분당",
    "경강선": "경강",
    "용인경전철": "에버라인",
    "우이신설경전철": "우이신설",
    "서해": "서해선",
    "신림": "신림선",
  }[label] ?? null;
}

export function svgKey(regionCode, lineName, stationName) {
  return `${regionCode}:${normalizedLineName(lineName)}:${normalizedStationNameForMap(stationName)}`;
}

function normalizedLineName(lineName) {
  return {
    "2호선 지선": "2호선",
    동해: "동해선",
    공항: "공항철도",
    신분당: "신분당선",
    서해선: "서해",
    에버라인: "용인에버라인",
    의정부: "의정부경전철",
  }[lineName] ?? lineName;
}

function normalizeStationName(name) {
  return String(name).replace(/\s+/g, "").trim();
}

function normalizedStationNameForMap(name) {
  return normalizeHtmlText(name)
    .replace(/\([^)]*\)/g, "")
    .replace(/\[[^\]]*]/g, "")
    .replace(/[·.\s]/g, "")
    .replace(/역$/g, "")
    .trim();
}

function normalizeHtmlText(value) {
  let text = String(value);
  for (;;) {
    const next = text
      .replace(/<br\s*\/?>/gi, "")
      .replace(/<span class="blind">[\s\S]*?<\/span>/g, "")
      .replace(/<[^>]+>/g, "");
    if (next === text) break;
    text = next;
  }
  return text
    .replace(/[<>]/g, "")
    .replace(/&middot;/g, "·")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, "")
    .trim();
}

function labelDx(labelPos, marker) {
  const lower = String(labelPos).toLowerCase();
  const inter = String(marker).includes("interchange") ? 6 : 0;
  if (lower.includes("e")) return 14 + inter;
  if (lower.includes("w")) return -14 - inter;
  return 0;
}

function labelDy(labelPos, marker) {
  const lower = String(labelPos).toLowerCase();
  const inter = String(marker).includes("interchange") ? 6 : 0;
  if (lower.includes("s")) return 16 + inter;
  if (lower.includes("n")) return -14 - inter;
  return 0;
}

export function moveTo(x, y) {
  return `M${roundPathNumber(x)},${roundPathNumber(y)}`;
}

export function lineTo(x, y) {
  return ` L${roundPathNumber(x)},${roundPathNumber(y)}`;
}

function horizonTo(x) {
  return ` H${roundPathNumber(x)}`;
}

function verticalTo(y) {
  return ` V${roundPathNumber(y)}`;
}

function curveTo(cx, cy, x, y) {
  return ` Q${roundPathNumber(cx)},${roundPathNumber(cy)} ${roundPathNumber(x)},${roundPathNumber(y)}`;
}

function roundPathNumber(value) {
  return Number.parseFloat(Number(value).toFixed(2));
}
