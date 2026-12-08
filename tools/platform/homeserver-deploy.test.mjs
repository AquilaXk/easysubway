import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../..", import.meta.url);
const read = (relativePath) => readFileSync(new URL(relativePath, root), "utf8");

test("infra/homeserver/journey-profile-resource-policy.json matches the canonical RAPTOR resource policy SHA-256", () => {
  const policyRaw = read("infra/homeserver/journey-profile-resource-policy.json");
  const composeRaw = read("infra/homeserver/docker-compose.homeserver.yml");
  const digest = createHash("sha256").update(policyRaw, "utf8").digest("hex");

  assert.equal(digest, "6fdecdfb0f7f00ff1987969b63045186e08bf43917757643ceda670394e6a4a2");
  const matches = composeRaw.match(/EASYSUBWAY_JOURNEY_PROFILE_RESOURCE_POLICY_SHA256:\s*([a-f0-9]{64})/g) ?? [];
  assert.equal(matches.length, 2, "backend and backend-standby must pin the exact policy SHA-256");
  for (const entry of matches) {
    assert.ok(entry.endsWith(digest));
  }
});

test("infra/homeserver/docker-compose.homeserver.yml pins OCI digests and enforces loopback-only port bindings", () => {
  const composeRaw = read("infra/homeserver/docker-compose.homeserver.yml");
  const imageLines = [...composeRaw.matchAll(/^\s+image:\s*(\S+)\s*$/gm)].map((match) => match[1]);
  assert.equal(imageLines.length, 2, "caddy and cloudflared images must be declared");
  for (const image of imageLines) {
    assert.match(image, /@sha256:[a-f0-9]{64}$/, `image must be digest pinned: ${image}`);
  }
  assert.match(composeRaw, /"127\.0\.0\.1:\$\{EASYSUBWAY_CADDY_HTTP_PORT:-80\}:80"/);
  assert.doesNotMatch(composeRaw, /0\.0\.0\.0/);
});

test("infra/homeserver/caddy/Caddyfile blocks /actuator/* and /internal/* except approved health and active readiness routes", () => {
  const caddyfile = read("infra/homeserver/caddy/Caddyfile");
  assert.match(caddyfile, /auto_https off/);
  assert.match(caddyfile, /@publicHealth path \/actuator\/health\/readiness \/actuator\/health\/liveness/);
  assert.match(caddyfile, /@denyActuator path \/actuator \/actuator\/\*/);
  assert.match(caddyfile, /@denyInternal path \/internal \/internal\/\*/);
  assert.match(caddyfile, /request_header -X-Forwarded-For/);
  assert.match(caddyfile, /X-Content-Type-Options "nosniff"/);
});

test(".github/workflows/homeserver-deploy.yml enforces Tailscale OAuth, strict known_hosts, and immutable digest deploys", () => {
  const workflow = read(".github/workflows/homeserver-deploy.yml");
  assert.match(workflow, /uses: tailscale\/github-action@[a-f0-9]{40}/);
  assert.match(workflow, /oauth-client-id: \$\{\{ secrets\.TS_OAUTH_CLIENT_ID \}\}/);
  assert.match(workflow, /oauth-secret: \$\{\{ secrets\.TS_OAUTH_SECRET \}\}/);
  assert.match(workflow, /StrictHostKeyChecking=yes/);
  assert.doesNotMatch(workflow, /ssh-keyscan/);
  assert.match(workflow, /\\\.ts\\\.net\$/);
  assert.match(workflow, /\^ghcr\\\.io\/aquilaxk\/easysubway-backend@sha256:\[a-f0-9\]\{64\}\$/);
  assert.match(workflow, /bash "\$\{HOME_APP_DIR\}\/repo\/tools\/deploy\/homeserver-deploy\.sh"/);
});
