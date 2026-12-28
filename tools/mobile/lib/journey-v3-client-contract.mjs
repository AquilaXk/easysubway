import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const resourcePaths = Object.freeze([
  'contracts/api/journey-v3-error-catalog.json',
  'contracts/api/journey-v3-error-disposition.json',
  'contracts/api/journey-v3-session-integrity.json',
  'contracts/api/journey-v3.openapi.yaml',
]);

export const expectedOperations = new Map([
  ['/api/v3/journeys/session', { id: 'issueJourneySession', responses: ['200', '400', '403', '503'], request: 'JourneySessionRequest', success: 'JourneySessionResponse' }],
  ['/api/v3/journeys/search', { id: 'searchJourneys', responses: ['200', '400', '404', '422', '503', '504', '401', '429'], request: 'JourneySearchRequest', success: 'JourneySearchSuccess' }],
  ['/api/v3/journeys/profile', { id: 'profileJourneys', responses: ['200', '400', '404', '422', '503', '504', '401', '429'], request: 'JourneyProfileRequest', success: 'JourneyProfileSuccess' }],
  ['/api/v3/station-timetables/search', { id: 'searchStationTimetables', responses: ['200', '400', '404', '503', '401', '429'], request: 'StationTimetableSearchRequest', success: 'StationTimetableSearchSuccess' }],
]);

export const expectedErrorTuples = [
  ['searchJourneys', 400, 'INVALID_JOURNEY_REQUEST'], ['searchJourneys', 404, 'STATION_NOT_FOUND'], ['searchJourneys', 422, 'ROUTE_NOT_FOUND'], ['searchJourneys', 422, 'ACCESSIBILITY_CONSTRAINT_UNSATISFIED'], ['searchJourneys', 503, 'ROUTING_BUNDLE_UNAVAILABLE'], ['searchJourneys', 503, 'ROUTING_BUNDLE_STALE'], ['searchJourneys', 503, 'TIMETABLE_UNAVAILABLE'], ['searchJourneys', 503, 'TIMETABLE_STALE'], ['searchJourneys', 503, 'REALTIME_REQUIRED_UNAVAILABLE'], ['searchJourneys', 503, 'ROUTING_IDENTITY_MISMATCH'], ['searchJourneys', 503, 'ROUTE_SERVICE_UNAVAILABLE'], ['searchJourneys', 503, 'FACILITY_STATUS_UNAVAILABLE'], ['searchJourneys', 504, 'JOURNEY_SEARCH_TIMEOUT'],
  ['searchStationTimetables', 400, 'INVALID_JOURNEY_REQUEST'], ['searchStationTimetables', 404, 'STATION_LINE_NOT_FOUND'], ['searchStationTimetables', 404, 'TIMETABLE_NOT_COVERED'], ['searchStationTimetables', 503, 'TIMETABLE_UNAVAILABLE'], ['searchStationTimetables', 503, 'TIMETABLE_STALE'], ['searchStationTimetables', 503, 'TIMETABLE_IDENTITY_MISMATCH'],
  ['profileJourneys', 400, 'INVALID_TEMPORAL_QUERY'], ['profileJourneys', 400, 'TEMPORAL_WINDOW_TOO_LARGE'], ['profileJourneys', 404, 'STATION_NOT_FOUND'], ['profileJourneys', 422, 'NO_SERVICE_IN_DEPARTURE_WINDOW'], ['profileJourneys', 422, 'NO_ROUTE_ARRIVING_BY_DEADLINE'], ['profileJourneys', 422, 'NO_LAST_CONNECTION'], ['profileJourneys', 422, 'REALTIME_NOT_APPLICABLE_TO_TEMPORAL_QUERY'], ['profileJourneys', 422, 'TEMPORAL_QUERY_TOO_COMPLEX'], ['profileJourneys', 503, 'REALTIME_REQUIRED_UNAVAILABLE'], ['profileJourneys', 503, 'ROUTING_BUNDLE_UNAVAILABLE'], ['profileJourneys', 503, 'ROUTING_BUNDLE_STALE'], ['profileJourneys', 503, 'ROUTING_IDENTITY_MISMATCH'], ['profileJourneys', 503, 'RAPTOR_FRONTIER_CAPACITY_EXCEEDED'], ['profileJourneys', 503, 'FACILITY_STATUS_UNAVAILABLE'], ['profileJourneys', 504, 'JOURNEY_PROFILE_TIMEOUT'],
  ['searchJourneys', 401, 'ROUTE_SESSION_REQUIRED'], ['searchJourneys', 429, 'ROUTE_RATE_LIMITED'],
  ['searchStationTimetables', 401, 'ROUTE_SESSION_REQUIRED'], ['searchStationTimetables', 429, 'ROUTE_RATE_LIMITED'],
  ['profileJourneys', 401, 'ROUTE_SESSION_REQUIRED'], ['profileJourneys', 429, 'ROUTE_RATE_LIMITED'],
  ['issueJourneySession', 400, 'INVALID_JOURNEY_SESSION_REQUEST'], ['issueJourneySession', 403, 'ROUTE_SESSION_ATTESTATION_REJECTED'], ['issueJourneySession', 503, 'ROUTE_SESSION_ATTESTATION_UNAVAILABLE'],
];

