// 오프라인 계약·인자 파서 테스트용 아웃바운드 네트워크 차단 프리로드(--import).
// globalThis.fetch만 막으면 node:http/https(native-http-fetch 포함)·node:net·node:tls·node:dns 경로가
// 우회해 외부 원천에 실제 요청을 보낼 수 있다. Node 내장 네트워크 진입점을 모두 비일시 오류
// (ERR_NETWORK_BLOCKED)로 fail-closed 차단하고 syncBuiltinESMExports()로 ESM named import까지 동기화한다.
import dgram from "node:dgram";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";

export const NETWORK_BLOCKED_CODE = "ERR_NETWORK_BLOCKED";

function createNetworkBlockedError(channel) {
  return Object.assign(
    new Error(`NETWORK_BLOCKED: outbound ${channel} is blocked in offline test`),
    { code: NETWORK_BLOCKED_CODE },
  );
}

const blockSync = (channel) => function blockedNetworkCall() {
  throw createNetworkBlockedError(channel);
};

const blockAsync = (channel) => async function blockedAsyncNetworkCall() {
  throw createNetworkBlockedError(channel);
};

globalThis.fetch = blockAsync("fetch");

http.request = blockSync("http.request");
http.get = blockSync("http.get");
https.request = blockSync("https.request");
https.get = blockSync("https.get");

net.connect = blockSync("net.connect");
net.createConnection = blockSync("net.createConnection");
net.Socket.prototype.connect = blockSync("net.Socket.connect");
tls.connect = blockSync("tls.connect");
dgram.createSocket = blockSync("dgram.createSocket");

const DNS_METHODS = [
  "lookup",
  "lookupService",
  "resolve",
  "resolve4",
  "resolve6",
  "resolveAny",
  "resolveCname",
  "resolveMx",
  "resolveNaptr",
  "resolveNs",
  "resolvePtr",
  "resolveSoa",
  "resolveSrv",
  "resolveTxt",
];

for (const method of DNS_METHODS) {
  if (typeof dns[method] === "function") {
    dns[method] = blockSync(`dns.${method}`);
  }
  if (typeof dns.promises?.[method] === "function") {
    dns.promises[method] = blockAsync(`dns.promises.${method}`);
  }
  if (typeof dnsPromises[method] === "function") {
    dnsPromises[method] = blockAsync(`dns/promises.${method}`);
  }
}

syncBuiltinESMExports();
