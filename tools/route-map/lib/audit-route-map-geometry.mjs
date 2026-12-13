export function normalizedText(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function isNonNegativeInteger(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function isNonNegativeFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function polygonArea(points) {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    area += current.x * next.y - next.x * current.y;
  }
  return Math.abs(area / 2);
}

export function polygonBounds(points) {
  return points.reduce(
    (bounds, point) => ({
      minX: Math.min(bounds.minX, point.x),
      minY: Math.min(bounds.minY, point.y),
      maxX: Math.max(bounds.maxX, point.x),
      maxY: Math.max(bounds.maxY, point.y),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
}

export function polygonCenter(points) {
  const bounds = polygonBounds(points);
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  };
}

export function boundsOverlap(a, b) {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

export function distanceSquared(a, b) {
  return ((a.x - b.x) ** 2) + ((a.y - b.y) ** 2);
}

export function distanceSquaredToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    return distanceSquared(point, start);
  }
  const t = Math.max(
    0,
    Math.min(
      1,
      (((point.x - start.x) * dx) + ((point.y - start.y) * dy)) /
        lengthSquared,
    ),
  );
  return distanceSquared(point, {
    x: start.x + dx * t,
    y: start.y + dy * t,
  });
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (
    let index = 0, previous = polygon.length - 1;
    index < polygon.length;
    previous = index, index += 1
  ) {
    const current = polygon[index];
    const previousPoint = polygon[previous];
    const crossesY = (current.y > point.y) !== (previousPoint.y > point.y);
    if (!crossesY) {
      continue;
    }
    const intersectionX =
      ((previousPoint.x - current.x) * (point.y - current.y)) /
        (previousPoint.y - current.y) +
      current.x;
    if (point.x < intersectionX) {
      inside = !inside;
    }
  }
  return inside;
}

export function distanceSquaredToPolygon(point, polygon) {
  if (pointInPolygon(point, polygon)) {
    return 0;
  }
  let best = Infinity;
  for (let index = 0; index < polygon.length; index += 1) {
    best = Math.min(
      best,
      distanceSquaredToSegment(
        point,
        polygon[index],
        polygon[(index + 1) % polygon.length],
      ),
    );
  }
  return best;
}

export function hitScore(point, position) {
  const nodeScore = distanceSquared(point, position);
  if (hasValidLabelPolygon(position.labelPolygon)) {
    return Math.min(nodeScore, distanceSquaredToPolygon(point, position.labelPolygon));
  }
  const labelOffset = fallbackLabelOffset(position);
  const labelCenter = {
    x: position.x + labelOffset.x,
    y: position.y + labelOffset.y,
  };
  return Math.min(nodeScore, distanceSquared(point, labelCenter));
}

export function usesOfficialRouteMapSource(position) {
  const sourceId = normalizedText(position.sourceId);
  return (
    sourceId.endsWith("-cyberstation") ||
    sourceId === "qa-wikimedia-seoul-svg-coordinate"
  );
}

export function fallbackLabelOffset(position) {
  if (usesOfficialRouteMapSource(position)) {
    return {
      x: position.labelDx ?? 0,
      y: position.labelDy ?? 0,
    };
  }
  const pathData = normalizedText(position.downPath) !== ""
    ? position.downPath
    : position.upPath;
  if (normalizedText(pathData) === "") {
    return { x: 8, y: 3 };
  }
  const bounds = pathBounds(pathData);
  if (bounds == null) {
    return { x: 8, y: 3 };
  }
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  if (width > height * 1.2) {
    return { x: 0, y: 12 };
  }
  if (height > width * 1.2) {
    return { x: 9, y: 3 };
  }
  return { x: 8, y: -8 };
}

export function pathBounds(pathData) {
  const tokens = [...String(pathData).matchAll(/[A-Za-z]|-?\d+(?:\.\d+)?/g)]
    .map((match) => match[0]);
  let index = 0;
  let command = "";
  let current = { x: 0, y: 0 };
  let lastControl = { x: 0, y: 0 };
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const includePoint = (point) => {
    bounds.minX = Math.min(bounds.minX, point.x);
    bounds.minY = Math.min(bounds.minY, point.y);
    bounds.maxX = Math.max(bounds.maxX, point.x);
    bounds.maxY = Math.max(bounds.maxY, point.y);
  };
  const number = () => Number.parseFloat(tokens[index++]);
  const point = () => ({ x: number(), y: number() });
  const relativePoint = () => {
    const value = point();
    return { x: current.x + value.x, y: current.y + value.y };
  };
  while (index < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[index])) {
      command = tokens[index++];
    }
    switch (command) {
      case "M":
      case "L":
        current = point();
        includePoint(current);
        break;
      case "m":
      case "l":
        current = relativePoint();
        includePoint(current);
        break;
      case "H":
        current = { x: number(), y: current.y };
        includePoint(current);
        break;
      case "h":
        current = { x: current.x + number(), y: current.y };
        includePoint(current);
        break;
      case "V":
        current = { x: current.x, y: number() };
        includePoint(current);
        break;
      case "v":
        current = { x: current.x, y: current.y + number() };
        includePoint(current);
        break;
      case "C": {
        const c1 = point();
        const c2 = point();
        current = point();
        lastControl = c2;
        includePoint(c1);
        includePoint(c2);
        includePoint(current);
        break;
      }
      case "c": {
        const c1 = relativePoint();
        const c2 = relativePoint();
        current = relativePoint();
        lastControl = c2;
        includePoint(c1);
        includePoint(c2);
        includePoint(current);
        break;
      }
      case "S": {
        const c1 = { x: current.x * 2 - lastControl.x, y: current.y * 2 - lastControl.y };
        const c2 = point();
        current = point();
        lastControl = c2;
        includePoint(c1);
        includePoint(c2);
        includePoint(current);
        break;
      }
      case "s": {
        const c1 = { x: current.x * 2 - lastControl.x, y: current.y * 2 - lastControl.y };
        const c2 = relativePoint();
        current = relativePoint();
        lastControl = c2;
        includePoint(c1);
        includePoint(c2);
        includePoint(current);
        break;
      }
      case "Q": {
        const c = point();
        current = point();
        lastControl = c;
        includePoint(c);
        includePoint(current);
        break;
      }
      case "q": {
        const c = relativePoint();
        current = relativePoint();
        lastControl = c;
        includePoint(c);
        includePoint(current);
        break;
      }
      default:
        return bounds.minX === Infinity ? null : bounds;
    }
  }
  return bounds.minX === Infinity ? null : bounds;
}

export function labelPolygonError(value) {
  if (value === undefined || value === null || value === "") {
    return "";
  }
  if (!Array.isArray(value) || value.length < 3) {
    return "labelPolygon must be a polygon with at least three points.";
  }
  for (const [index, point] of value.entries()) {
    if (!point || typeof point !== "object" || Array.isArray(point)) {
      return `labelPolygon[${index}] must be an object point.`;
    }
    if (!isNonNegativeFiniteNumber(point.x) || !isNonNegativeFiniteNumber(point.y)) {
      return `labelPolygon[${index}] must contain finite non-negative x/y.`;
    }
  }
  if (polygonArea(value) <= 0) {
    return "labelPolygon area must be greater than 0.";
  }
  return "";
}

export function hasValidLabelPolygon(value) {
  return (
    Array.isArray(value) &&
    value.length >= 3 &&
    labelPolygonError(value) === ""
  );
}

export function coverageRatio(coveredCount, totalCount) {
  return totalCount === 0
    ? 1
    : Number((coveredCount / totalCount).toFixed(4));
}
