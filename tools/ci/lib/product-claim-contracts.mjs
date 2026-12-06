import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { codepointCompare } from "../../lib/codepoint-compare.mjs";
import { validateSchema } from "./json-schema-lite.mjs";

const PRODUCT_CLAIM_INVENTORY = [
  "PRODUCT_CLAIM_ACCESSIBILITY_PILOT:ACCESSIBILITY_PILOT",
  "PRODUCT_CLAIM_ANONYMOUS_REPORT:ANONYMOUS_REPORT",
  "PRODUCT_CLAIM_JOURNEY_CURRENT:JOURNEY",
  "PRODUCT_CLAIM_JOURNEY_FINAL:JOURNEY",
  "PRODUCT_CLAIM_OFFLINE_MAP_AND_STATION:OFFLINE_MAP_AND_STATION",
  "PRODUCT_CLAIM_PRIVACY:PRIVACY",
  "PRODUCT_CLAIM_PRODUCT_PRINCIPLE:PRODUCT_PRINCIPLE",
  "PRODUCT_CLAIM_PROVENANCE:PROVENANCE",
  "PRODUCT_CLAIM_RELEASE_STATUS:RELEASE_STATUS",
  "PRODUCT_CLAIM_VISION:VISION",
];

const FORBIDDEN_RELEASE_FOCUS_PATTERNS = [
  { pattern: /validat/i, name: "validate" },
  { pattern: /evidence/i, name: "evidence" },
  { pattern: /검증/, name: "검증" },
  { pattern: /근거/, name: "근거" },
  { pattern: /pilot/i, name: "pilot" },
  { pattern: /gate/i, name: "gate" },
  { pattern: /(?:^|[^A-Z0-9_])NO_GO(?=$|[^A-Z0-9_])/, name: "NO_GO" },
];

function isSortedUnique(values) {
  return Array.isArray(values) && values.every((value, index) => index === 0 || codepointCompare(values[index - 1], value) < 0);
}

export function validateProductClaimCatalog(catalog, schema, errors, { releaseDecision, forbiddenClaims, publicCopy = null }) {
  const result = validateSchema(schema, catalog);
  errors.push(...result.errors.map((error) => `product-claim-catalog: ${error}`));
  if (!result.ok) return;
  validateProductClaimReleaseAndPublicCopy(catalog, releaseDecision, forbiddenClaims, errors);
  validateProductClaimInventory(catalog, errors);
  validateProductClaimDecisionTokens(catalog, releaseDecision, publicCopy, errors);
  validateProductClaimSemantics(catalog.claims, errors);
}

function validateProductClaimReleaseAndPublicCopy(catalog, releaseDecision, forbiddenClaims, errors) {
  if (catalog.releaseDecision !== releaseDecision?.decision?.currentLaunchDecision) {
    errors.push("product-claim-catalog: releaseDecision은 releaseDecisionSource의 currentLaunchDecision과 일치해야 한다");
  }
  if (catalog.publicCopyPolicy !== "release/product-gates/forbidden-release-claims.json") {
    errors.push("product-claim-catalog: publicCopyPolicy source가 일치해야 한다");
  }
  if (!Array.isArray(forbiddenClaims?.scanTargets) || !forbiddenClaims.scanTargets.some((target) => target?.path === "README.md")) {
    errors.push("product-claim-catalog: publicCopyPolicy의 README.md scan target이 필요하다");
  }
}

function validateProductClaimInventory(catalog, errors) {
  const claimIds = catalog.claims.map(({ claimId }) => claimId);
  if (!isSortedUnique(claimIds)) errors.push("product-claim-catalog: claimId는 codepoint sorted-unique여야 한다");
  const claimInventory = catalog.claims.map(({ claimId, topic }) => `${claimId}:${topic}`);
  if (!isDeepStrictEqual(claimInventory, PRODUCT_CLAIM_INVENTORY)) {
    errors.push("product-claim-catalog: required claim inventory가 정확히 일치해야 한다");
  }
}