export const expectedSchemasProjectionSha256 = '5da83c6d089384817643614dcc448a4fe06a31a7d7d4a1a31cc2ca733617db66';

export const exactSessionIntegrity = Object.freeze({
  schemaVersion: 'JOURNEY_V3_SESSION_INTEGRITY_V1', artifactKind: 'journey-v3-session-integrity', operationId: 'issueJourneySession',
  nonce: { source: 'CSPRNG', entropyBytes: 16, encoding: 'BASE64URL_NO_PADDING', pattern: '^[A-Za-z0-9_-]{21}[AQgw]$', lifecycle: 'ONE_PER_SESSION_ISSUANCE' },
  requestHash: { requestType: 'PLAY_INTEGRITY_STANDARD', algorithm: 'SHA-256', encoding: 'BASE64URL_NO_PADDING', pattern: '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$', canonicalPayloadUtf8Template: '{"clientNonce":"<clientNonce>","purpose":"journey:v3:session","version":1}', purpose: 'journey:v3:session', version: 1, sensitivePlaintextAllowed: false },
  verdict: { expectedRequestPackageName: 'com.easysubway.app', expectedAppPackageName: 'com.easysubway.app', maxAgeSeconds: 120, futureTimestampAllowed: false, requiredAppRecognitionVerdict: 'PLAY_RECOGNIZED', requiredAppLicensingVerdict: 'LICENSED', requiredDeviceRecognitionVerdict: 'MEETS_DEVICE_INTEGRITY', configuredCertificateSha256Required: true, configuredCertificateSha256Encoding: 'BASE64URL_NO_PADDING', requestHashConstantTimeEqualityRequired: true, nonceSingleUseRequired: true, nonceClaimTtlSeconds: 120 },
  session: { scope: 'journey:v3', ttlSeconds: 600 },
});

// #438 transition policy, part 1: contract additions from backend PRs that are
// approved but not merged, so no published contract bundle carries them yet.
// They are overlaid on the locked contract so the client is ready before the
// backend deploys. Each entry mirrors the PR's journey-v3.openapi.yaml change
// (descriptions omitted). When the lock moves to a bundle that already has an
// entry, generation fails until the entry is removed here.
export const pendingContractAdditions = Object.freeze([
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#JourneyRideLeg.serviceClass',
    schema: 'JourneyRideLeg',
    property: 'serviceClass',
    definition: Object.freeze({
      type: 'string',
      enum: ['SUBWAY', 'ITX_CHEONGCHUN'],
    }),
  }),
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#FarePreference',
    schema: 'FarePreference',
    definition: Object.freeze({
      type: 'string',
      enum: ['BALANCED', 'LOWEST_FARE'],
    }),
  }),
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#JourneySearchRequest.excludeLines',
    schema: 'JourneySearchRequest',
    property: 'excludeLines',
    definition: Object.freeze({
      type: 'array',
      maxItems: 32,
      uniqueItems: true,
      items: Object.freeze({
        type: 'string',
        minLength: 1,
      }),
    }),
  }),
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#JourneySearchRequest.excludeExpress',
    schema: 'JourneySearchRequest',
    property: 'excludeExpress',
    definition: Object.freeze({
      type: 'boolean',
      default: false,
    }),
  }),
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#JourneySearchRequest.farePreference',
    schema: 'JourneySearchRequest',
    property: 'farePreference',
    definition: Object.freeze({
      $ref: '#/components/schemas/FarePreference',
    }),
  }),
  Object.freeze({
    source: 'contracts/api/journey-v3.openapi.yaml#JourneySearchRequest.avoidCrowded',
    schema: 'JourneySearchRequest',
    property: 'avoidCrowded',
    definition: Object.freeze({
      type: 'boolean',
      default: false,
    }),
  }),
]);

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const codepointCompare = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
export const fail = (message) => { throw new Error(`generate-journey-v3-client: ${message}`); };
export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) return `{${Object.keys(value).sort(codepointCompare).map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function duplicateFreeJson(text, label) {
  let index = 0;
  const whitespace = () => { while (/\s/.test(text[index] ?? '')) index += 1; };
  const string = () => { const start = index; index += 1; let escaped = false; while (index < text.length) { const c = text[index++]; if (!escaped && c === '"') return JSON.parse(text.slice(start, index)); if (!escaped && c < ' ') fail(`${label} has invalid JSON string`); escaped = !escaped && c === '\\'; if (c !== '\\') escaped = false; } fail(`${label} has unterminated JSON string`); };
  const value = () => { whitespace(); const c = text[index]; if (c === '"') { string(); return; } if (c === '{') { index += 1; whitespace(); const keys = new Set(); if (text[index] === '}') { index += 1; return; } while (true) { whitespace(); if (text[index] !== '"') fail(`${label} has malformed JSON object`); const key = string(); if (keys.has(key)) fail(`${label} has duplicate key ${key}`); keys.add(key); whitespace(); if (text[index++] !== ':') fail(`${label} has malformed JSON object`); value(); whitespace(); if (text[index] === '}') { index += 1; return; } if (text[index++] !== ',') fail(`${label} has malformed JSON object`); } } if (c === '[') { index += 1; whitespace(); if (text[index] === ']') { index += 1; return; } while (true) { value(); whitespace(); if (text[index] === ']') { index += 1; return; } if (text[index++] !== ',') fail(`${label} has malformed JSON array`); } } const primitive = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(index)); if (!primitive) fail(`${label} has malformed JSON value`); index += primitive[0].length; };
  try { value(); whitespace(); if (index !== text.length) fail(`${label} has trailing JSON content`); return JSON.parse(text); } catch (error) { if (error.message.startsWith('generate-journey-v3-client:')) throw error; fail(`${label} is not valid JSON`); }
}

export function exactKeys(value, keys, label) {
  if (!isObject(value) || Object.keys(value).length !== keys.length || keys.some((key) => !(key in value))) {
    fail(`${label} has unexpected or missing fields`);
  }
}

export function regular(path, label) {
  if (constants.O_NOFOLLOW === undefined) fail('O_NOFOLLOW is required');
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    if (!fstatSync(fd).isFile()) fail(`${label} must be regular`);
    return readFileSync(fd);
  } catch (error) {
    if (error.message.startsWith('generate-journey-v3-client:')) throw error;
    fail(`${label} must be a regular non-symlink file`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function ref(value, label) {
  if (typeof value !== 'string' || !/^#\/components\/schemas\/[A-Z][A-Za-z0-9]+$/.test(value)) fail(`${label} must be a local component reference`);
  return value.slice('#/components/schemas/'.length);
}

function parseScalar(raw, label) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw === 'null') return null;
  if (/^-?(?:0|[1-9]\d*)$/.test(raw)) return Number(raw);
  if (raw.startsWith('"')) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed !== 'string') throw new Error();
      return parsed;
    } catch {
      fail(`${label} has invalid quoted scalar`);
    }
  }
  if (raw.startsWith('[') && raw.endsWith(']')) {
    const inner = raw.slice(1, -1).trim();
    if (inner === '') return [];
    if (/[{}]/.test(inner)) fail(`${label} has unsupported inline construct`);
    const items = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === '"') inQuotes = !inQuotes;
      if (ch === ',' && !inQuotes) {
        items.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    items.push(cur.trim());
    return items.map((part) => parseScalar(part, label));
  }
  if (/^[^\s][^#{}[\]]*$/.test(raw)) return raw;
  fail(`${label} has unsupported YAML scalar`);
}

function parseYaml(text) {
  if (!text.endsWith('\n') || /\t|(^|\s)[&*!]|(^|\s)<<:|(^|\s)(?:\||>[^-]|\>[\r\n])/m.test(text)) fail('OpenAPI has unsupported YAML construct');
  const lines = text.split('\n').slice(0, -1).map((line, index) => ({ line, number: index + 1 }));
  if (lines.some(({ line }) => /[ \t]$/.test(line))) fail('OpenAPI has noncanonical YAML whitespace');
  let index = 0;
  const current = () => lines[index];
  const indentOf = (line) => line.match(/^ */)[0].length;
  const keyValue = (body, label) => {
    const match = /^("(?:[^"\\]|\\.)+"|\$ref|\/[A-Za-z0-9_./{}-]*|[A-Za-z][A-Za-z0-9_./$-]*):(?: ?(.+))?$/.exec(body);
    if (!match) fail(`${label} has unsupported YAML mapping`);
    const key = match[1].startsWith('"') ? parseScalar(match[1], label) : match[1];
    return [key, match[2] ?? ''];
  };
  const foldedScalar = (parentIndent) => {
    const paragraphs = [];
    let paragraph = [];
    while (current()) {
      if (current().line === '') {
        let lookahead = index;
        while (lines[lookahead] && lines[lookahead].line === '') lookahead += 1;
        if (!lines[lookahead] || indentOf(lines[lookahead].line) <= parentIndent) {
          fail('OpenAPI has noncanonical YAML whitespace');
        }
        if (paragraph.length > 0) {
          paragraphs.push(paragraph.join(' '));
          paragraph = [];
        }
        index = lookahead;
        continue;
      }
      if (indentOf(current().line) <= parentIndent) break;
      paragraph.push(current().line.trim());
      index += 1;
    }
    if (paragraph.length > 0) paragraphs.push(paragraph.join(' '));
    return paragraphs.join('\n');
  };
  const block = (indent) => {
    if (!current() || current().line === '' || indentOf(current().line) !== indent) {
      fail(current()?.line === '' ? 'OpenAPI has noncanonical YAML whitespace' : `OpenAPI line ${current()?.number ?? 'EOF'} has noncanonical indentation`);
    }
    const sequence = current().line.slice(indent).startsWith('-');
    const result = sequence ? [] : {};
    while (current() && current().line !== '' && indentOf(current().line) === indent) {
      const body = current().line.slice(indent);
      if (sequence) {
        if (!body.startsWith('- ') || body === '-') fail(`OpenAPI line ${current().number} has unsupported YAML sequence`);
        const rest = body.slice(2);
        index += 1;
        if (/^[A-Za-z$][A-Za-z0-9_$-]*:/.test(rest)) {
          const [key, raw] = keyValue(rest, `OpenAPI line ${lines[index - 1].number}`);
          const entry = {};
          if (raw === '') entry[key] = current() && indentOf(current().line) > indent ? block(indent + 2) : fail(`OpenAPI line ${lines[index - 1].number} needs child`);
          else if (raw === '>-') entry[key] = foldedScalar(indent);
          else entry[key] = parseScalar(raw, `OpenAPI line ${lines[index - 1].number}`);
          if (current() && indentOf(current().line) === indent + 2 && !current().line.slice(indent + 2).startsWith('-')) {
            const tail = block(indent + 2);
            for (const [tailKey, tailValue] of Object.entries(tail)) {
              if (tailKey in entry) fail(`OpenAPI line ${current()?.number ?? 'EOF'} has duplicate key ${tailKey}`);
              entry[tailKey] = tailValue;
            }
          }
          result.push(entry);
        } else result.push(parseScalar(rest, `OpenAPI line ${lines[index - 1].number}`));
      } else {
        if (body.startsWith('- ')) fail(`OpenAPI line ${current().number} mixes YAML sequence and mapping`);
        const [key, raw] = keyValue(body, `OpenAPI line ${current().number}`);
        if (key in result) fail(`OpenAPI line ${current().number} has duplicate key ${key}`);
        index += 1;
        if (raw === '') result[key] = (current() && indentOf(current().line) > indent ? block(indent + 2) : fail(`OpenAPI line ${lines[index - 1].number} needs child`));
        else if (raw === '>-') result[key] = foldedScalar(indent);
        else result[key] = parseScalar(raw, `OpenAPI line ${lines[index - 1].number}`);
      }
      if (current() && indentOf(current().line) > indent && !sequence) fail(`OpenAPI line ${current().number} has noncanonical indentation`);
    }
    return result;
  };
  const parsed = block(0);
  if (index !== lines.length) fail(current()?.line === '' ? 'OpenAPI has noncanonical YAML whitespace' : `OpenAPI line ${current().number} has noncanonical indentation`);
  return parsed;
}

function validateLock(lock) {
  exactKeys(lock, ['schemaVersion', 'component', 'bundleVersion', 'producer', 'artifact', 'payload', 'publicationReceiptSha256', 'resources'], 'lock');
  exactKeys(lock.producer, ['repository', 'gitSha'], 'lock.producer');
  exactKeys(lock.artifact, ['repository', 'manifestDigest', 'artifactType'], 'lock.artifact');
  exactKeys(lock.payload, ['fileName', 'mediaType', 'sha256'], 'lock.payload');
  if (lock.schemaVersion !== 2 || lock.component !== 'backend' || lock.bundleVersion !== '2.0.0' || !/^[a-f0-9]{40}$/.test(lock.producer.gitSha) || !/^sha256:[a-f0-9]{64}$/.test(lock.artifact.manifestDigest) || !/^[a-f0-9]{64}$/.test(lock.payload.sha256) || !/^[a-f0-9]{64}$/.test(lock.publicationReceiptSha256)) fail('lock has unsupported identity');
  if (!Array.isArray(lock.resources) || lock.resources.length !== 4) fail('lock must have exactly four resources');
  lock.resources.forEach((resource, index) => {
    exactKeys(resource, ['id', 'path', 'owner', 'mediaType', 'sha256'], `lock resource ${index}`);
    if (resource.path !== resourcePaths[index] || !/^[a-f0-9]{64}$/.test(resource.sha256)) fail('lock resource path or SHA-256 is invalid');
  });
}

function validateSessionIntegrity(bytes) {
  const sessionIntegrity = duplicateFreeJson(bytes.toString('utf8'), 'session integrity');
  const assertPublishedKeyOrder = (actual, expected) => {
    if (!isObject(actual) || JSON.stringify(Object.keys(actual)) !== JSON.stringify(Object.keys(expected))) fail('session integrity keys must use the published order');
    for (const key of Object.keys(expected)) if (isObject(expected[key])) assertPublishedKeyOrder(actual[key], expected[key]);
  };
  assertPublishedKeyOrder(sessionIntegrity, exactSessionIntegrity);
  if (canonicalJson(sessionIntegrity) !== canonicalJson(exactSessionIntegrity)) fail('session integrity must match the closed published schema');
  return Object.freeze(sessionIntegrity);
}

function validateStage(lock, lockBytes, root, snapshot) {
  const receiptBytes = snapshot?.stageReceiptBytes ?? regular(join(root, 'journey-v3-contract-stage-receipt.json'), 'stage receipt');
  const receipt = duplicateFreeJson(receiptBytes.toString('utf8'), 'stage receipt');
  exactKeys(receipt, ['schemaVersion', 'lockSha256', 'payloadSha256', 'publicationReceiptSha256', 'artifact', 'resources'], 'stage receipt');
  if (receipt.schemaVersion !== 1 || receipt.lockSha256 !== sha256(lockBytes) || receipt.payloadSha256 !== lock.payload.sha256 || receipt.publicationReceiptSha256 !== lock.publicationReceiptSha256 || JSON.stringify(receipt.artifact) !== JSON.stringify(lock.artifact) || !isObject(receipt.resources) || JSON.stringify(Object.keys(receipt.resources)) !== JSON.stringify(resourcePaths)) fail('stage receipt does not bind the raw lock identity');
  for (const resource of lock.resources) {
    const bytes = snapshot?.resourceBytes[resource.path] ?? regular(join(root, resource.path), resource.path);
    if (sha256(bytes) !== resource.sha256 || receipt.resources[resource.path] !== resource.sha256) fail(`${resource.path} SHA-256 does not match staged lock`);
  }
}

function assertAllowed(value, keys, label) {
  if (!isObject(value) || Object.keys(value).some((key) => !keys.includes(key))) fail(`${label} has unsupported schema construct`);
}

function validateSchemas(schemas, enforceSchemasProjection) {
  if (!isObject(schemas) || Object.keys(schemas).length === 0) fail('components.schemas must be nonempty');
  const state = new Map();
  const visit = (name) => {
    if (!(name in schemas)) fail(`unresolved schema reference ${name}`);
    if (state.get(name) === 'visiting') fail(`cyclic schema reference ${name}`);
    if (state.get(name) === 'done') return;
    state.set(name, 'visiting');
    schema(schemas[name], name);
    state.set(name, 'done');
  };
  const nullableFields = new Set(['JourneySourceIdentity.realtimeSnapshotId', 'JourneyProfileSourceIdentity.realtimeSnapshotId', 'Journey.realtimeDepartureTime', 'Journey.realtimeArrivalTime', 'JourneyRideLeg.realtimeDepartureTime', 'JourneyRideLeg.realtimeArrivalTime', 'JourneyRideStop.plannedArrivalTime', 'JourneyRideStop.plannedDepartureTime', 'JourneyRideStop.realtimeArrivalTime', 'JourneyRideStop.realtimeDepartureTime', 'StationTimetableDirectionGroup.directionName']);
  const schema = (value, label) => {
    if (!isObject(value)) fail(`${label} must be a schema object`);
    if ('$ref' in value) { assertAllowed(value, ['$ref'], label); visit(ref(value.$ref, label)); return; }
    if ('oneOf' in value) {
      assertAllowed(value, ['oneOf', 'description'], label);
      const descriptor = { JourneyDeparture: { tag: 'mode', refs: ['JourneyDepartureNow', 'JourneyDepartureScheduled'] }, JourneyLeg: { tag: 'type', refs: ['JourneyEntryLeg', 'JourneyRideLeg', 'JourneyTransferLeg', 'JourneyExitLeg'] }, StationTimetableSelector: { tag: 'kind', refs: ['StationTimetableServiceDateSelector', 'StationTimetableDayTypeSelector', 'StationTimetableNextDeparturesSelector'] } }[label];
      if (!descriptor) {
        for (const part of value.oneOf) {
          if (!isObject(part) || Object.keys(part).length !== 1 || !('$ref' in part)) fail(`${label} oneOf is unsupported`);
          visit(ref(part.$ref, label));
        }
        return;
      }
      if (value.oneOf.length !== descriptor.refs.length) fail(`${label} must be the exact closed tagged oneOf`);
      const tags = new Set();
      for (const [index, part] of value.oneOf.entries()) {
        if (!isObject(part) || Object.keys(part).length !== 1 || ref(part.$ref, label) !== descriptor.refs[index]) fail(`${label} oneOf is unsupported`);
        const target = descriptor.refs[index];
        visit(target);
        const tag = schemas[target]?.properties?.[descriptor.tag]?.enum;
        if (!Array.isArray(tag) || tag.length !== 1 || tags.has(tag[0])) fail(`${label} oneOf is not tagged by ${descriptor.tag}`);
        tags.add(tag[0]);
      }
      return;
    }
    if (value.type === 'object') {
      assertAllowed(value, ['type', 'additionalProperties', 'required', 'properties', 'not', 'description', 'deprecated'], label);
      if ('deprecated' in value && value.deprecated !== true) fail(`${label} has invalid deprecated flag`);
      const isOptionalAllowed = label === 'JourneyTransferLeg' || label === 'JourneySearchRequest' || label === 'JourneyRideLeg' || label === 'JourneyPlatformGap' || label === 'JourneyFare' || label === 'Journey';
      if (value.additionalProperties !== false || !Array.isArray(value.required) || !isObject(value.properties) || new Set(value.required).size !== value.required.length || (!isOptionalAllowed && Object.keys(value.properties).length !== value.required.length) || value.required.some((key) => !(key in value.properties))) fail(`${label} must have an exact closed required property set`);
      for (const [key, child] of Object.entries(value.properties)) {
        if (!/^[A-Za-z][A-Za-z0-9]*$/.test(key)) fail(`${label} has unsupported property`);
        schema(child, `${label}.${key}`);
      }
      if ('not' in value && (!isObject(value.not) || !Array.isArray(value.not.required) || !isObject(value.not.properties))) fail(`${label} has unsupported not constraint`);
      return;
    }
    if (value.type === 'string') {
      assertAllowed(value, ['type', 'minLength', 'maxLength', 'pattern', 'format', 'enum', 'nullable', 'description'], label);
      for (const key of ['minLength', 'maxLength']) if (key in value && (!Number.isInteger(value[key]) || value[key] < 0)) fail(`${label} has invalid ${key}`);
      if ('minLength' in value && 'maxLength' in value && value.minLength > value.maxLength) fail(`${label} has unordered lengths`);
      if ('pattern' in value) { if (typeof value.pattern !== 'string' || value.pattern.length === 0) fail(`${label} has invalid pattern`); try { new RegExp(value.pattern); } catch { fail(`${label} has invalid pattern`); } }
      if ('format' in value && !['date', 'date-time'].includes(value.format)) fail(`${label} has unsupported string format`);
      if ('enum' in value && (!Array.isArray(value.enum) || value.enum.length === 0 || value.enum.some((item) => typeof item !== 'string') || new Set(value.enum).size !== value.enum.length)) fail(`${label} has invalid string enum`);
      if ('nullable' in value && (value.nullable !== true || !nullableFields.has(label))) fail(`${label} has unsupported nullable string`);
      return;
    }
    if (value.type === 'integer') {
      assertAllowed(value, ['type', 'minimum', 'maximum', 'default', 'description'], label);
      for (const key of ['minimum', 'maximum']) if (key in value && (!Number.isInteger(value[key]))) fail(`${label} has invalid ${key}`);
      if ('minimum' in value && 'maximum' in value && value.minimum > value.maximum) fail(`${label} has unordered integer bounds`);
      return;
    }
    if (value.type === 'boolean') {
      assertAllowed(value, ['type', 'default', 'description'], label);
      return;
    }
    if (value.type === 'array') {
      assertAllowed(value, ['type', 'minItems', 'maxItems', 'uniqueItems', 'items', 'description'], label);
      for (const key of ['minItems', 'maxItems']) if (key in value && (!Number.isInteger(value[key]) || value[key] < 0)) fail(`${label} has invalid ${key}`);
      if ('minItems' in value && 'maxItems' in value && value.minItems > value.maxItems) fail(`${label} has unordered array bounds`);
      if ('uniqueItems' in value && typeof value.uniqueItems !== 'boolean') fail(`${label} has invalid uniqueItems`);
      if (!('items' in value)) fail(`${label} array items are required`);
      schema(value.items, `${label}.items`);
      return;
    }
    fail(`${label} has unsupported schema type`);
  };
  for (const name of Object.keys(schemas)) visit(name);
  if (enforceSchemasProjection) {
    const projectionSha256 = sha256(Buffer.from(canonicalJson(schemas), 'utf8'));
    if (projectionSha256 !== expectedSchemasProjectionSha256) fail(`components.schemas projection SHA-256 does not match ${projectionSha256}`);
  }
  return schemas;
}

function applyPendingContractAdditions(lockedSchemas, pendingAdditions = pendingContractAdditions) {
  const schemas = JSON.parse(JSON.stringify(lockedSchemas));
  for (const entry of pendingAdditions) {
    const definition = JSON.parse(JSON.stringify(entry.definition));
    if (entry.property === undefined) {
      if (entry.schema in schemas) fail(`pending contract addition ${entry.schema} (${entry.source}) is already in the locked contract; remove it from pendingContractAdditions`);
      schemas[entry.schema] = definition;
      continue;
    }
    const target = schemas[entry.schema];
    if (!isObject(target) || !isObject(target.properties)) fail(`pending contract addition target ${entry.schema} is missing from the locked contract`);
    const existing = target.properties[entry.property];
    if (entry.replaces !== undefined) {
      if (canonicalJson(existing) === canonicalJson(definition)) fail(`pending contract change ${entry.schema}.${entry.property} (${entry.source}) is already in the locked contract; remove it from pendingContractAdditions`);
      if (canonicalJson(existing) !== canonicalJson(entry.replaces)) fail(`pending contract change ${entry.schema}.${entry.property} (${entry.source}) no longer matches the locked contract`);
      target.properties[entry.property] = definition;
      continue;
    }
    if (existing !== undefined) fail(`pending contract addition ${entry.schema}.${entry.property} (${entry.source}) is already in the locked contract; remove it from pendingContractAdditions`);
    target.properties[entry.property] = definition;
    if (entry.required) target.required = [...target.required, entry.property];
  }
  return schemas;
}

function responseSchema(response, label) {
  if (!isObject(response) || !isObject(response.content) || Object.keys(response.content).length !== 1 || !isObject(response.content['application/json']) || !isObject(response.content['application/json'].schema)) fail(`${label} must have only JSON response content`);
  return ref(response.content['application/json'].schema.$ref, label);
}

function validateOperations(document) {
  exactKeys(document, ['openapi', 'info', 'paths', 'components'], 'OpenAPI');
  if (document.openapi !== '3.0.3' || !isObject(document.info) || document.info.version !== '3.0.0' || !isObject(document.paths) || Object.keys(document.paths).length !== expectedOperations.size) fail('OpenAPI version or path set is unsupported');
  const operations = [];
  for (const [path, expectation] of expectedOperations) {
    const item = document.paths[path];
    if (!isObject(item) || Object.keys(item).length !== 1 || !isObject(item.post)) fail(`${path} must contain only POST`);
    const operation = item.post;
    const protectedOperation = expectation.id !== 'issueJourneySession';
    const allowedKeys = ['operationId', 'summary', 'description', ...(protectedOperation ? ['security'] : []), 'requestBody', 'responses'];
    if (expectation.id === 'searchJourneys' || expectation.id === 'profileJourneys') allowedKeys.push('x-easysubway-time-policy-contract');
    if (expectation.id === 'profileJourneys') allowedKeys.push('x-easysubway-cache-control');
    assertAllowed(operation, allowedKeys, path);
    if (operation.operationId !== expectation.id || !isObject(operation.requestBody) || operation.requestBody.required !== true || responseSchema({ content: operation.requestBody.content }, `${path} request`) !== expectation.request || !isObject(operation.responses) || expectation.responses.some((status) => !(status in operation.responses)) || Object.keys(operation.responses).length !== expectation.responses.length) fail(`${path} operation contract is unsupported`);
    if (protectedOperation && (!Array.isArray(operation.security) || operation.security.length !== 1 || JSON.stringify(operation.security[0]) !== JSON.stringify({ JourneySessionBearer: [] }))) fail(`${expectation.id} must require JourneySessionBearer`);
    if (expectation.id === 'searchJourneys' || expectation.id === 'profileJourneys') {
      exactKeys(operation['x-easysubway-time-policy-contract'], ['TIMETABLE_REQUIRED', 'REALTIME_REQUIRED'], `${expectation.id} time policy`);
      if (operation['x-easysubway-time-policy-contract'].TIMETABLE_REQUIRED !== 'realtime-fields-null' || operation['x-easysubway-time-policy-contract'].REALTIME_REQUIRED !== 'realtime-fields-required-non-null') fail(`${expectation.id} time policy values are unsupported`);
    }
    const responseNames = expectation.responses.map((status) => ({ status, schema: responseSchema(operation.responses[status], `${path} ${status}`) }));
    if (responseNames[0].schema !== expectation.success || responseNames.slice(1).some(({ schema }) => schema !== 'JourneyError')) fail(`${path} responses must use JourneyError`);
    operations.push({ path, id: expectation.id, responses: responseNames });
  }
  exactKeys(document.components, ['securitySchemes', 'schemas'], 'components');
  exactKeys(document.components.securitySchemes, ['JourneySessionBearer'], 'securitySchemes');
  const security = document.components.securitySchemes.JourneySessionBearer;
  exactKeys(security, ['type', 'scheme', 'bearerFormat'], 'JourneySessionBearer');
  if (security.type !== 'http' || security.scheme !== 'bearer' || security.bearerFormat !== 'opaque-route-session') fail('JourneySessionBearer is unsupported');
  return operations;
}

function validateOperationSchemaReferences(operations, schemas) {
  for (const operation of operations) {
    const expectation = expectedOperations.get(operation.path);
    for (const name of [expectation.request, ...operation.responses.map(({ schema }) => schema)]) {
      if (!(name in schemas)) fail(`operation ${operation.id} references missing schema ${name}`);
    }
  }
}

function validateErrors(catalog, disposition) {
  exactKeys(catalog, ['schemaVersion', 'artifactKind', 'applicationErrors', 'ingressErrors'], 'error catalog');
  if (catalog.schemaVersion !== 'JOURNEY_ERROR_CATALOG_V1' || catalog.artifactKind !== 'journey-v3-error-catalog' || !Array.isArray(catalog.applicationErrors) || !Array.isArray(catalog.ingressErrors)) fail('error catalog is unsupported');
  const entries = [...catalog.applicationErrors, ...catalog.ingressErrors];
  if (entries.length !== expectedErrorTuples.length) fail('error catalog has unexpected entry count');
  const tuples = new Set();
  const expectedTuples = new Set(expectedErrorTuples.map((entry) => entry.join('\0')));
  for (const entry of entries) {
    exactKeys(entry, ['operation', 'httpStatus', 'code'], 'error catalog entry');
    const key = `${entry.operation}\0${entry.httpStatus}\0${entry.code}`;
    if (!expectedTuples.has(key) || tuples.has(key)) fail('error catalog has duplicate or unsupported entry');
    tuples.add(key);
  }
  if (tuples.size !== expectedTuples.size) fail('error catalog does not have the exact declared entries');
  exactKeys(disposition, ['schemaVersion', 'artifactKind', 'sourceCatalog', 'entries'], 'error disposition');
  exactKeys(disposition.sourceCatalog, ['path', 'schemaVersion', 'sha256'], 'error disposition sourceCatalog');
  if (disposition.schemaVersion !== 'JOURNEY_ERROR_DISPOSITION_V1' || disposition.artifactKind !== 'journey-v3-error-disposition' || disposition.sourceCatalog.path !== 'journey-v3-error-catalog.json' || disposition.sourceCatalog.schemaVersion !== 'JOURNEY_ERROR_CATALOG_V1' || !Array.isArray(disposition.entries) || disposition.entries.length !== expectedErrorTuples.length) fail('error disposition is unsupported');
  const seen = new Set();
  const bindings = [];
  for (const entry of disposition.entries) {
    const keys = ['operation', 'httpStatus', 'machineCode', 'semanticCategory', 'exposure', 'userVisible', 'publicMessageKey', 'canonicalKoreanCopy', 'mobileResourceKey', 'mobilePresentation', 'retryDisposition', 'primaryActionKey', 'secondaryActionKey', 'safeDiagnosticKey', 'sensitiveDetailPolicy'];
    exactKeys(entry, keys, 'error disposition entry');
    const key = `${entry.operation}\0${entry.httpStatus}\0${entry.machineCode}`;
    if (!tuples.has(key) || seen.has(key) || entry.exposure !== 'MOBILE_USER_VISIBLE' || entry.userVisible !== true || entry.mobilePresentation !== 'FAILURE_SCREEN' || entry.retryDisposition !== 'FORBIDDEN' || entry.secondaryActionKey !== null || entry.sensitiveDetailPolicy !== 'NEVER_PUBLIC' || typeof entry.semanticCategory !== 'string' || typeof entry.publicMessageKey !== 'string' || typeof entry.canonicalKoreanCopy !== 'string' || typeof entry.mobileResourceKey !== 'string' || typeof entry.safeDiagnosticKey !== 'string' || !(entry.primaryActionKey === null || typeof entry.primaryActionKey === 'string')) fail('error disposition does not have the fixed mobile policy');
    seen.add(key);
    bindings.push(Object.freeze({ ...entry, code: entry.machineCode }));
  }
  if (seen.size !== tuples.size) fail('error catalog and disposition are not one-to-one');
  return Object.freeze(bindings);
}

export function validateContractInput({ contractRoot, lockPath, trackedLock, enforceTrackedLock, enforceSchemasProjection, snapshot, pendingAdditions = pendingContractAdditions }) {
  if (enforceTrackedLock && resolve(lockPath) !== trackedLock) fail('lock must be the tracked journey-v3-client lock');
  const lockBytes = snapshot?.lockBytes ?? regular(lockPath, 'lock');
  const lock = duplicateFreeJson(lockBytes.toString('utf8'), 'lock');
  validateLock(lock);
  validateStage(lock, lockBytes, contractRoot, snapshot);
  const catalogBytes = snapshot?.resourceBytes[resourcePaths[0]] ?? regular(join(contractRoot, resourcePaths[0]), 'error catalog');
  const dispositionBytes = snapshot?.resourceBytes[resourcePaths[1]] ?? regular(join(contractRoot, resourcePaths[1]), 'error disposition');
  const sessionIntegrityBytes = snapshot?.resourceBytes[resourcePaths[2]] ?? regular(join(contractRoot, resourcePaths[2]), 'session integrity');
  const yaml = (snapshot?.resourceBytes[resourcePaths[3]] ?? regular(join(contractRoot, resourcePaths[3]), 'OpenAPI')).toString('utf8');
  const catalog = duplicateFreeJson(catalogBytes.toString('utf8'), 'error catalog');
  const disposition = duplicateFreeJson(dispositionBytes.toString('utf8'), 'error disposition');
  const sessionIntegrity = validateSessionIntegrity(sessionIntegrityBytes);
  if (disposition.sourceCatalog?.sha256 !== sha256(catalogBytes)) fail('error disposition source catalog SHA-256 does not match');
  const document = parseYaml(yaml);
  const operations = validateOperations(document);
  const schemas = validateSchemas(applyPendingContractAdditions(validateSchemas(document.components.schemas, enforceSchemasProjection), pendingAdditions), false);
  validateOperationSchemaReferences(operations, schemas);
  const requestNot = schemas.JourneySearchRequest?.not;
  exactKeys(requestNot, ['required', 'properties'], 'JourneySearchRequest.not');
  exactKeys(requestNot.properties, ['mobilityProfile', 'constraintMode'], 'JourneySearchRequest.not.properties');
  if (JSON.stringify(requestNot.required) !== JSON.stringify(['mobilityProfile', 'constraintMode']) || JSON.stringify(requestNot.properties.mobilityProfile?.enum) !== JSON.stringify(['NO_STAIRS']) || JSON.stringify(requestNot.properties.constraintMode?.enum) !== JSON.stringify(['NONE'])) fail('JourneySearchRequest must prohibit NO_STAIRS plus NONE');
  const errors = validateErrors(catalog, disposition);
  const errorCodes = schemas.JourneyErrorCode?.enum;
  const catalogCodes = new Set(errors.map((entry) => entry.code));
  if (!Array.isArray(errorCodes) || errorCodes.length !== catalogCodes.size || new Set(errorCodes).size !== errorCodes.length || errorCodes.some((code) => !catalogCodes.has(code))) fail('JourneyErrorCode must exactly bind the declared catalog');
  return Object.freeze({ operations: Object.freeze(operations), schemas: Object.freeze(schemas), pendingAdditions, errorCatalog: Object.freeze(errors), errorDispositions: errors, sessionIntegrity });
}