function extractFocusSection(text, surface) {
  if (surface.includes("README.ko")) {
    const match = text.match(/### 지금은\s*([\s\S]*?)(?=\n### |\n---|$)/);
    return match ? match[1] : null;
  } else {
    const match = text.match(/## Current focus\s*([\s\S]*?)(?=\n## |\n---|$)/);
    return match ? match[1] : null;
  }
}

function validateReadmePublicCopy(surface, copy, decision, catalog, errors) {
  const tokens = [...copy.matchAll(/(?:^|[^A-Z0-9_])(NO_GO|GO)(?=$|[^A-Z0-9_])/g)].map(([, token]) => token);
  if (tokens.length > 0) {
    errors.push(`product-claim-catalog: ${surface} decision token(NO_GO/GO) 노출은 금지된다`);
  }

  const lang = surface.includes("README.ko") ? "ko" : "en";
  const expectedCopy = catalog?.releaseStatusCopy?.[decision]?.[lang];
  const otherDecision = decision === "GO" ? "NO_GO" : "GO";
  const otherCopy = catalog?.releaseStatusCopy?.[otherDecision]?.[lang];

  if (expectedCopy) {
    const occurrences = copy.split(expectedCopy).length - 1;
    if (occurrences === 0) {
      errors.push(`product-claim-catalog: ${surface} release status copy 누락: ${decision} 상품 문구가 필요하다`);
    } else if (occurrences > 1) {
      errors.push(`product-claim-catalog: ${surface} release status copy 중복: ${decision} 상품 문구는 정확히 한 번 나와야 한다`);
    }
  }

  if (otherCopy && copy.includes(otherCopy)) {
    errors.push(`product-claim-catalog: ${surface}에 다른 결정(${otherDecision}) 상품 문구가 포함되어서는 안 된다`);
  }

  const focusSection = extractFocusSection(copy, surface);
  if (focusSection) {
    for (const { pattern, name } of FORBIDDEN_RELEASE_FOCUS_PATTERNS) {
      if (pattern.test(focusSection)) {
        errors.push(`product-claim-catalog: ${surface} focus 절에 금지 단어 '${name}'가 포함되어 있다`);
      }
    }
  }
}

function validateProductClaimDecisionTokens(catalog, releaseDecision, publicCopy, errors) {
  const releaseStatusClaim = catalog.claims?.find(({ claimId }) => claimId === "PRODUCT_CLAIM_RELEASE_STATUS");
  const decision = releaseDecision?.decision?.currentLaunchDecision;
  if (releaseStatusClaim != null) validateReleaseDecisionToken("release-status claim", releaseStatusClaim.copyKo, decision, errors);
  // publicCopy는 { en, ko }다. 읽지 못한 쪽은 null이며 그 오류는 readProductClaimReadme가 이미 남겼다.
  if (publicCopy?.en != null) validateReadmePublicCopy("README.md", publicCopy.en, decision, catalog, errors);
  if (publicCopy?.ko != null) validateReadmePublicCopy("README.ko.md", publicCopy.ko, decision, catalog, errors);
}

function validateProductClaimSemantics(claims, errors) {
  for (const claim of claims) {
    for (const field of ["surface", "requiredEvidence", "forbiddenWhen", "reviewTrigger"]) {
      if (!isSortedUnique(claim[field])) errors.push(`product-claim-catalog: ${claim.claimId} ${field}는 codepoint sorted-unique여야 한다`);
    }
    const currentPublic = claim.surface.length > 0;
    if (currentPublic && !["CURRENTLY_IMPLEMENTED_AND_EVIDENCED", "CURRENT_EXTERNAL_OR_DATA_BLOCKER"].includes(claim.assertionState)) {
      errors.push(`product-claim-catalog: ${claim.claimId} current public claim assertionState가 유효하지 않다`);
    }
    if (claim.assertionState === "CURRENTLY_IMPLEMENTED_AND_EVIDENCED" && claim.requiredEvidence.length === 0) {
      errors.push(`product-claim-catalog: ${claim.claimId} requiredEvidence가 필요하다`);
    }
    if (claim.assertionState === "REQUIRED_FINAL_PRODUCTION_BEHAVIOR" && currentPublic) {
      errors.push(`product-claim-catalog: ${claim.claimId} required-final claim은 current surface를 가질 수 없다`);
    }
  }
}

export function readProductClaimReadme(path, label, errors) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    errors.push(`product-claim-catalog: ${label} public surface를 읽을 수 없다`);
    return null;
  }
}

export function loadProductClaimInput(path, label, errors) {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    if (value == null || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    errors.push(`product-claim-catalog: ${label} input이 유효한 JSON object여야 한다`);
    return null;
  }
}

function validateReleaseDecisionToken(surface, copy, decision, errors) {
  const tokens = [...copy.matchAll(/(?:^|[^A-Z0-9_])(NO_GO|GO)(?=$|[^A-Z0-9_])/g)].map(([, token]) => token);
  if (tokens.length !== 1 || tokens[0] !== decision) {
    errors.push(`product-claim-catalog: ${surface} decision token은 currentLaunchDecision과 정확히 하나 일치해야 한다`);
  }
}
