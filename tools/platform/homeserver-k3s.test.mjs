import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const helperPath = fileURLToPath(new URL("tools/deploy/homeserver-journey-helper.py", root));
const K8S = "infra/homeserver/k3s";
const MANIFESTS = [
  "00-namespace-rbac.yaml",
  "01-storage-class-retain.yaml",
  "10-data.yaml",
  "20-backend.yaml",
  "30-caddy.yaml",
  "40-cloudflared.yaml",
  "50-network-policy.yaml",
  "60-backup-cronjobs.yaml",
  "70-observability.yaml",
];

test("k3s 매니페스트의 외부 이미지는 모두 sha256 다이제스트로 고정한다(백엔드는 배포 시 치환)", () => {
  for (const name of MANIFESTS) {
    for (const line of read(`${K8S}/${name}`).split("\n").filter((l) => /^\s+image:/.test(l))) {
      const value = line.replace(/^\s+image:\s*/, "").trim();
      if (value === "__BACKEND_IMAGE__") continue;
      assert.match(value, /@sha256:[a-f0-9]{64}$/, `${name}: ${value}`);
    }
  }
  assert.match(read(`${K8S}/20-backend.yaml`), /image: __BACKEND_IMAGE__/);
});

test("k3s 매니페스트와 설정에는 시크릿 값이 없고 호스트 포트·hostNetwork를 쓰지 않는다", () => {
  for (const name of [...MANIFESTS, "config.yaml", "Caddyfile"]) {
    const text = read(`${K8S}/${name}`);
    assert.doesNotMatch(text, /hostPort|hostNetwork:\s*true|privileged:\s*true/u, name);
    assert.doesNotMatch(text, /(password|secret|token)\s*[:=]\s*["']?[A-Za-z0-9+/=_-]{16,}/iu, name);
  }
  assert.doesNotMatch(read(`${K8S}/config.yaml`), /^bind-address:/m);
  assert.match(read(`${K8S}/config.yaml`), /- traefik/);
  assert.match(read(`${K8S}/config.yaml`), /- servicelb/);
});

test("k3s Caddyfile은 파드 CIDR(10.42.0.0/16)의 cloudflared만 CF-Connecting-IP를 신뢰하고 타임아웃·JSON 로그·내부 404·단일 헬스 Cache-Control을 적용한다", () => {
  const caddy = read(`${K8S}/Caddyfile`);
  assert.match(caddy, /^:8080 \{/m);
  assert.match(caddy, /10\.42\.0\.0\/16/);
  assert.match(caddy, /\/actuator\/\*/);
  assert.match(caddy, /\/internal\/\*/);
  assert.match(caddy, /read_header 5s/);
  assert.match(caddy, /read_body 10s/);
  assert.match(caddy, /write 5m/);
  assert.match(caddy, /idle 60s/);
  assert.match(caddy, /max_header_size 16KB/);
  assert.match(caddy, /format json/);
  assert.match(caddy, /@datapackHost host datapack\.aquilaxk\.site/);
  const datapackBlock = caddy.match(/handle @datapackHost \{[\s\S]*?\n\t\}/);
  assert.ok(datapackBlock, "handle @datapackHost block missing");
  assert.match(datapackBlock[0], /method GET HEAD/);
  assert.match(datapackBlock[0], /query ""/);
  assert.match(datapackBlock[0], /reverse_proxy http:\/\/object-storage:9000/);
  assert.match(datapackBlock[0], /rewrite \/easysubway-datapacks\{uri\}/);
  assert.match(datapackBlock[0], /respond 404/);
  assert.match(datapackBlock[0], /respond 502/);
  // 416(Range Not Satisfiable)은 MinIO XML 본문 없이 416을 보존해 모바일 OTA 부분 다운로드 재설정을 허용하고,
  // 나머지 4xx는 MinIO 원문 XML 본문 없이 403으로 치환한다.
  const minioNotFoundIndex = datapackBlock[0].indexOf("@minioNotFound status 404");
  const minioRangeNotSatisfiableIndex = datapackBlock[0].indexOf("@minioRangeNotSatisfiable status 416");
  const minioClientErrorIndex = datapackBlock[0].indexOf("@minioClientError status 4xx");
  assert.ok(minioNotFoundIndex >= 0, "@minioNotFound status 404 matcher missing");
  assert.ok(minioRangeNotSatisfiableIndex > minioNotFoundIndex, "@minioRangeNotSatisfiable status 416 must follow @minioNotFound");
  assert.ok(minioClientErrorIndex > minioRangeNotSatisfiableIndex, "@minioClientError status 4xx catch-all must follow @minioRangeNotSatisfiable");
  assert.match(
    datapackBlock[0],
    /@minioRangeNotSatisfiable status 416\n\s*handle_response @minioRangeNotSatisfiable \{\n\s*respond 416\n\s*\}/,
  );
  assert.match(
    datapackBlock[0],
    /@minioClientError status 4xx\n\s*handle_response @minioClientError \{\n\s*respond 403\n\s*\}/,
  );
  assert.doesNotMatch(datapackBlock[0], /request_body\s*\{/);
  const datapackDirectives = datapackBlock[0].split("\n").filter((line) => !line.trim().startsWith("#")).join("\n");
  assert.doesNotMatch(datapackDirectives, /Cache-Control|Content-Type/);
  // Max 1MB request body 제한은 백엔드 fallback에만 있고 데이터팩 blocker에 없다.
  const fallbackBlock = caddy.slice(caddy.lastIndexOf("\n\thandle {"));
  assert.match(fallbackBlock, /request_body \{\s*max_size 1MB\s*\}/);
  const healthBlock = caddy.match(/handle @publicHealth \{[\s\S]*?\n\t\}/);
  assert.ok(healthBlock, "handle @publicHealth block missing");
  assert.match(healthBlock[0], /@healthOk status 200/);
  assert.match(healthBlock[0], /handle_response @healthOk \{[\s\S]*?\bdefer\b[\s\S]*?Cache-Control "public, max-age=1"[\s\S]*?-Pragma[\s\S]*?-Expires[\s\S]*?copy_response/);
  assert.match(healthBlock[0], /handle_response \{[\s\S]*?\bdefer\b[\s\S]*?Cache-Control "no-store"[\s\S]*?-Pragma[\s\S]*?-Expires[\s\S]*?copy_response/);
});

test("k3s 모든 컨테이너는 ephemeral-storage·non-root·drop ALL·프로브를 선언한다", () => {
  for (const name of ["10-data.yaml", "20-backend.yaml", "30-caddy.yaml", "40-cloudflared.yaml", "70-observability.yaml"]) {
    const manifest = read(`${K8S}/${name}`);
    const limitBlocks = [...manifest.matchAll(/limits:\s*\{[^}]+\}/g)];
    assert.ok(limitBlocks.length >= 1, `${name}: resource limits block missing`);
    for (const [block] of limitBlocks) {
      assert.match(block, /ephemeral-storage:/, `${name}: missing ephemeral-storage limit in ${block}`);
    }
    assert.match(manifest, /runAsNonRoot: true/, `${name}: runAsNonRoot missing`);
    assert.match(manifest, /allowPrivilegeEscalation: false/, `${name}: allowPrivilegeEscalation missing`);
    assert.match(manifest, /capabilities: \{drop: \["ALL"\]\}/, `${name}: drop ALL missing`);
    assert.match(manifest, /livenessProbe:/, `${name}: livenessProbe missing`);
    assert.match(manifest, /readinessProbe:/, `${name}: readinessProbe missing`);
  }

  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  assert.match(backupManifest, /name: postgres-backup/);
  assert.match(backupManifest, /name: postgres-restore-rehearsal/);
  assert.match(backupManifest, /name: object-storage-backup/);
  assert.match(backupManifest, /name: object-storage-restore-rehearsal/);
  assert.match(backupManifest, /storageClassName: easysubway-local-retain/);
  assert.match(backupManifest, /runAsNonRoot: true/);
  assert.match(backupManifest, /capabilities: \{drop: \["ALL"\]\}/);
  assert.match(backupManifest, /ephemeral-storage:/);
  assert.equal((backupManifest.match(/suspend: __MINIO_BACKUP_SUSPEND__/g) ?? []).length, 2);
  assert.equal((backupManifest.match(/MINIO_BACKUP_TARGET, value: "__MINIO_BACKUP_TARGET__"/g) ?? []).length, 2);
  assert.equal((backupManifest.match(/__MINIO_BACKUP_VOLUME_SPEC__/g) ?? []).length, 2);
  assert.doesNotMatch(backupManifest, /claimName: object-storage-backups/);
  assert.doesNotMatch(backupManifest, /hostPath:/);
  assert.equal((backupManifest.match(/mountPath: \/backups/g) ?? []).length, 4);
  assert.match(backupManifest, /name: backups, mountPath: \/backups, readOnly: true/);
  assert.match(backupManifest, /fsGroup: 1000/);
  assert.doesNotMatch(backupManifest, /object-storage-backup-credentials/);
  assert.match(backupManifest, /mc mirror --preserve --remove source\/easysubway-datapacks "\$\{backup_dir\}"/);
  assert.match(backupManifest, /verify_mc_diff source\/easysubway-datapacks "\$\{backup_dir\}" "object storage backup"/);
  assert.match(backupManifest, /backup_dir="\/backups\/\$\{MINIO_BACKUP_TARGET\}\/easysubway-datapacks"/);
  assert.match(backupManifest, /name: backup-metrics/);
  assert.match(backupManifest, /mountPath: \/backup-metrics/);
  assert.match(backupManifest, /retention_days=30 rpo_hours=24/);
  assert.match(backupManifest, /object-storage-restore-rehearsal/);
  assert.match(backupManifest, /schedule: "30 19 \* \* 0"/);
  assert.match(backupManifest, /mc mirror --preserve "\$\{backup_dir\}\/catalog" "source\/\$\{rehearsal\}\/catalog"/);

  const promConfig = read(`${K8S}/prometheus.yml`);
  assert.match(promConfig, /backend:8080/);
  assert.match(promConfig, /\/actuator\/prometheus/);
  assert.match(promConfig, /public-edge-probe:9115/);
  assert.match(promConfig, /alertmanager:9093/);
  assert.match(promConfig, /job_name: "cloudflared_metrics"/);
  assert.match(promConfig, /job_name: "minio_cluster_metrics"/);
  assert.match(promConfig, /job_name: "minio_bucket_metrics"/);
  assert.match(promConfig, /\/minio\/v2\/metrics\/cluster/);
  assert.match(promConfig, /\/minio\/v2\/metrics\/bucket/);
  assert.match(promConfig, /job_name: "loki_metrics"/);
  assert.match(promConfig, /job_name: "alertmanager_metrics"/);
  assert.match(promConfig, /job_name: "alloy_metrics"/);
  assert.match(promConfig, /job_name: "homeserver_backup_metrics"/);
  assert.match(promConfig, /\/api\/v0\/component\/prometheus\.exporter\.unix\.homeserver_backup\/metrics/);
  assert.match(promConfig, /job_name: "source_freshness_metrics"/);
  assert.match(promConfig, /\/api\/v0\/component\/prometheus\.exporter\.unix\.source_freshness\/metrics/);

  const alloyRiver = read(`${K8S}/alloy.river`);
  assert.match(alloyRiver, /discovery\.kubernetes "easysubway_pods"/);
  assert.match(alloyRiver, /loki\.source\.kubernetes "easysubway_pods"/);
  assert.match(alloyRiver, /http:\/\/loki:3100\/loki\/api\/v1\/push/);
  assert.match(alloyRiver, /remote_addr/);
  assert.match(alloyRiver, /regex\s*=\s*"alloy"[\s\S]*action\s*=\s*"drop"/);
  assert.doesNotMatch(alloyRiver, /\/var\/log\/pods/);
  assert.match(alloyRiver, /prometheus\.exporter\.unix "homeserver_backup"/);
  assert.match(alloyRiver, /prometheus\.exporter\.unix "source_freshness"/);
  assert.match(alloyRiver, /set_collectors = \["textfile"\]/);
  assert.match(alloyRiver, /directory = "\/backup-metrics"/);
  assert.match(alloyRiver, /directory = "\/source-freshness-metrics"/);

  const k3sAlerts = read(`${K8S}/alerts.yml`);
  assert.match(k3sAlerts, /AquilaBackendReadinessProbeFailed/);
  assert.match(k3sAlerts, /TimetableSnapshotFreshnessExpiringT6h/);
  assert.match(k3sAlerts, /TimetableSnapshotNotFresh/);
  assert.match(k3sAlerts, /easysubway_timetable_snapshot_fresh/);
  assert.match(k3sAlerts, /AlertmanagerFailedReload/);
  assert.match(k3sAlerts, /AlertmanagerFailedToSendAlerts/);
  assert.equal(existsSync(fileURLToPath(new URL(`${K8S}/alerts.test.yml`, root))), true);
  assert.match(read(".github/workflows/platform-ci.yml"), /test rules infra\/homeserver\/k3s\/\*\.test\.yml/);
  assert.match(k3sAlerts, /MinioDriveUsageWarning/);
  assert.match(k3sAlerts, /MinioDriveUsageCritical/);
  assert.match(k3sAlerts, /MinioDatapackBucketUsageWarning/);
  assert.doesNotMatch(k3sAlerts, /MinioBackupPvcUsageWarning|MinioBackupPvcUsageCritical|kubelet_volume_stats_used_bytes/);
  assert.match(k3sAlerts, /ElevatorFeedStale/);
  assert.match(k3sAlerts, /easysubway_facility_status_feed_seconds_since_last_success/);
  assert.match(k3sAlerts, /HikariPoolPending/);
  assert.match(k3sAlerts, /HikariPoolExhaustion/);
  assert.match(k3sAlerts, /BackendJvmHeapHigh/);
  assert.match(k3sAlerts, /RealtimeProviderCircuitOpen/);
  assert.match(k3sAlerts, /easysubway_realtime_provider_circuit_open/);
  assert.match(k3sAlerts, /MinioS3FiveXxErrors/);
  assert.match(k3sAlerts, /CloudflaredTunnelNoHealthyConnections/);
  assert.match(k3sAlerts, /CloudflaredTunnelRequestErrors/);
  assert.match(k3sAlerts, /CloudflaredTunnelFiveXxResponses/);
  assert.match(k3sAlerts, /HomeserverBackupMetricsScrapeDown/);
  assert.match(k3sAlerts, /HomeserverPostgresBackupStale/);
  assert.match(k3sAlerts, /HomeserverObjectStorageBackupStale/);
  assert.match(k3sAlerts, /HomeserverReportPhotoBackupStale/);
  assert.match(k3sAlerts, /SourceFreshnessMetricsScrapeDown/);
  assert.match(k3sAlerts, /SourceFreshnessMetricsStale/);
  assert.match(k3sAlerts, /SourceLayerFreshnessWarning/);
  assert.match(k3sAlerts, /SourceLayerFreshnessCritical/);
  assert.match(k3sAlerts, /SourceSoftTtlHardExpired/);
  assert.match(k3sAlerts, /RouteBundleCatalogSequenceDriftWarning/);
  assert.match(k3sAlerts, /RouteBundleCatalogSequenceDriftCritical/);
  assert.match(k3sAlerts, /DatapackCatalogPollStale/);
  assert.match(k3sAlerts, /easysubway_backup_last_success_timestamp_seconds/);
  assert.match(k3sAlerts, /easysubway_source_freshness_last_evaluated_timestamp_seconds/);
  assert.match(k3sAlerts, /easysubway_source_layer_min_remaining_seconds/);
  assert.match(k3sAlerts, /easysubway_source_soft_ttl_count/);
  assert.match(k3sAlerts, /easysubway_route_bundle_catalog_sequence_drift/);
  assert.match(k3sAlerts, /easysubway_datapack_catalog_poll_seconds_since_last_success/);
  assert.match(k3sAlerts, /absent\(easysubway_backup_last_success_timestamp_seconds\{job="homeserver_backup_metrics",target="postgres"\}\)/);
  assert.match(k3sAlerts, /absent\(easysubway_backup_last_success_timestamp_seconds\{job="homeserver_backup_metrics",target="object-storage"\}\)/);
  assert.match(k3sAlerts, /absent\(easysubway_source_freshness_last_evaluated_timestamp_seconds\{job="source_freshness_metrics"\}\)/);
  assert.match(k3sAlerts, /minio_node_drive_used_bytes/);
  assert.match(k3sAlerts, /minio_bucket_usage_total_bytes/);
  assert.match(k3sAlerts, /minio_s3_requests_5xx_errors_total/);
  assert.match(k3sAlerts, /cloudflared_tunnel_ha_connections/);
  assert.doesNotMatch(k3sAlerts, /origin_certificate_probe/);

  // 42개 모든 k3s 알람은 alert-runbooks.json 항목과 1:1 매칭되는 runbook_url 주석을 가져야 한다.
  const runbooks = JSON.parse(read(`${K8S}/alert-runbooks.json`));
  assert.equal(runbooks.schemaVersion, "HOMESERVER_K3S_ALERT_RUNBOOKS_V1");
  assert.ok(runbooks.alertmanagerReceiverSetup?.options?.some((opt) => opt.secretName === "alertmanager-receiver-config"));
  const alertBlocks = k3sAlerts.split(/\n(?= {6}- alert:\s*)/u).slice(1);
  assert.equal(alertBlocks.length, 42);
  const seenAlerts = [];
  for (const block of alertBlocks) {
    const alertName = block.match(/^ {6}- alert:\s*([A-Za-z0-9_]+)/u)?.[1];
    assert.ok(alertName, `alert name missing in block: ${block.slice(0, 60)}`);
    seenAlerts.push(alertName);
    const expectedUrl = `${runbooks.runbookBaseUrl}#${alertName}`;
    assert.ok(
      block.includes(`runbook_url: "${expectedUrl}"`),
      `${alertName} must declare runbook_url pointing to ${expectedUrl}`,
    );
    const entry = runbooks.alerts[alertName];
    assert.ok(entry && Array.isArray(entry.triage) && entry.triage.length > 0 && typeof entry.remediation === "string", `missing runbook entry for ${alertName}`);
  }
  assert.deepEqual(Object.keys(runbooks.alerts).sort(), [...seenAlerts].sort());

  const obsManifest = read(`${K8S}/70-observability.yaml`);
  assert.match(obsManifest, /--config\.file=\/etc\/alertmanager\/config\/alertmanager\.yml/);
  assert.match(obsManifest, /name: config, mountPath: \/etc\/alertmanager\/config, readOnly: true/);
  assert.match(obsManifest, /name: templates, mountPath: \/etc\/alertmanager\/templates, readOnly: true/);
  assert.match(obsManifest, /alertmanager-templates/);
  assert.match(obsManifest, /grafana-datasources/);
  assert.match(obsManifest, /grafana-dashboards-provider/);
  assert.match(obsManifest, /grafana-dashboards-json/);
  assert.match(obsManifest, /mountPath: \/etc\/grafana\/provisioning\/dashboards, readOnly: true/);
  assert.match(obsManifest, /mountPath: \/etc\/grafana\/dashboards-json, readOnly: true/);
  assert.match(obsManifest, /name: GF_LOG_MODE, value: "console"/);
  assert.match(obsManifest, /name: GF_PATHS_LOGS, value: "\/tmp\/grafana-logs"/);
  assert.match(obsManifest, /httpGet: \{path: \/api\/health, port: http\}\n\s+initialDelaySeconds: 30\n\s+periodSeconds: 20/);
  for (const annotation of [
    'easysubway.io/alertmanager-config-sha256: "__ALERTMANAGER_CONFIG_SHA256__"',
    'easysubway.io/prometheus-config-sha256: "__PROMETHEUS_CONFIG_SHA256__"',
    'easysubway.io/loki-config-sha256: "__LOKI_CONFIG_SHA256__"',
    'easysubway.io/grafana-datasources-sha256: "__GRAFANA_DATASOURCES_SHA256__"',
    'easysubway.io/grafana-dashboards-sha256: "__GRAFANA_DASHBOARDS_SHA256__"',
    'easysubway.io/alloy-config-sha256: "__ALLOY_CONFIG_SHA256__"',
  ]) {
    assert.ok(obsManifest.includes(annotation), `missing observability config hash annotation: ${annotation}`);
  }
  // Grafana Dashboards-as-Code: k3s provider와 3종 JSON 대시보드가 유효하고 중복 UID가 없어야 한다.
  const k3sDashProvider = read("infra/grafana/provisioning/dashboards/dashboards-k3s.yml");
  assert.match(k3sDashProvider, /path:\s*\/etc\/grafana\/dashboards-json/u);
  const validDatasourceUids = new Set(["easysubway-prometheus", "easysubway-loki"]);
  const dashboardUids = new Set();
  for (const dashPath of [
    "infra/grafana/provisioning/dashboards/json/error-ops.json",
    "infra/grafana/provisioning/dashboards/json/homeserver-ops.json",
    "infra/grafana/provisioning/dashboards/json/journey-latency-slo.json",
  ]) {
    const dash = JSON.parse(read(dashPath));
    assert.equal(typeof dash.uid, "string");
    assert.equal(dashboardUids.has(dash.uid), false, `duplicate Grafana dashboard uid: ${dash.uid}`);
    dashboardUids.add(dash.uid);
    assert.ok(Array.isArray(dash.panels) && dash.panels.length >= 3, `${dashPath} must have panels`);
    for (const panel of dash.panels) {
      if (panel.datasource?.uid) {
        assert.equal(validDatasourceUids.has(panel.datasource.uid), true, `${dashPath} unexpected datasource uid ${panel.datasource.uid}`);
      }
    }
  }
  const homeOpsDash = read("infra/grafana/provisioning/dashboards/json/homeserver-ops.json");
  for (const metric of [
    "easysubway_backup_last_success_timestamp_seconds",
    "easysubway_source_layer_min_remaining_seconds",
    "easysubway_route_bundle_catalog_sequence_drift",
    "minio_node_drive_used_bytes",
    "minio_bucket_usage_total_bytes",
    "cloudflared_tunnel_ha_connections",
    "jvm_memory_used_bytes",
    "hikaricp_connections_active",
  ]) {
    assert.ok(homeOpsDash.includes(metric), `homeserver-ops.json missing ${metric}`);
  }
  assert.match(obsManifest, /name: alloy\b/);
  assert.match(obsManifest, /serviceAccountName: alloy-log-collector/);
  assert.match(obsManifest, /"--disable-reporting"/);
  assert.match(obsManifest, /mountPath: \/backup-metrics, readOnly: true/);
  assert.match(obsManifest, /claimName: backup-metrics/);
  assert.match(obsManifest, /mountPath: \/source-freshness-metrics, readOnly: true/);
  assert.match(obsManifest, /configMap: \{name: source-freshness-metrics, optional: true\}/);
  assert.match(obsManifest, /mountPath: \/tmp/);
  assert.match(obsManifest, /expirationSeconds: 3600/);
  assert.doesNotMatch(obsManifest, /hostPath:/);

  // 어떤 k3s 컨테이너도 readOnly volumeMount 하위에 다른 volumeMount를 중첩하면 runc가 EROFS로 CreateContainerError를 낸다.
  for (const name of MANIFESTS) {
    const manifest = read(`${K8S}/${name}`);
    const sections = manifest.split(/^\s*volumeMounts:\s*$/m).slice(1);
    for (const section of sections) {
      const lines = [];
      for (const line of section.split("\n")) {
        if (/^\s*-\s*\{[^}]*mountPath:/.test(line)) {
          lines.push(line);
        } else if (/^\s*#/.test(line) || line.trim() === "") {
          continue;
        } else {
          break;
        }
      }
      const mounts = lines.map((line) => ({
        path: line.match(/mountPath:\s*([^,}\s]+)/)?.[1]?.replace(/\/+$/, "") ?? "",
        readOnly: /readOnly:\s*true/.test(line),
      }));
      for (const parent of mounts.filter((m) => m.readOnly && m.path)) {
        for (const child of mounts) {
          assert.equal(
            child.path.startsWith(`${parent.path}/`),
            false,
            `${name}: nested volumeMount ${child.path} under readOnly ${parent.path} fails with EROFS`,
          );
        }
      }
    }
  }

  const pathGuard = read("tools/ops/backup-path-guard.sh");
  assert.match(pathGuard, /easysubway_init_k3s_exec_runtime/);
  assert.match(pathGuard, /auth can-i create pods\/exec/);
  for (const opsScript of [
    "tools/ops/postgres-backup.sh",
    "tools/ops/postgres-restore-rehearsal.sh",
    "tools/ops/facility-report-photo-backup.sh",
    "tools/ops/data-source-raw-archive.sh",
    "tools/ops/verify-production-timetable-snapshot.sh",
  ]) {
    const content = read(opsScript);
    assert.match(content, /EASYSUBWAY_RUNTIME/, opsScript);
    assert.match(content, /statefulset\/postgres/, opsScript);
    assert.match(content, /easysubway_init_k3s_exec_runtime/, opsScript);
    assert.equal(spawnSync("bash", ["-n", fileURLToPath(new URL(opsScript, root))]).status, 0, opsScript);
  }

  const dataManifest = read(`${K8S}/10-data.yaml`);
  assert.match(dataManifest, /name: postgres-headless/);
  assert.match(dataManifest, /clusterIP: None/);
  assert.match(dataManifest, /serviceName: postgres-headless/);
  assert.match(dataManifest, /mountPath: \/dev\/shm/);
  assert.match(dataManifest, /medium: Memory, sizeLimit: 256Mi/);
  assert.match(dataManifest, /runAsUser: 999/);
  assert.match(dataManifest, /runAsUser: 1000/);
  assert.match(dataManifest, /name: HOME, value: \/tmp/);
  assert.match(dataManifest, /name: MINIO_PROMETHEUS_AUTH_TYPE, value: public/);
  assert.equal(
    (dataManifest.match(/storageClassName: easysubway-local-retain/g) ?? []).length,
    3,
    "postgres-data·object-storage-data·object-storage-backups 모두 easysubway-local-retain StorageClass를 선언해야 한다",
  );
  const minioPvc = dataManifest.match(/name: object-storage-data\n  namespace: easysubway\nspec:[\s\S]*?requests: \{storage: ([^}]+)\}/);
  assert.ok(minioPvc, "object-storage-data PVC block missing");
  assert.equal(minioPvc[1], "40Gi");
  const minioBackupPvc = dataManifest.match(
    /name: object-storage-backups\n  namespace: easysubway\n  labels: [^\n]+\nspec:\n[\s\S]*?(?=\n---)/,
  );
  assert.ok(minioBackupPvc, "object-storage-backups PVC block missing");
  assert.match(minioBackupPvc[0], /storageClassName: easysubway-local-retain/);
  assert.doesNotMatch(minioBackupPvc[0], /storageClassName: local-path/);
  assert.match(minioBackupPvc[0], /accessModes: \["ReadWriteOnce"\]/);
  assert.match(minioBackupPvc[0], /requests: \{storage: 40Gi\}/);

  const caddyManifest = read(`${K8S}/30-caddy.yaml`);
  assert.match(caddyManifest, /containerPort: 8080/);
  assert.match(caddyManifest, /runAsNonRoot: true/);
  assert.match(caddyManifest, /capabilities: \{drop: \["ALL"\]\}/);
  assert.match(caddyManifest, /name: strip-caddy-filecap/);
  assert.match(caddyManifest, /rm -f \/caddy-bin\/caddy \/caddy-bin\/caddy\.tmp && cp \/usr\/bin\/caddy \/caddy-bin\/caddy\.tmp && chmod 0555 \/caddy-bin\/caddy\.tmp && mv -f \/caddy-bin\/caddy\.tmp \/caddy-bin\/caddy/);
  assert.match(caddyManifest, /command: \["\/caddy-bin\/caddy"\]/);
  assert.match(caddyManifest, /mountPath: \/caddy-bin, readOnly: true/);
  const caddyImages = caddyManifest
    .split("\n")
    .filter((line) => /^\s+image:/.test(line))
    .map((line) => line.replace(/^\s+image:\s*/, "").trim());
  assert.equal(caddyImages.length, 2, "strip-caddy-filecap initContainer와 caddy 본 컨테이너가 모두 이미지를 선언해야 한다");
  assert.equal(new Set(caddyImages).size, 1, "strip-caddy-filecap initContainer와 caddy 본 컨테이너는 동일 다이제스트를 공유해야 한다");
  assert.doesNotMatch(caddyManifest, /NET_BIND_SERVICE/);
  assert.doesNotMatch(caddyManifest, /emptyDir:\s*\{\s*\}/);
  assert.match(caddyManifest, /easysubway\.io\/caddyfile-sha256: "__CADDYFILE_SHA256__"/);
  assert.match(caddyManifest, /preStop:/);

  const cloudflaredManifest = read(`${K8S}/40-cloudflared.yaml`);
  assert.match(cloudflaredManifest, /runAsUser: 65532/);
  assert.match(cloudflaredManifest, /runAsGroup: 65532/);
  assert.match(cloudflaredManifest, /"--metrics", "0\.0\.0\.0:2000"/);
  assert.match(cloudflaredManifest, /path: \/ready, port: metrics/);
  assert.match(cloudflaredManifest, /easysubway\.io\/edge-secrets-sha256: "__EDGE_SECRETS_SHA256__"/);

  const storageClass = read(`${K8S}/01-storage-class-retain.yaml`);
  assert.match(storageClass, /kind: StorageClass/);
  assert.match(storageClass, /name: easysubway-local-retain/);
  assert.match(storageClass, /reclaimPolicy: Retain/);
});

test("백엔드 Deployment는 자가복구 기동·무중단 롤링·불변 Secret·우아한 종료를 선언한다", () => {
  const backend = read(`${K8S}/20-backend.yaml`);
  assert.match(backend, /maxUnavailable: 0/);
  assert.match(backend, /maxSurge: 1/);
  assert.match(backend, /terminationGracePeriodSeconds: 45/);
  assert.match(backend, /preStop:/);
  assert.match(backend, /initContainers:/);
  assert.match(backend, /name: wait-for-dependencies/);
  assert.match(backend, /imagePullSecrets:/);
  assert.match(backend, /name: ghcr-pull-secret/);
  assert.match(backend, /secretRef: \{name: __BACKEND_ENV_SECRET_NAME__\}/);
  assert.match(backend, /"__BACKEND_ENV_SHA256__"/);
  assert.match(backend, /EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_AUTO_ACTIVATE_ON_STARTUP, value: "true"/);
  assert.match(backend, /EASYSUBWAY_JOURNEY_V3_ROUTE_BUNDLE_STARTUP_ALLOW_DEGRADED_STARTUP, value: "true"/);
  assert.match(backend, /EASYSUBWAY_JOURNEY_FACILITY_STATUS_REQUIRED, value: "true"/);
  assert.match(backend, /httpGet: \{path: \/actuator\/health\/readiness, port: http\}/);
  // 번들 만료 시 단일 레플리카가 Service Endpoints에서 빠져 /admin/**까지 중단되지 않도록 readinessProbe에서 active 경로를 분리한다.
  assert.doesNotMatch(backend, /readinessProbe:[\s\S]*\/internal\/v1\/journey\/readiness\/active/);
});

test("NetworkPolicy는 기본 전체 차단 후 최소 권한 경로만 허용하고 타 파드의 caddy 접근을 막는다", () => {
  const netpol = read(`${K8S}/50-network-policy.yaml`);
  assert.match(netpol, /name: default-deny-all/);
  assert.match(netpol, /name: allow-dns-egress/);
  assert.match(netpol, /name: allow-cloudflared/);
  assert.match(netpol, /name: allow-caddy/);
  assert.match(netpol, /name: allow-backend/);
  assert.match(netpol, /name: allow-postgres/);
  assert.match(netpol, /name: allow-object-storage/);
  // backend는 HTTP만 제공하는 공식 실시간 도착 API에 접근할 수 있어야 한다(사설·메타데이터 대역 제외).
  const backendPolicy = netpol.slice(netpol.indexOf("name: allow-backend"), netpol.indexOf("name: allow-postgres"));
  assert.match(backendPolicy, /cidr: 0\.0\.0\.0\/0[\s\S]*port: 80/);
  assert.match(backendPolicy, /cidr: 0\.0\.0\.0\/0[\s\S]*port: 443/);
  assert.match(backendPolicy, /169\.254\.0\.0\/16/);
  // cloudflared는 uploads.* 라우팅을 위해 object-storage:9000 및 caddy:8080에만 접근한다.
  assert.match(netpol, /matchLabels: \{app\.kubernetes\.io\/name: object-storage\}[\s\S]*port: 9000/);
  // caddy 인바운드는 cloudflared만 허용한다.
  const caddyPolicy = netpol.slice(netpol.indexOf("name: allow-caddy"), netpol.indexOf("name: allow-backend"));
  assert.match(caddyPolicy, /matchLabels: \{app\.kubernetes\.io\/name: cloudflared\}/);
  assert.match(caddyPolicy, /matchLabels: \{app\.kubernetes\.io\/name: object-storage\}[\s\S]*port: 9000/);
  const objectStoragePolicy = netpol.slice(netpol.indexOf("name: allow-object-storage"), netpol.indexOf("name: allow-backup-egress"));
  assert.match(objectStoragePolicy, /matchLabels: \{app\.kubernetes\.io\/name: caddy\}/);
  assert.match(objectStoragePolicy, /matchLabels: \{app\.kubernetes\.io\/component: monitoring\}/);
  const monitoringPolicy = netpol.slice(netpol.indexOf("name: allow-monitoring"), netpol.indexOf("name: allow-alloy-k8s-api"));
  assert.match(monitoringPolicy, /matchLabels: \{app\.kubernetes\.io\/name: object-storage\}[\s\S]*port: 9000/);
  // object-storage-backup 및 postgres-backup 보조 S3 이그레스는 홈 LAN/Tailnet 사설 대역 443/9000만 허용하고 공개 인터넷·메타데이터는 차단한다.
  const secondaryBackupPolicy = netpol
    .slice(netpol.indexOf("name: allow-object-storage-backup-secondary-egress"), netpol.indexOf("name: allow-postgres-backup-secondary-egress"))
    .replace(/^\s*#.*$/gm, "");
  assert.match(secondaryBackupPolicy, /matchLabels: \{app\.kubernetes\.io\/name: object-storage-backup\}/);
  assert.match(secondaryBackupPolicy, /cidr: 10\.0\.0\.0\/8/);
  assert.match(secondaryBackupPolicy, /cidr: 100\.64\.0\.0\/10/);
  assert.match(secondaryBackupPolicy, /cidr: 172\.16\.0\.0\/12/);
  assert.match(secondaryBackupPolicy, /cidr: 192\.168\.0\.0\/16/);
  assert.match(secondaryBackupPolicy, /port: 443/);
  assert.match(secondaryBackupPolicy, /port: 9000/);
  assert.doesNotMatch(secondaryBackupPolicy, /0\.0\.0\.0\/0|169\.254\.0\.0\/16|postgres/);
  const pgSecondaryBackupPolicy = netpol
    .slice(netpol.indexOf("name: allow-postgres-backup-secondary-egress"), netpol.indexOf("name: allow-monitoring"))
    .replace(/^\s*#.*$/gm, "");
  assert.match(pgSecondaryBackupPolicy, /matchLabels: \{app\.kubernetes\.io\/name: postgres-backup\}/);
  assert.match(pgSecondaryBackupPolicy, /cidr: 10\.0\.0\.0\/8/);
  assert.match(pgSecondaryBackupPolicy, /cidr: 100\.64\.0\.0\/10/);
  assert.match(pgSecondaryBackupPolicy, /cidr: 172\.16\.0\.0\/12/);
  assert.match(pgSecondaryBackupPolicy, /cidr: 192\.168\.0\.0\/16/);
  assert.match(pgSecondaryBackupPolicy, /port: 443/);
  assert.match(pgSecondaryBackupPolicy, /port: 9000/);
  assert.doesNotMatch(pgSecondaryBackupPolicy, /0\.0\.0\.0\/0|169\.254\.0\.0\/16|object-storage/);
  const baseBackupPolicy = netpol
    .slice(netpol.indexOf("name: allow-backup-egress"), netpol.indexOf("name: allow-object-storage-backup-secondary-egress"))
    .replace(/^\s*#.*$/gm, "");
  assert.doesNotMatch(baseBackupPolicy, /ipBlock:/);
  // alloy API 이그레스는 k3s ClusterIP(10.43.0.1:443)와 사설 대역 6443으로만 제한하고 169.254.0.0/16·무제한 0.0.0.0/0를 열지 않는다.
  const alloyPolicy = netpol.slice(netpol.indexOf("name: allow-alloy-k8s-api")).replace(/^\s*#.*$/gm, "");
  assert.match(alloyPolicy, /cidr: 10\.43\.0\.1\/32[\s\S]*port: 443/);
  assert.match(alloyPolicy, /cidr: 10\.0\.0\.0\/8[\s\S]*port: 6443/);
  assert.doesNotMatch(alloyPolicy, /0\.0\.0\.0\/0|169\.254\.0\.0\/16/);
});

test("RBAC는 easysubway 네임스페이스 Role로 한정하고 클러스터 권한·정적 SA 토큰 Secret을 두지 않는다", () => {
  const rbac = read(`${K8S}/00-namespace-rbac.yaml`);
  assert.doesNotMatch(rbac, /kind:\s*ClusterRole/u);
  assert.doesNotMatch(rbac, /kubernetes\.io\/service-account-token/u);
  assert.doesNotMatch(rbac, /name:\s*homeserver-deployer-token\b/u);
  assert.match(rbac, /kind: Role\b/);
  assert.match(rbac, /pods\/portforward/);
  assert.match(rbac, /networkpolicies/);
  assert.match(rbac, /cronjobs/);
  assert.match(rbac, /name: alloy-log-collector/);
});

test("부트스트랩 스크립트는 SSA apply와 SSA diff를 일치시키고 고정 버전·SHA-256·x86_64·루트·동적 SA 토큰을 Fail-Closed로 검사한다", () => {
  const script = read("tools/platform/bootstrap-homeserver-k3s.sh");
  const service = read(`${K8S}/easysubway-k3s.service`);
  assert.match(service, /ExecStart=\/usr\/local\/bin\/k3s server --config \/etc\/rancher\/k3s\/config\.yaml/);
  assert.match(script, /K3S_SERVICE_SOURCE="\$\{ROOT_DIR\}\/infra\/homeserver\/k3s\/easysubway-k3s\.service"/);
  assert.match(script, /K3S_VERSION="v1\.36\.3\+k3s1"/);
  assert.match(script, /K3S_BINARY_SHA256="[a-f0-9]{64}"/);
  assert.match(script, /E_K3S_ARCH expected x86_64/);
  assert.match(script, /E_K3S_ROOT/);
  assert.match(script, /E_K3S_DOWNLOAD_DIGEST/);
  assert.match(script, /E_K3S_RBAC_CLUSTER_SCOPE/);
  assert.match(script, /--mode INSTALL\|VERIFY\|ROTATE/);
  assert.match(script, /E_K3S_TOKEN_ROTATE_UNCHANGED/);
  assert.match(script, /homeserver-deployer-token-/);
  assert.match(script, /mv -f "\$\{temporary\}" "\$\{KUBECONFIG_TARGET\}"/);
  assert.match(script, /kubectl apply --server-side=true --field-manager=easysubway-platform -f "\$\{K3S_RBAC\}"/);
  assert.match(script, /kubectl diff --server-side=true --field-manager=easysubway-platform -f "\$\{K3S_RBAC\}"/);
  assert.doesNotMatch(script, /kubectl diff --server-side=false/);
  assert.match(script, /01-storage-class-retain\.yaml/);
  assert.match(script, /persistentVolumeReclaimPolicy/);
  assert.match(script, /ufw allow from 10\.42\.0\.0\/16/);
  assert.match(script, /ufw allow from 10\.43\.0\.0\/16/);
  assert.equal(spawnSync("bash", ["-n", fileURLToPath(new URL("tools/platform/bootstrap-homeserver-k3s.sh", root))]).status, 0);

  // write_deployer_kubeconfig를 모의 k3s로 직접 실행해 동적 Secret 토큰 미변경 Fail-Closed·원자적 교체를 검증한다.
  const fnMatch = script.match(/write_deployer_kubeconfig\(\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, "write_deployer_kubeconfig function missing");
  const dir = mkdtempSync(join(tmpdir(), "k3s-rotate-test-"));
  try {
    const kubeDir = join(dir, ".kube");
    const target = join(kubeDir, "easysubway.yaml");
    const caPath = join(dir, "server-ca.crt");
    const k3sStub = join(dir, "k3s");
    writeFileSync(caPath, "-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n");
    writeFileSync(
      k3sStub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'if [[ "$*" == *"get secret "* ]]; then',
        '  printf "%s" "${STUB_TOKEN}" | base64',
        "  exit 0",
        "fi",
        'if [[ "$*" == *"auth can-i get deployments"* ]]; then',
        '  printf "yes\\n"',
        "  exit 0",
        "fi",
        "exit 0",
        "",
      ].join("\n"),
    );
    chmodSync(k3sStub, 0o755);
    const harness = [
      "set -Eeuo pipefail",
      `K3S_BINARY=${JSON.stringify(k3sStub)}`,
      `K3S_CA=${JSON.stringify(caPath)}`,
      `KUBECONFIG_TARGET=${JSON.stringify(target)}`,
      'NAMESPACE="easysubway"',
      'target_user="$(id -un)"',
      // macOS 호환: base64 -w0와 chown/install -o 테스트용 래퍼
      'base64() { if [[ "${1:-}" == "-w0" ]]; then shift; command base64 < "$1" | tr -d "\\n"; else command base64 "$@"; fi; }',
      'install() { local args=(); while (($#)); do if [[ "$1" == "-o" || "$1" == "-g" ]]; then shift 2; else args+=("$1"); shift; fi; done; command install "${args[@]}"; }',
      'chown() { :; }',
      'sleep() { :; }',
      fnMatch[0],
      'write_deployer_kubeconfig "${STUB_SECRET_NAME:-homeserver-deployer-token-20261214-abcdef}" "${PREV_TOKEN:-}"',
    ].join("\n");

    const initial = spawnSync("bash", ["-c", harness], {
      encoding: "utf8",
      env: { ...process.env, STUB_TOKEN: "token-v1" },
    });
    assert.equal(initial.status, 0, initial.stderr);
    assert.match(readFileSync(target, "utf8"), /token: token-v1/);
    assert.equal(statSync(target).mode & 0o777, 0o600);

    const unchanged = spawnSync("bash", ["-c", harness], {
      encoding: "utf8",
      env: { ...process.env, STUB_TOKEN: "token-v1", PREV_TOKEN: "token-v1" },
    });
    assert.notEqual(unchanged.status, 0);
    assert.match(unchanged.stderr, /E_K3S_TOKEN_ROTATE_UNCHANGED/);
    assert.match(readFileSync(target, "utf8"), /token: token-v1/);

    const rotated = spawnSync("bash", ["-c", harness], {
      encoding: "utf8",
      env: { ...process.env, STUB_TOKEN: "token-v2", PREV_TOKEN: "token-v1" },
    });
    assert.equal(rotated.status, 0, rotated.stderr);
    assert.match(readFileSync(target, "utf8"), /token: token-v2/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("k3s 배포 스크립트는 공백 없는 Secret SSA·불변 backend-env·해시 기반 롤링·활성화·정리를 포함한다", () => {
  const path = fileURLToPath(new URL("tools/deploy/homeserver-k8s-deploy.sh", root));
  assert.equal(spawnSync("bash", ["-n", path]).status, 0);
  const script = read("tools/deploy/homeserver-k8s-deploy.sh");
  assert.ok(script.includes("^ghcr\\.io/aquilaxk/easysubway-backend@sha256:[a-f0-9]{64}$"));
  assert.match(script, /rollout undo deployment\/backend/);
  assert.match(script, /easysubway\\\.io\/backend-env-sha256/);
  assert.match(script, /\$2 == image && \$3 == sha && \$4 == ""/);
  assert.match(script, /kc delete statefulset\/postgres --cascade=orphan/);
  assert.match(script, /volumeClaimTemplates\[0\]\.spec\.storageClassName/);
  assert.match(script, /invalid EASYSUBWAY_K3S_OBSERVABILITY_ENABLED/);
  assert.match(script, /kc rollout status deployment\/alloy --timeout="\$\{ROLLOUT_TIMEOUT\}"/);
  assert.match(script, /activate-journey/);
  // 기존 object-storage-data PVC storageClassName 보존 치환 파이썬 스니펫을 실제 10-data.yaml에 실행해 검증한다.
  const pyMatch = script.match(/python3 -c '([\s\S]*?)' "\$\{WORKDIR\}\/10-data\.yaml" "\$\{existing_minio_sc\}"/);
  assert.ok(pyMatch, "object-storage-data storageClassName preservation python block missing");
  const scDir = mkdtempSync(join(tmpdir(), "k8s-sc-preserve-"));
  try {
    const dataSrc = read(`${K8S}/10-data.yaml`);
    const localPathCopy = join(scDir, "10-data-local-path.yaml");
    writeFileSync(localPathCopy, dataSrc);
    const localPathRun = spawnSync("python3", ["-c", pyMatch[1], localPathCopy, "local-path"], { encoding: "utf8" });
    assert.equal(localPathRun.status, 0, localPathRun.stderr);
    const localPathOut = readFileSync(localPathCopy, "utf8");
    assert.match(localPathOut, /name: object-storage-data\n  namespace: easysubway\nspec:\n  storageClassName: local-path\n/);
    assert.match(localPathOut, /name: postgres-data\n      spec:\n        storageClassName: easysubway-local-retain\n/);

    const emptyScCopy = join(scDir, "10-data-empty-sc.yaml");
    writeFileSync(emptyScCopy, dataSrc);
    const emptyScRun = spawnSync("python3", ["-c", pyMatch[1], emptyScCopy, ""], { encoding: "utf8" });
    assert.equal(emptyScRun.status, 0, emptyScRun.stderr);
    const emptyScOut = readFileSync(emptyScCopy, "utf8");
    assert.match(emptyScOut, /name: object-storage-data\n  namespace: easysubway\nspec:\n  accessModes:/);
  } finally {
    rmSync(scDir, { recursive: true, force: true });
  }
  // 배포 스크립트가 ConfigMap·매니페스트로 참조하는 모든 저장소 파일이 실제로 존재해야 한다.
  for (const relPath of [
    "infra/homeserver/k3s/10-data.yaml",
    "infra/homeserver/k3s/20-backend.yaml",
    "infra/homeserver/k3s/30-caddy.yaml",
    "infra/homeserver/k3s/40-cloudflared.yaml",
    "infra/homeserver/k3s/50-network-policy.yaml",
    "infra/homeserver/k3s/60-backup-cronjobs.yaml",
    "infra/homeserver/k3s/70-observability.yaml",
    "infra/homeserver/k3s/prometheus.yml",
    "infra/homeserver/k3s/alerts.yml",
    "infra/homeserver/k3s/alloy.river",
    "infra/homeserver/k3s/Caddyfile",
    "infra/homeserver/journey-profile-resource-policy.json",
    "infra/alertmanager/alertmanager.local.yml",
    "infra/alertmanager/templates/email.tmpl",
    "infra/loki/loki.yml",
    "infra/grafana/provisioning/datasources/prometheus.yml",
    "infra/grafana/provisioning/datasources/loki.yml",
    "infra/grafana/provisioning/dashboards/dashboards-k3s.yml",
    "infra/grafana/provisioning/dashboards/json/error-ops.json",
    "infra/grafana/provisioning/dashboards/json/homeserver-ops.json",
    "infra/grafana/provisioning/dashboards/json/journey-latency-slo.json",
    "tools/deploy/lib/inspect-alertmanager-receiver.py",
  ]) {
    assert.equal(existsSync(fileURLToPath(new URL(relPath, root))), true, `missing deploy asset: ${relPath}`);
  }
  assert.match(script, /ensure-minio-bucket.*--port "\$\{BUCKET_LOCAL_PORT\}"/);
  assert.match(script, /EASYSUBWAY_OBJECT_STORAGE_PORT/);
  assert.match(script, /EASYSUBWAY_MINIO_BACKUP_ENABLED/);
  assert.match(script, /EASYSUBWAY_MINIO_BACKUP_TARGET/);
  assert.match(script, /MINIO_BACKUP_ENABLED="\$\{MINIO_BACKUP_ENABLED:-true\}"/);
  assert.match(script, /MINIO_BACKUP_TARGET="object-storage-backups"/);
  assert.match(script, /MINIO_BACKUP_TARGET_MODE="pvc:object-storage-backups"/);
  assert.match(script, /case "\$\{MINIO_BACKUP_TARGET_MODE\}" in/);
  assert.match(script, /hostPath: \{path: \$\{MINIO_BACKUP_HOSTPATH\}, type: Directory\}/);
  assert.match(script, /persistentVolumeClaim: \{claimName: \$\{MINIO_BACKUP_PVC_NAME\}\}/);
  assert.match(script, /MINIO_BACKUP_SUSPEND="true"/);
  assert.match(script, /MINIO_BACKUP_SUSPEND="false"/);
  assert.match(script, /s#__MINIO_BACKUP_SUSPEND__#\$\{MINIO_BACKUP_SUSPEND\}#g/);
  assert.match(script, /s#__MINIO_BACKUP_TARGET__#\$\{MINIO_BACKUP_TARGET\}#g/);
  assert.match(script, /s#__MINIO_BACKUP_VOLUME_SPEC__: \{\}#\$\{MINIO_BACKUP_VOLUME_SPEC\}#g/);
  assert.match(script, /kc apply -f "\$\{WORKDIR\}\/60-backup-cronjobs\.yaml"/);
  assert.doesNotMatch(script, /kc apply -f "\$\{K8S_DIR\}\/60-backup-cronjobs\.yaml"/);
  assert.match(script, /render-k8s-secrets/);
  assert.equal((script.match(/--output-root "\$\{WORKDIR\}"/gu) ?? []).length, 3);
  assert.match(script, /--render-slack-secret \\\n\s+--webhook-file[\s\S]*?--output-root "\$\{WORKDIR\}"/);
  assert.match(script, /kc apply --server-side=true --field-manager=easysubway-deploy --force-conflicts -f "\$\{WORKDIR\}\/mutable-secrets\.json"/);
  assert.match(script, /kc create -f "\$\{WORKDIR\}\/immutable-backend-secret\.json"/);
  assert.doesNotMatch(script, /kc delete -f "\$\{WORKDIR\}\/secrets\.json"/);
  assert.doesNotMatch(script, /kc rollout restart deployment\/caddy/);
  assert.doesNotMatch(script, /kc rollout restart deployment\/cloudflared/);
  assert.match(script, /__CADDYFILE_SHA256__/);
  assert.match(script, /__EDGE_SECRETS_SHA256__/);
  assert.match(script, /__BACKEND_ENV_SECRET_NAME__/);
  assert.match(script, /50-network-policy\.yaml/);
  assert.match(script, /STARTUP_WAIT_TIMEOUT="390s"/);
  assert.match(script, /GHCR_PULL_SECRET_PRESENT=/);
  assert.match(script, /kc delete secret ghcr-pull-secret --ignore-not-found/);
  assert.ok(
    script.indexOf("DEPLOY_SUCCEEDED=1") < script.indexOf("kc delete secret ghcr-pull-secret --ignore-not-found"),
    "ghcr-pull-secret cleanup must happen after DEPLOY_SUCCEEDED=1 so rollback keeps the previous revision's pull secret",
  );
  // HOME_GHCR_TOKEN 미설정 시 20-backend.yaml에서 imagePullSecrets 블록이 정확히 제거되는지 실제 awk 블록을 실행해 검증한다.
  const awkMatch = script.match(/if \[\[ "\$\{GHCR_PULL_SECRET_PRESENT\}" == "false" \]\]; then\n\t(awk '[\s\S]*?') "\$\{WORKDIR\}\/20-backend\.yaml"/);
  assert.ok(awkMatch, "imagePullSecrets removal awk block missing");
  const backendPath = fileURLToPath(new URL(`${K8S}/20-backend.yaml`, root));
  const awkRun = spawnSync("bash", ["-c", `${awkMatch[1]} "${backendPath}"`], { encoding: "utf8" });
  assert.equal(awkRun.status, 0, awkRun.stderr);
  assert.doesNotMatch(awkRun.stdout, /imagePullSecrets|ghcr-pull-secret/);
  assert.match(awkRun.stdout, /terminationGracePeriodSeconds: 45/);
  assert.match(awkRun.stdout, /securityContext:/);
  assert.match(script, /kc delete deployment\/cloudflared secret\/edge-secrets --ignore-not-found/);
  assert.match(script, /--address 127\.0\.0\.1/);
  assert.match(script, /"\$\{K3S_BINARY\}" kubectl -n "\$\{NS\}" port-forward .* 9>&- &/);
  assert.match(script, /already in use by a stale listener/);
  assert.match(script, /kc wait --for=jsonpath=.\{\.status\.containerStatuses\[0\]\.started\}.=true.*--timeout="\$\{STARTUP_WAIT_TIMEOUT\}"/);
  assert.match(script, /for _ in \$\(seq 1 60\)/);
  assert.match(script, /port-forward to %s did not open/);
  assert.match(script, /dump_workload_diagnostics\(\)/);
  for (const [resource, app] of [
    ["statefulset\\/postgres", "postgres"],
    ["deployment\\/object-storage", "object-storage"],
    ["deployment\\/public-edge-probe", "public-edge-probe"],
    ["deployment\\/alertmanager", "alertmanager"],
    ["deployment\\/prometheus", "prometheus"],
    ["deployment\\/loki", "loki"],
    ["deployment\\/grafana", "grafana"],
    ["deployment\\/alloy", "alloy"],
    ["deployment\\/backend", "backend"],
    ["deployment\\/caddy", "caddy"],
    ["deployment\\/cloudflared", "cloudflared"],
  ]) {
    assert.match(
      script,
      new RegExp(`kc rollout status ${resource} --timeout="\\$\\{ROLLOUT_TIMEOUT\\}" \\|\\| \\{ dump_workload_diagnostics ${app}; exit 1; \\}`),
      `missing diagnostics fallback for ${resource}`,
    );
  }
  // EASYSUBWAY_K3S_OBSERVABILITY_ENABLED 해석·검증 블록이 env·deployment.env 폴백 및 비정상 값 Fail-Closed 거부를 수행한다.
  const obsBlockMatch = script.match(/OBSERVABILITY_ENABLED="\$\{EASYSUBWAY_K3S_OBSERVABILITY_ENABLED:-\}"[\s\S]*?exit 2\nfi/);
  assert.ok(obsBlockMatch, "OBSERVABILITY_ENABLED resolution block missing");
  const obsDir = mkdtempSync(join(tmpdir(), "k8s-obs-flag-"));
  try {
    const depEnv = join(obsDir, "deployment.env");
    writeFileSync(depEnv, 'EASYSUBWAY_K3S_OBSERVABILITY_ENABLED="true"\n');
    const runObsFlag = (envOverride) =>
      spawnSync("bash", ["-euo", "pipefail", "-c", `${obsBlockMatch[0]}\nprintf "%s\\n" "\${OBSERVABILITY_ENABLED}"`], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, WORKDIR: obsDir, ...envOverride },
      });
    assert.equal(runObsFlag({}).stdout.trim(), "true");
    assert.equal(runObsFlag({ EASYSUBWAY_K3S_OBSERVABILITY_ENABLED: "false" }).stdout.trim(), "false");
    assert.equal(runObsFlag({ EASYSUBWAY_K3S_OBSERVABILITY_ENABLED: "true" }).stdout.trim(), "true");
    writeFileSync(depEnv, 'EASYSUBWAY_K3S_OBSERVABILITY_ENABLED="true"\r\n');
    assert.equal(runObsFlag({}).stdout.trim(), "true");
    writeFileSync(depEnv, "EASYSUBWAY_K3S_OBSERVABILITY_ENABLED=false\r\n");
    assert.equal(runObsFlag({}).stdout.trim(), "false");
    const invalidObs = runObsFlag({ EASYSUBWAY_K3S_OBSERVABILITY_ENABLED: "yes" });
    assert.equal(invalidObs.status, 2);
    assert.match(invalidObs.stderr, /invalid EASYSUBWAY_K3S_OBSERVABILITY_ENABLED/);
    writeFileSync(depEnv, "OTHER_VAR=1\n");
    assert.equal(runObsFlag({}).stdout.trim(), "false");

    // 70-observability.yaml의 5개 ConfigMap 해시 치환이 모든 플레이스홀더를 64hex SHA-256으로 채운다.
    const sedObsMatch = script.match(/sed \\\n\t\t-e "s#__PROMETHEUS_CONFIG_SHA256__[\s\S]*?> "\$\{WORKDIR\}\/70-observability\.yaml"/);
    assert.ok(sedObsMatch, "70-observability.yaml hash sed block missing");
    const renderedObsPath = join(obsDir, "70-observability.yaml");
    const sedObsRun = spawnSync("bash", ["-euo", "pipefail", "-c", sedObsMatch[0]], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        WORKDIR: obsDir,
        K8S_DIR: fileURLToPath(new URL(K8S, root)),
        PROMETHEUS_CONFIG_SHA256: "1".repeat(64),
        ALERTMANAGER_CONFIG_SHA256: "2".repeat(64),
        LOKI_CONFIG_SHA256: "3".repeat(64),
        GRAFANA_DATASOURCES_SHA256: "4".repeat(64),
        GRAFANA_DASHBOARDS_SHA256: "6".repeat(64),
        ALLOY_CONFIG_SHA256: "5".repeat(64),
      },
    });
    assert.equal(sedObsRun.status, 0, sedObsRun.stderr);
    const renderedObs = readFileSync(renderedObsPath, "utf8");
    assert.doesNotMatch(renderedObs, /__[A-Z0-9_]+_SHA256__/);
    assert.match(renderedObs, new RegExp(`easysubway\\.io/prometheus-config-sha256: "${"1".repeat(64)}"`));
    assert.match(renderedObs, new RegExp(`easysubway\\.io/alertmanager-config-sha256: "${"2".repeat(64)}"`));
    assert.match(renderedObs, new RegExp(`easysubway\\.io/loki-config-sha256: "${"3".repeat(64)}"`));
    assert.match(renderedObs, new RegExp(`easysubway\\.io/grafana-datasources-sha256: "${"4".repeat(64)}"`));
    assert.match(renderedObs, new RegExp(`easysubway\\.io/grafana-dashboards-sha256: "${"6".repeat(64)}"`));
    assert.match(renderedObs, new RegExp(`easysubway\\.io/alloy-config-sha256: "${"5".repeat(64)}"`));
  } finally {
    rmSync(obsDir, { recursive: true, force: true });
  }
  for (const blocked of ["/actuator/prometheus", "/internal/probe"]) assert.ok(script.includes(blocked), blocked);
  assert.doesNotMatch(script, /docker compose/);
});

test("render-k8s-secrets는 불변 content-addressed backend-env·ghcr-pull-secret·해시를 생성하고 값을 로그에 노출하지 않는다", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-secrets-"));
  try {
    writeFileSync(join(dir, "compose.env"), [
      "EASYSUBWAY_POSTGRES_PASSWORD=pgpass-unit",
      "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=minio-user-unit",
      "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=minio-secret-unit",
      "EASYSUBWAY_CF_TUNNEL_TOKEN=tunnel-unit",
      "",
    ].join("\n"), { mode: 0o600 });
    writeFileSync(join(dir, "backend.env"), "EASYSUBWAY_DATASOURCE_URL=jdbc:postgresql://old:5432/x\nFOO=bar\n", { mode: 0o600 });
    writeFileSync(join(dir, "journey.json"), JSON.stringify({ EASYSUBWAY_JOURNEY_V3_ACTIVE: "true" }), { mode: 0o600 });
    writeFileSync(join(dir, "ghcr.token"), "ghp_unit_secret_token_value\n", { mode: 0o600 });

    const combinedOut = join(dir, "combined.json");
    const run = spawnSync(
      "python3",
      [
        helperPath,
        "render-k8s-secrets",
        join(dir, "compose.env"),
        join(dir, "backend.env"),
        join(dir, "journey.json"),
        "--ghcr-username",
        "aquilaxk",
        "--ghcr-token-file",
        join(dir, "ghcr.token"),
        "--output-root",
        dir,
        "--out",
        combinedOut,
      ],
      { encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, "");
    const shaMatch = run.stderr.match(/^backend-env-sha256=([a-f0-9]{64})$/m);
    assert.ok(shaMatch, run.stderr);
    const expectedSecretName = `backend-env-${shaMatch[1].slice(0, 12)}`;
    assert.match(run.stderr, new RegExp(`^backend-env-secret-name=${expectedSecretName}$`, "m"));
    assert.match(run.stderr, /^ghcr-pull-secret-present=true$/m);
    assert.match(run.stderr, /^edge-secrets-sha256=[a-f0-9]{64}$/m);
    assert.doesNotMatch(run.stderr, /pgpass-unit|minio-secret-unit|tunnel-unit|ghp_unit_secret_token_value/);

    const list = JSON.parse(readFileSync(combinedOut, "utf8"));
    const byName = Object.fromEntries(list.items.map((item) => [item.metadata.name, item]));
    assert.deepEqual(
      Object.keys(byName).sort(),
      [expectedSecretName, "data-credentials", "edge-secrets", "ghcr-pull-secret", "object-storage-credentials"].sort(),
    );
    assert.equal(byName[expectedSecretName].immutable, true);
    assert.equal(byName[expectedSecretName].metadata.labels["app.kubernetes.io/component"], "backend-env");
    assert.equal(byName[expectedSecretName].stringData.EASYSUBWAY_DATASOURCE_URL, "jdbc:postgresql://postgres:5432/easysubway");
    assert.equal(byName[expectedSecretName].stringData.EASYSUBWAY_TRUSTED_PROXY_CIDRS, "10.42.0.0/16");
    assert.equal(byName[expectedSecretName].stringData.EASYSUBWAY_JOURNEY_V3_ACTIVE, "true");
    assert.equal(byName[expectedSecretName].stringData.FOO, "bar");
    assert.equal(byName["edge-secrets"].stringData["tunnel-token"], "tunnel-unit");
    assert.equal(byName["ghcr-pull-secret"].type, "kubernetes.io/dockerconfigjson");
    const dockerCfg = JSON.parse(byName["ghcr-pull-secret"].stringData[".dockerconfigjson"]);
    assert.equal(dockerCfg.auths["ghcr.io"].username, "aquilaxk");

    // --mutable-out / --immutable-out 분리 출력 검증
    const mutableOut = join(dir, "mutable.json");
    const immutableOut = join(dir, "immutable.json");
    const splitRun = spawnSync(
      "python3",
      [
        helperPath,
        "render-k8s-secrets",
        join(dir, "compose.env"),
        join(dir, "backend.env"),
        join(dir, "journey.json"),
        "--output-root",
        dir,
        "--mutable-out",
        mutableOut,
        "--immutable-out",
        immutableOut,
      ],
      { encoding: "utf8" },
    );
    assert.equal(splitRun.status, 0, splitRun.stderr);
    assert.equal(splitRun.stdout, "");
    assert.match(splitRun.stderr, /^ghcr-pull-secret-present=false$/m);
    const mutableList = JSON.parse(readFileSync(mutableOut, "utf8"));
    const immutableObj = JSON.parse(readFileSync(immutableOut, "utf8"));
    assert.deepEqual(mutableList.items.map((i) => i.metadata.name).sort(), ["data-credentials", "edge-secrets", "object-storage-credentials"]);
    assert.equal(immutableObj.metadata.name, expectedSecretName);
    assert.equal(immutableObj.immutable, true);

    const noOut = spawnSync(
      "python3",
      [helperPath, "render-k8s-secrets", join(dir, "compose.env"), join(dir, "backend.env"), join(dir, "journey.json")],
      { encoding: "utf8" },
    );
    assert.equal(noOut.status, 2);
    assert.equal(noOut.stdout, "");
    assert.doesNotMatch(noOut.stderr, /pgpass-unit|minio-secret-unit|tunnel-unit/);

    const missing = spawnSync(
      "python3",
      [helperPath, "render-k8s-secrets", join(dir, "backend.env"), join(dir, "backend.env"), join(dir, "journey.json"), "--output-root", dir, "--out", join(dir, "missing.json")],
      { encoding: "utf8" },
    );
    assert.notEqual(missing.status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("render-k8s-secrets는 --output-root 밖 절대경로·상위 경로·심볼릭 링크 탈출을 거부한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-secrets-root-"));
  const outsideDir = mkdtempSync(join(tmpdir(), "k8s-secrets-outside-"));
  try {
    writeFileSync(join(dir, "compose.env"), [
      "EASYSUBWAY_POSTGRES_PASSWORD=pgpass-unit",
      "EASYSUBWAY_OBJECT_STORAGE_ACCESS_KEY=minio-user-unit",
      "EASYSUBWAY_OBJECT_STORAGE_SECRET_KEY=minio-secret-unit",
      "",
    ].join("\n"), { mode: 0o600 });
    writeFileSync(join(dir, "backend.env"), "FOO=bar\n", { mode: 0o600 });
    writeFileSync(join(dir, "journey.json"), JSON.stringify({ EASYSUBWAY_JOURNEY_V3_ACTIVE: "true" }), { mode: 0o600 });
    const render = (extra) => spawnSync(
      "python3",
      [
        helperPath,
        "render-k8s-secrets",
        join(dir, "compose.env"),
        join(dir, "backend.env"),
        join(dir, "journey.json"),
        ...extra,
      ],
      { encoding: "utf8" },
    );

    for (const [label, extra, expected] of [
      ["absolute outside", ["--output-root", dir, "--out", join(outsideDir, "escaped.json")], /escapes allowed output root/i],
      ["parent traversal", ["--output-root", dir, "--mutable-out", `${dir}/../${dir.split("/").pop()}/traversed.json`], /traversal/i],
    ]) {
      const run = render(extra);
      assert.notEqual(run.status, 0, label);
      assert.match(run.stderr, expected, label);
    }
    assert.equal(existsSync(join(outsideDir, "escaped.json")), false);
    assert.equal(existsSync(join(dir, "traversed.json")), false);

    mkdirSync(join(outsideDir, "nested"), { recursive: true });
    symlinkSync(outsideDir, join(dir, "linkdir"));
    const symlinkRun = render(["--output-root", dir, "--immutable-out", join(dir, "linkdir", "nested", "escaped.json")]);
    assert.notEqual(symlinkRun.status, 0);
    assert.match(symlinkRun.stderr, /escapes allowed output root/i);
    assert.equal(existsSync(join(outsideDir, "nested", "escaped.json")), false);

    const inRoot = render(["--output-root", dir, "--mutable-out", "mutable-relative.json"]);
    assert.equal(inRoot.status, 0, inRoot.stderr);
    assert.ok(existsSync(join(dir, "mutable-relative.json")));

    const missingRoot = render(["--out", join(dir, "no-root.json")]);
    assert.notEqual(missingRoot.status, 0);
    assert.equal(existsSync(join(dir, "no-root.json")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("activate-journey는 기동 자동 활성화된 파드를 멱등 검증하고 미활성 파드는 POST 활성화하며 신원 불일치는 Fail-Closed 거부한다", async () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-activate-"));
  const manifestSha = "a".repeat(64);
  const tupleSha = "b".repeat(64);
  const metaPath = join(dir, "journey-runtime.json");
  writeFileSync(
    metaPath,
    JSON.stringify({
      activationRequestIdentity: `sha256:${tupleSha}`,
      candidateManifestSha256: manifestSha,
      controlToken: "c".repeat(48),
      serviceToken: "s".repeat(48),
      releaseTupleSha256: tupleSha,
      trafficGeneration: 3,
    }),
    { mode: 0o600 },
  );

  let active = true;
  let postCount = 0;
  let servedManifest = manifestSha;
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/internal/v1/journey/readiness/active") {
      if (!active) {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ready: false }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          instanceId: "backend",
          bundleId: "bundle-1",
          bundleReleaseSequence: 198,
          generation: 1,
          trafficGeneration: 3,
          servingReady: true,
          routeBundleManifestSha256: servedManifest,
          releaseTupleSha256: tupleSha,
          freshUntil: "2027-01-01T00:00:00Z",
        }),
      );
      return;
    }
    if (req.method === "POST" && req.url === "/internal/v1/journey/activation") {
      postCount += 1;
      active = true;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ servingReady: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. 이미 자동 활성화된 파드: POST 호출 없이 active readiness 신원 검증 통과.
    const autoRes = await execFileAsync("python3", [helperPath, "activate-journey", baseUrl, metaPath], { encoding: "utf8" });
    assert.equal(postCount, 0);
    assert.equal(JSON.parse(autoRes.stdout).servingReady, true);

    // 2. 아직 미활성 파드(503): POST 활성화 후 active readiness 검증 통과.
    active = false;
    const manualRes = await execFileAsync("python3", [helperPath, "activate-journey", baseUrl, metaPath], { encoding: "utf8" });
    assert.equal(postCount, 1);
    assert.equal(JSON.parse(manualRes.stdout).servingReady, true);

    // 3. 다른 번들 SHA가 활성화돼 있으면 Fail-Closed 실패.
    servedManifest = "f".repeat(64);
    await assert.rejects(
      execFileAsync("python3", [helperPath, "activate-journey", baseUrl, metaPath], { encoding: "utf8" }),
      /identity mismatch/,
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("inject-defaults는 백엔드가 기동을 거부하는 폐기 관리자 키를 배포 env에서 제거한다", () => {
  const dir = mkdtempSync(join(tmpdir(), "k8s-legacy-env-"));
  try {
    const envPath = join(dir, "deployment.env");
    writeFileSync(envPath, [
      "EASYSUBWAY_ROUTE_V2_PLAY_INTEGRITY_CERTIFICATE_SHA256=" + "c".repeat(43),
      "EASYSUBWAY_ADMIN_PLATFORM_FLAGS_RBAC_ENFORCEMENT=false",
      "EASYSUBWAY_ADMIN_BREAK_GLASS_PASSWORD=unit-only",
      "KEEP_ME=1",
      "",
    ].join("\n"), { mode: 0o600 });
    const run = spawnSync("python3", [helperPath, "inject-defaults", envPath], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const text = readFileSync(envPath, "utf8");
    assert.doesNotMatch(text, /EASYSUBWAY_ADMIN_PLATFORM_FLAGS_RBAC_ENFORCEMENT|EASYSUBWAY_ADMIN_BREAK_GLASS_PASSWORD/);
    assert.match(text, /^KEEP_ME=1$/m);
    const guard = readFileSync(new URL("backend/src/main/java/com/easysubway/admin/transition/AdminPlatformTransitionLegacyConfigurationGuard.java", root), "utf8");
    for (const key of guard.match(/"EASYSUBWAY_ADMIN_[A-Z_]+"/g)) {
      assert.ok(readFileSync(helperPath, "utf8").includes(key), `${key} must be stripped by the helper`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("부트스트랩 스크립트는 기존 local-path object-storage-data PV 소유권을 1000:1000으로 전환·검증하고 경로 탈출·API 오류를 Fail-Closed로 거부한다", () => {
  const script = read("tools/platform/bootstrap-homeserver-k3s.sh");
  const resolveFn = script.match(/resolve_object_storage_pv_path\(\) \{[\s\S]*?\n\}/);
  const migrateFn = script.match(/migrate_object_storage_pv_ownership\(\) \{[\s\S]*?\n\}/);
  const verifyFn = script.match(/verify_object_storage_pv_ownership\(\) \{[\s\S]*?\n\}/);
  assert.ok(resolveFn && migrateFn && verifyFn, "object-storage PV ownership helpers missing");
  assert.match(script, /migrate_object_storage_pv_ownership/);
  assert.match(script, /verify_object_storage_pv_ownership/);

  const dir = mkdtempSync(join(tmpdir(), "k3s-pv-owner-"));
  try {
    const storageRoot = join(dir, "storage");
    const releasedPvDir = join(storageRoot, "pvc-0001_released");
    const pvDir = join(storageRoot, "pvc-9999_easysubway_object-storage-data");
    const nestedDir = join(storageRoot, "subdir", "nested");
    const siblingDir = join(dir, "storage-evil", "pvc-evil");
    const outsideDir = join(dir, "outside");
    const linkInStorage = join(storageRoot, "pvc-symlink");
    mkdirSync(join(releasedPvDir, ".minio.sys"), { recursive: true });
    mkdirSync(join(pvDir, ".minio.sys"), { recursive: true });
    writeFileSync(join(pvDir, ".minio.sys", "format.json"), "{}");
    mkdirSync(nestedDir, { recursive: true });
    mkdirSync(siblingDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    symlinkSync(pvDir, linkInStorage);

    const k3sStub = join(dir, "k3s");
    writeFileSync(
      k3sStub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        'if [[ "$*" == *"get pvc object-storage-data"* ]]; then',
        '  if [[ "${STUB_FAIL_PVC:-0}" == "1" ]]; then echo "pvc api error" >&2; exit 1; fi',
        '  printf "%s" "${STUB_PVC_VOL:-}"',
        "  exit 0",
        "fi",
        'if [[ "$*" == *"get pv "* ]]; then',
        '  if [[ "${STUB_FAIL_PV:-0}" == "1" ]]; then echo "pv api error" >&2; exit 1; fi',
        '  if [[ "$*" == *"pvc-9999"* ]]; then printf "%b" "${STUB_PV_PATHS:-}"; exit 0; fi',
        '  if [[ "$*" == *"pvc-0001"* ]]; then printf "%s\\t" "${STUB_RELEASED_PATH:-}"; exit 0; fi',
        '  printf "%b" "${STUB_PV_PATHS:-}"',
        "  exit 0",
        "fi",
        "exit 1",
        "",
      ].join("\n"),
    );
    chmodSync(k3sStub, 0o755);

    const runHelper = (fnCall, env = {}) => {
      const harness = [
        "set -Eeuo pipefail",
        'NAMESPACE="easysubway"',
        `K3S_BINARY=${JSON.stringify(k3sStub)}`,
        `K3S_LOCAL_STORAGE_ROOT=${JSON.stringify(storageRoot)}`,
        'chown() { printf "CHOWN:%s\\n" "$*"; }',
        'stat() { if [[ "${1:-}" == "-c" && "${2:-}" == "%u:%g" ]]; then if [[ "${3:-}" == "${STUB_BAD_ENTRY:-}" && -n "${STUB_BAD_ENTRY:-}" ]]; then printf "0:0\\n"; else printf "%s\\n" "${STUB_STAT_OWNER:-1000:1000}"; fi; else command stat "$@"; fi; }',
        'find() { if [[ -n "${STUB_BAD_ENTRY:-}" ]]; then printf "%s\\n" "${STUB_BAD_ENTRY}"; fi; }',
        resolveFn[0],
        migrateFn[0],
        verifyFn[0],
        fnCall,
      ].join("\n");
      return spawnSync("bash", ["-c", harness], {
        encoding: "utf8",
        env: { ...process.env, ...env },
      });
    };

    // 1. PVC 미존재 또는 미바인딩 시 no-op 통과
    const noPvc = runHelper("migrate_object_storage_pv_ownership && verify_object_storage_pv_ownership", {
      STUB_PVC_VOL: "",
    });
    assert.equal(noPvc.status, 0, noPvc.stderr);
    assert.equal(noPvc.stdout.trim(), "");

    // 2. Released PV가 공존해도 PVC에 바인딩된 PV만 소유권 전환(chown -RhP) + 전체 트리 검증 통과
    const valid = runHelper("migrate_object_storage_pv_ownership && verify_object_storage_pv_ownership", {
      STUB_PVC_VOL: "pvc-9999",
      STUB_PV_PATHS: `${pvDir}\\t`,
      STUB_RELEASED_PATH: releasedPvDir,
      STUB_STAT_OWNER: "1000:1000",
    });
    assert.equal(valid.status, 0, valid.stderr);
    assert.match(valid.stdout, /CHOWN:-RhP -- 1000:1000 .*pvc-9999_easysubway_object-storage-data/);
    assert.doesNotMatch(valid.stdout, /pvc-0001_released/);

    // 3. kubectl API 오류 시 침묵 통과하지 않고 Fail-Closed 실패
    const pvcApiFail = runHelper("migrate_object_storage_pv_ownership", { STUB_FAIL_PVC: "1" });
    assert.notEqual(pvcApiFail.status, 0);
    assert.match(pvcApiFail.stderr, /E_K3S_OBJECT_STORAGE_PV_LOOKUP/);

    const pvApiFail = runHelper("verify_object_storage_pv_ownership", { STUB_PVC_VOL: "pvc-9999", STUB_FAIL_PV: "1" });
    assert.notEqual(pvApiFail.status, 0);
    assert.match(pvApiFail.stderr, /E_K3S_OBJECT_STORAGE_PV_LOOKUP/);

    // 4. 최상위 디렉터리 또는 하위 파일(.minio.sys/format.json)이 0:0이면 VERIFY가 Fail-Closed 실패
    const wrongRootOwner = runHelper("verify_object_storage_pv_ownership", {
      STUB_PVC_VOL: "pvc-9999",
      STUB_PV_PATHS: `${pvDir}\\t`,
      STUB_STAT_OWNER: "0:0",
    });
    assert.notEqual(wrongRootOwner.status, 0);
    assert.match(wrongRootOwner.stderr, /E_K3S_OBJECT_STORAGE_PV_OWNER/);

    const wrongDeepOwner = runHelper("verify_object_storage_pv_ownership", {
      STUB_PVC_VOL: "pvc-9999",
      STUB_PV_PATHS: `${pvDir}\\t`,
      STUB_STAT_OWNER: "1000:1000",
      STUB_BAD_ENTRY: join(pvDir, ".minio.sys", "format.json"),
    });
    assert.notEqual(wrongDeepOwner.status, 0);
    assert.match(wrongDeepOwner.stderr, /E_K3S_OBJECT_STORAGE_PV_OWNER.*format\.json=0:0/);

    // 5. 비정상 PV 이름·심볼릭 링크(후행 슬래시 포함)·중첩 경로·루트 자체·상위 탈출·접두사 유사 경로 모두 Fail-Closed 거부
    const badPvName = runHelper("migrate_object_storage_pv_ownership", {
      STUB_PVC_VOL: "--all",
    });
    assert.notEqual(badPvName.status, 0);
    assert.match(badPvName.stderr, /E_K3S_OBJECT_STORAGE_PV_PATH/);

    for (const badPath of [
      linkInStorage,
      `${linkInStorage}/`,
      nestedDir,
      storageRoot,
      `${storageRoot}/../outside`,
      siblingDir,
      outsideDir,
    ]) {
      const bad = runHelper("migrate_object_storage_pv_ownership", {
        STUB_PVC_VOL: "pvc-9999",
        STUB_PV_PATHS: `${badPath}\\t`,
      });
      assert.notEqual(bad.status, 0, `expected failure for ${badPath}`);
      assert.match(bad.stderr, /E_K3S_OBJECT_STORAGE_PV_PATH/, badPath);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("dump_workload_diagnostics는 ReplicaSet 조건·CrashLoopBackOff lastState·이전/현재 로그를 모두 출력한다", () => {
  const script = read("tools/deploy/homeserver-k8s-deploy.sh");
  const dumpFn = script.match(/dump_workload_diagnostics\(\) \{[\s\S]*?\n\}/);
  assert.ok(dumpFn, "dump_workload_diagnostics missing");

  const dir = mkdtempSync(join(tmpdir(), "k3s-dump-diag-"));
  try {
    const traceWithPod = join(dir, "trace-with-pod.log");
    const traceZeroPod = join(dir, "trace-zero-pod.log");
    const harness = [
      "set -Eeuo pipefail",
      'kc() {',
      '  printf "KC:%s\\n" "$*" >> "${KC_TRACE_FILE}"',
      '  if [[ "$1" == "get" && "$2" == "pods" && "$*" == *"metadata.name"* && "$*" != *"phase="* ]]; then',
      '    printf "%b" "${STUB_PODS:-}"',
      '    return 0',
      '  fi',
      '  if [[ "$1" == "logs" && "$*" == *"--previous"* ]]; then',
      '    printf "previous-crash-log\\n"',
      '    return 0',
      '  fi',
      '  if [[ "$1" == "logs" ]]; then',
      '    printf "current-container-log\\n"',
      '    return 0',
      '  fi',
      '  return 0',
      '}',
      dumpFn[0],
      'dump_workload_diagnostics object-storage',
    ].join("\n");

    const withPod = spawnSync("bash", ["-c", harness], {
      encoding: "utf8",
      env: { ...process.env, STUB_PODS: "object-storage-pod-1\\n", KC_TRACE_FILE: traceWithPod },
    });
    assert.equal(withPod.status, 0, withPod.stderr);
    const trace1 = readFileSync(traceWithPod, "utf8");
    assert.match(trace1, /KC:get deployments,statefulsets,replicasets -l app\.kubernetes\.io\/name=object-storage -o wide/);
    assert.match(trace1, /KC:get replicasets -l app\.kubernetes\.io\/name=object-storage -o jsonpath=.*status\.conditions/);
    assert.match(trace1, /lastState\.terminated\.reason.*lastState\.terminated\.exitCode/);
    assert.match(trace1, /KC:get events --field-selector involvedObject\.name=object-storage/);
    assert.match(trace1, /KC:get events --field-selector involvedObject\.kind=Pod,involvedObject\.name=object-storage-pod-1/);
    assert.match(trace1, /KC:logs object-storage-pod-1 --all-containers --prefix=true --tail=80 --previous/);
    assert.match(trace1, /KC:logs object-storage-pod-1 --all-containers --prefix=true --tail=80$/m);
    assert.match(withPod.stderr, /previous-crash-log/);
    assert.match(withPod.stderr, /current-container-log/);

    // 파드가 0개여도 ReplicaSet 조건과 워크로드 이벤트를 덤프한다(PSS 거부 등).
    const zeroPod = spawnSync("bash", ["-c", harness], {
      encoding: "utf8",
      env: { ...process.env, STUB_PODS: "", KC_TRACE_FILE: traceZeroPod },
    });
    assert.equal(zeroPod.status, 0, zeroPod.stderr);
    const trace2 = readFileSync(traceZeroPod, "utf8");
    assert.match(trace2, /KC:get replicasets -l app\.kubernetes\.io\/name=object-storage -o jsonpath=.*status\.conditions/);
    assert.match(trace2, /KC:get events --field-selector involvedObject\.name=object-storage/);
    assert.doesNotMatch(trace2, /KC:logs /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("postgres-backup CronJob은 pg_dump 전에 pg_isready 유한 대기·재시도로 일시 연결 거부를 흡수하고 소진 시 Fail-Closed로 종료한다", () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  const scriptMatch = backupManifest.match(
    /name: postgres-backup[\s\S]*?- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/,
  );
  assert.ok(scriptMatch, "postgres-backup inline shell script missing");
  const script = scriptMatch[1].replace(/^                  /gm, "");
  assert.match(script, /export PGCONNECT_TIMEOUT=10/);
  assert.match(script, /pg_isready/);
  assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0, "postgres-backup script syntax must be POSIX sh valid");

  const dir = mkdtempSync(join(tmpdir(), "k3s-pg-backup-wait-"));
  try {
    const backupsDir = join(dir, "backups");
    const metricsDir = join(dir, "backup-metrics");
    const binDir = join(dir, "bin");
    const countFile = join(dir, "isready.count");
    const sleepCountFile = join(dir, "sleep.count");
    const dumpMarker = join(dir, "pg_dump.called");
    mkdirSync(backupsDir, { recursive: true });
    mkdirSync(metricsDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    writeFileSync(
      join(binDir, "pg_isready"),
      [
        "#!/bin/sh",
        'n=0; [ -f "${ISREADY_COUNT_FILE}" ] && n="$(cat "${ISREADY_COUNT_FILE}")"',
        'n=$((n + 1)); printf "%s" "$n" > "${ISREADY_COUNT_FILE}"',
        'if [ "$n" -ge "${ISREADY_SUCCEED_ON}" ]; then echo "postgres:5432 - accepting connections"; exit 0; fi',
        'echo "postgres:5432 - no response" >&2',
        "exit 2",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(binDir, "pg_dump"),
      [
        "#!/bin/sh",
        'printf "called" > "${PG_DUMP_MARKER}"',
        'printf "PGDMP-stub-payload\\n"',
        "",
      ].join("\n"),
    );
    writeFileSync(join(binDir, "pg_restore"), "#!/bin/sh\nexit 0\n");
    writeFileSync(join(binDir, "sha256sum"), "#!/bin/sh\necho \"0000000000000000000000000000000000000000000000000000000000000000  $1\"\n");
    writeFileSync(
      join(binDir, "sleep"),
      [
        "#!/bin/sh",
        'n=0; [ -f "${SLEEP_COUNT_FILE}" ] && n="$(cat "${SLEEP_COUNT_FILE}")"',
        'n=$((n + 1)); printf "%s" "$n" > "${SLEEP_COUNT_FILE}"',
        "exit 0",
        "",
      ].join("\n"),
    );
    for (const tool of ["pg_isready", "pg_dump", "pg_restore", "sha256sum", "sleep"]) {
      chmodSync(join(binDir, tool), 0o755);
    }

    const localizedScript = script.replaceAll("/backups", backupsDir).replaceAll("/backup-metrics", metricsDir);
    const baseEnv = {
      PATH: `${binDir}:/usr/bin:/bin`,
      PGHOST: "postgres",
      PGPORT: "5432",
      POSTGRES_USER: "easysubway",
      POSTGRES_DB: "easysubway",
      POSTGRES_PASSWORD: "super-secret-pg-password",
      ISREADY_COUNT_FILE: countFile,
      SLEEP_COUNT_FILE: sleepCountFile,
      PG_DUMP_MARKER: dumpMarker,
    };

    // 1. 최초 2회 Connection refused 후 3회차 성공 시 정상 백업 완료(2회 대기·3회 프로브)
    const recovered = spawnSync("sh", ["-euo", "pipefail", "-c", localizedScript], {
      encoding: "utf8",
      env: { ...baseEnv, ISREADY_SUCCEED_ON: "3" },
    });
    assert.equal(recovered.status, 0, recovered.stderr);
    assert.equal(readFileSync(countFile, "utf8"), "3");
    assert.equal(readFileSync(sleepCountFile, "utf8"), "2");
    assert.equal(existsSync(dumpMarker), true);
    assert.match(recovered.stderr, /attempt 1\/12\): postgres:5432 - no response/);
    assert.match(recovered.stdout, /k3s postgres backup complete:/);
    assert.doesNotMatch(`${recovered.stdout}\n${recovered.stderr}`, /super-secret-pg-password/);
    const pgHeartbeatPath = join(metricsDir, "postgres-backup.prom");
    const pgHeartbeat = readFileSync(pgHeartbeatPath, "utf8");
    assert.match(pgHeartbeat, /easysubway_backup_last_success_timestamp_seconds\{target="postgres"\} \d+/);
    assert.equal(statSync(pgHeartbeatPath).mode & 0o777, 0o644);

    // 2. 12회 모두 실패 시 13회차 프로브나 12회차 후속 sleep 없이 직전 진단과 함께 Fail-Closed 종료(비밀번호 미노출)
    rmSync(countFile, { force: true });
    rmSync(sleepCountFile, { force: true });
    rmSync(dumpMarker, { force: true });
    rmSync(pgHeartbeatPath, { force: true });
    const exhausted = spawnSync("sh", ["-euo", "pipefail", "-c", localizedScript], {
      encoding: "utf8",
      env: { ...baseEnv, ISREADY_SUCCEED_ON: "13" },
    });
    assert.notEqual(exhausted.status, 0);
    assert.equal(readFileSync(countFile, "utf8"), "12");
    assert.equal(readFileSync(sleepCountFile, "utf8"), "11");
    assert.equal(existsSync(dumpMarker), false);
    assert.equal(existsSync(pgHeartbeatPath), false);
    assert.match(exhausted.stderr, /not ready after 12 attempts: postgres:5432 - no response/);
    assert.doesNotMatch(exhausted.stderr, /accepting connections/);
    assert.doesNotMatch(`${exhausted.stdout}\n${exhausted.stderr}`, /super-secret-pg-password/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("구 루트 systemd SA 토큰 로테이션 유닛을 폐기하고 부트스트랩은 단일 동적 Secret·잠금 순서·자산 디렉터리 가드를 강제한다", () => {
  assert.equal(existsSync(fileURLToPath(new URL(`${K8S}/easysubway-k3s-token-rotate@.service`, root))), false);
  assert.equal(existsSync(fileURLToPath(new URL(`${K8S}/easysubway-k3s-token-rotate@.timer`, root))), false);
  const bootstrap = read("tools/platform/bootstrap-homeserver-k3s.sh");
  assert.equal(bootstrap.includes("E_K3S_ROTATE_TIMER_DISABLED"), false);
  assert.equal(bootstrap.includes("E_K3S_ROTATE_TIMER_INACTIVE"), false);
  assert.equal(bootstrap.includes("K3S_ROTATE_SERVICE"), false);
  assert.equal(bootstrap.includes("K3S_ROTATE_TIMER"), false);
  assert.match(bootstrap, /systemctl disable --now "easysubway-k3s-token-rotate@\$\{target_user\}\.timer"/);
  assert.match(bootstrap, /K3S_INSTALLED_BOOTSTRAP="\/usr\/local\/sbin\/easysubway-k3s-bootstrap"/);
  assert.match(bootstrap, /K3S_ROOT_ASSET_DIR="\/etc\/easysubway\/k3s"/);
  assert.match(bootstrap, /E_K3S_ASSET_DIR/);
  assert.match(bootstrap, /E_K3S_ASSET_DIR_INSTALL_FORBIDDEN/);
  assert.match(bootstrap, /E_K3S_DEPLOY_LOCKED/);
  assert.match(bootstrap, /E_K3S_ROTATE_LOCKED/);
  assert.match(bootstrap, /acquire_rotation_locks\(\)/);
  assert.match(bootstrap, /create_dynamic_sa_secret\(\)/);
  assert.match(bootstrap, /find_active_sa_secret\(\)/);
  assert.match(bootstrap, /delete_stale_sa_secrets\(\)/);

  // acquire_rotation_locks · find_active_sa_secret · delete_stale_sa_secrets를 실제로 실행해 잠금 순서와 동적 Secret 필터를 검증한다.
  const lockFn = bootstrap.match(/acquire_rotation_locks\(\) \{[\s\S]*?\n\}/);
  const findFn = bootstrap.match(/find_active_sa_secret\(\) \{[\s\S]*?\n\}/);
  const delFn = bootstrap.match(/delete_stale_sa_secrets\(\) \{[\s\S]*?\n\}/);
  assert.ok(lockFn && findFn && delFn, "bootstrap rotation helper functions missing");
  const rotDir = mkdtempSync(join(tmpdir(), "k3s-bootstrap-rot-"));
  try {
    const fakeBin = join(rotDir, "bin");
    const kubeDir = join(rotDir, ".kube");
    const targetKc = join(kubeDir, "easysubway.yaml");
    const deployLock = join(rotDir, "deploy.lock");
    const flockLog = join(rotDir, "flock.log");
    const k3sLog = join(rotDir, "k3s.log");
    mkdirSync(fakeBin, { recursive: true });
    writeFileSync(deployLock, "", { mode: 0o600 });
    writeFileSync(
      join(fakeBin, "flock"),
      [
        "#!/usr/bin/env bash",
        `printf '%s\\n' "$*" >> ${JSON.stringify(flockLog)}`,
        'fd="${!#}"',
        'if [[ "${STUB_FAIL_DEPLOY_LOCK:-0}" == "1" && "${fd}" == "8" ]]; then exit 1; fi',
        'if [[ "${STUB_FAIL_ROTATE_LOCK:-0}" == "1" && "${fd}" == "9" ]]; then exit 1; fi',
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const k3sStub = join(rotDir, "k3s");
    writeFileSync(
      k3sStub,
      [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        `printf '%s\\n' "$*" >> ${JSON.stringify(k3sLog)}`,
        'if [[ "$*" == *"get secrets"* ]]; then',
        '  printf "homeserver-deployer-token-20261101-111111\\tkubernetes.io/service-account-token\\thomeserver-deployer\\tAAA\\n"',
        '  printf "homeserver-deployer-token-20261214-222222\\tkubernetes.io/service-account-token\\thomeserver-deployer\\tBBB\\n"',
        '  printf "homeserver-deployer-token-no-sa\\tkubernetes.io/service-account-token\\tother-sa\\tCCC\\n"',
        '  printf "backend-env-abcdef123456\\tOpaque\\t\\tDDD\\n"',
        "  exit 0",
        "fi",
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    chmodSync(k3sStub, 0o755);

    const runLockHarness = (envOverride) =>
      spawnSync(
        "bash",
        [
          "-Eeuo",
          "pipefail",
          "-c",
          [
            `PATH=${JSON.stringify(`${fakeBin}:${process.env.PATH}`)}`,
            `KUBECONFIG_TARGET=${JSON.stringify(targetKc)}`,
            `DEPLOY_LOCK_FILE=${JSON.stringify(deployLock)}`,
            `K3S_BINARY=${JSON.stringify(k3sStub)}`,
            'NAMESPACE="easysubway"',
            'target_user="$(id -un)"',
            'install() { local args=(); while (($#)); do if [[ "$1" == "-o" || "$1" == "-g" ]]; then shift 2; else args+=("$1"); shift; fi; done; command install "${args[@]}"; }',
            'chown() { :; }',
            lockFn[0],
            findFn[0],
            delFn[0],
            "acquire_rotation_locks",
            'printf "ACTIVE=%s\\n" "$(find_active_sa_secret)"',
            'delete_stale_sa_secrets "homeserver-deployer-token-20261214-222222"',
          ].join("\n"),
        ],
        { encoding: "utf8", env: { ...process.env, ...envOverride } },
      );

    const okLock = runLockHarness({});
    assert.equal(okLock.status, 0, okLock.stderr);
    assert.match(okLock.stdout, /^ACTIVE=homeserver-deployer-token-20261101-111111$/m);
    const flockOrder = readFileSync(flockLog, "utf8").trim().split("\n");
    assert.match(flockOrder[0], /\b8$/);
    assert.match(flockOrder[1], /\b9$/);
    const k3sCalls = readFileSync(k3sLog, "utf8");
    assert.match(k3sCalls, /delete secret homeserver-deployer-token-20261101-111111/);
    assert.doesNotMatch(k3sCalls, /delete secret homeserver-deployer-token-20261214-222222/);
    assert.doesNotMatch(k3sCalls, /delete secret homeserver-deployer-token-no-sa/);
    assert.doesNotMatch(k3sCalls, /delete secret backend-env-abcdef123456/);

    const depFail = runLockHarness({ STUB_FAIL_DEPLOY_LOCK: "1" });
    assert.notEqual(depFail.status, 0);
    assert.match(depFail.stderr, /E_K3S_DEPLOY_LOCKED/);

    const rotFail = runLockHarness({ STUB_FAIL_ROTATE_LOCK: "1" });
    assert.notEqual(rotFail.status, 0);
    assert.match(rotFail.stderr, /E_K3S_ROTATE_LOCKED/);
  } finally {
    rmSync(rotDir, { recursive: true, force: true });
  }

  // EASYSUBWAY_K3S_ASSET_DIR 가드를 실제로 실행해 INSTALL 금지·경로 불일치·심볼릭 링크·비루트 소유 거부를 검증한다.
  const assetGuardMatch = bootstrap.match(/if \[\[ -n "\$\{EASYSUBWAY_K3S_ASSET_DIR:-\}" \]\]; then[\s\S]*?\nfi/);
  assert.ok(assetGuardMatch, "EASYSUBWAY_K3S_ASSET_DIR guard block missing");
  const dir = mkdtempSync(join(tmpdir(), "k3s-asset-guard-"));
  try {
    const validDir = join(dir, "etc-k3s");
    const linkDir = join(dir, "link-k3s");
    mkdirSync(validDir, { recursive: true });
    symlinkSync(validDir, linkDir);
    const runGuard = (env) =>
      spawnSync(
        "bash",
        [
          "-Eeuo",
          "pipefail",
          "-c",
          [
            'stat() { if [[ "${1:-}" == "-c" && "${2:-}" == "%u" ]]; then printf "%s\\n" "${STUB_UID:-0}"; else command stat "$@"; fi; }',
            assetGuardMatch[0],
            'printf "RBAC=%s\\n" "${K3S_RBAC:-}"',
          ].join("\n"),
        ],
        { encoding: "utf8", env: { PATH: process.env.PATH, ...env } },
      );

    const ok = runGuard({ mode: "ROTATE", K3S_ROOT_ASSET_DIR: validDir, EASYSUBWAY_K3S_ASSET_DIR: validDir, STUB_UID: "0" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, new RegExp(`RBAC=${validDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/00-namespace-rbac\\.yaml`));

    const installBlocked = runGuard({ mode: "INSTALL", K3S_ROOT_ASSET_DIR: validDir, EASYSUBWAY_K3S_ASSET_DIR: validDir, STUB_UID: "0" });
    assert.equal(installBlocked.status, 2);
    assert.match(installBlocked.stderr, /E_K3S_ASSET_DIR_INSTALL_FORBIDDEN/);

    const wrongPath = runGuard({ mode: "ROTATE", K3S_ROOT_ASSET_DIR: validDir, EASYSUBWAY_K3S_ASSET_DIR: dir, STUB_UID: "0" });
    assert.equal(wrongPath.status, 2);
    assert.match(wrongPath.stderr, /E_K3S_ASSET_DIR invalid/);

    const symlinkBlocked = runGuard({ mode: "ROTATE", K3S_ROOT_ASSET_DIR: linkDir, EASYSUBWAY_K3S_ASSET_DIR: linkDir, STUB_UID: "0" });
    assert.equal(symlinkBlocked.status, 2);
    assert.match(symlinkBlocked.stderr, /E_K3S_ASSET_DIR invalid/);

    const nonRootBlocked = runGuard({ mode: "ROTATE", K3S_ROOT_ASSET_DIR: validDir, EASYSUBWAY_K3S_ASSET_DIR: validDir, STUB_UID: "1000" });
    assert.equal(nonRootBlocked.status, 2);
    assert.match(nonRootBlocked.stderr, /E_K3S_ASSET_DIR invalid/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("k3s 관측성 전용 배포 스크립트는 입력 검증·단독 잠금·6종 롤아웃·라이브 Prometheus 검증 영수증을 강제한다", () => {
  const scriptPath = fileURLToPath(new URL("tools/deploy/homeserver-k8s-observability-deploy.sh", root));
  assert.equal(spawnSync("bash", ["-n", scriptPath]).status, 0);
  const script = read("tools/deploy/homeserver-k8s-observability-deploy.sh");
  assert.match(script, /flock -n 9/);
  assert.match(script, /--address 127\.0\.0\.1/);
  assert.match(script, /\/-\/ready/);
  assert.match(script, /\/api\/v1\/status\/config/);
  assert.match(script, /\/api\/v1\/rules/);
  assert.match(script, /HOMESERVER_K3S_OBSERVABILITY_DEPLOY_RECEIPT_V1/);
  assert.match(script, /prometheus\.yml" "\$\{K8S_DIR\}\/alerts\.yml" \| awk '\{print \$1\}' \| sha256sum \| awk '\{print \$1\}'/);
  assert.match(read("tools/deploy/homeserver-k8s-deploy.sh"), /prometheus\.yml" "\$\{K8S_DIR\}\/alerts\.yml" \| awk '\{print \$1\}' \| sha256sum \| awk '\{print \$1\}'/);

  // 잘못된 DEPLOY_SHA와 경로 순회 HOME_APP_DIR은 Fail-Closed(exit 2)로 거부한다.
  const badSha = spawnSync("bash", [scriptPath], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME_APP_DIR: "/tmp/easysubway-test", DEPLOY_SHA: "not-a-sha" },
  });
  assert.equal(badSha.status, 2);
  assert.match(badSha.stderr, /invalid DEPLOY_SHA/);

  const badDir = spawnSync("bash", [scriptPath], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME_APP_DIR: "/tmp/../etc", DEPLOY_SHA: "a".repeat(40) },
  });
  assert.equal(badDir.status, 2);
  assert.match(badDir.stderr, /invalid HOME_APP_DIR/);

  // Alertmanager 수신자 검사는 단일 공유 헬퍼(tools/deploy/lib/inspect-alertmanager-receiver.py)로 중복 제거되어 있어야 하며
  // 두 배포 스크립트 모두 K8s Secret(EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET / alertmanager-receiver-config)·호스트 오버라이드·강제 옵션을 지원한다.
  const deployScript = read("tools/deploy/homeserver-k8s-deploy.sh");
  const inspectorPyPath = fileURLToPath(new URL("tools/deploy/lib/inspect-alertmanager-receiver.py", root));
  assert.equal(existsSync(inspectorPyPath), true, "shared inspect-alertmanager-receiver.py helper must exist");
  for (const [label, text] of [["observability", script], ["deploy", deployScript]]) {
    assert.match(text, /tools\/deploy\/lib\/inspect-alertmanager-receiver\.py/, `${label} must invoke shared inspector helper`);
    assert.doesNotMatch(text, /def non_empty_flow_list/, `${label} must not duplicate inline Alertmanager YAML parser`);
    assert.match(text, /HOME_APP_DIR\}\/alertmanager\.yml/, label);
    assert.match(text, /EASYSUBWAY_ALERTMANAGER_RECEIVER_SECRET/, label);
    assert.match(text, /alertmanager-receiver-config/, label);
    assert.match(text, /EASYSUBWAY_REQUIRE_ALERTMANAGER_RECEIVER/, label);
    assert.match(text, /grafana-dashboards-provider/, label);
    assert.match(text, /grafana-dashboards-json/, label);
  }

  const amDir = mkdtempSync(join(tmpdir(), "k3s-am-check-"));
  try {
    const assertBoth = (cfgPath, expected, label) => {
      const res = spawnSync("python3", [inspectorPyPath, cfgPath], { encoding: "utf8" });
      assert.equal(res.status, 0, `${label}: ${res.stderr}`);
      assert.equal(res.stdout.trim(), expected, label);
    };

    // 저장소 기본 alertmanager.local.yml은 operations-null 단독이라 null_only로 분류된다.
    assertBoth(fileURLToPath(new URL("infra/alertmanager/alertmanager.local.yml", root)), "null_only", "local-default");

    const fixtures = [
      ["empty.yml", "null_only", [
        "route:",
        "  receiver: ops",
        "receivers:",
        "  - name: ops",
        "    # slack_configs:",
        "    email_configs: []",
      ]],
      ["empty-flow-obj.yml", "null_only", [
        "route:",
        "  receiver: ops",
        "receivers:",
        "  - name: ops",
        "    email_configs: [{}]",
      ]],
      ["root-null.yml", "null_only", [
        "route:",
        "  receiver: operations-null",
        "  routes:",
        "    - receiver: ops-slack",
        "receivers:",
        "  - name: operations-null",
        "  - name: ops-slack",
        "    slack_configs:",
        "      - api_url: https://hooks.example.test/services/unit",
      ]],
      ["multiline-dash-root-null.yml", "null_only", [
        "route:",
        "  receiver: operations-null",
        "receivers:",
        "  - name: operations-null",
        "  -",
        "    name: ops-slack",
        "    slack_configs:",
        "      - api_url: https://hooks.example.test/services/unit",
      ]],
      ["real.yml", "configured", [
        "route:",
        "  receiver: operations-email",
        "  routes:",
        "    - receiver: null",
        "      matchers:",
        "        - alertname = InfoInhibitor",
        "receivers:",
        "  - name: operations-email",
        "    email_configs:",
        "      - to: ops@example.test",
        "  - name: null",
      ]],
      ["route-receiver-after-routes.yml", "configured", [
        "route:",
        "  group_by: ['alertname']",
        "  routes:",
        "  - receiver: null",
        "    matchers:",
        "    - alertname = InfoInhibitor",
        "  receiver: operations-slack",
        "receivers:",
        "- name: operations-slack",
        "  slack_configs:",
        "  - api_url: https://hooks.example.test/services/unit",
        "- name: null",
      ]],
      ["configs-before-name.yml", "configured", [
        "route:",
        "  receiver: \"ops#primary\"",
        "receivers:",
        "  - slack_configs:",
        "      - api_url: https://hooks.example.test/services/unit",
        "        channel: \"#ops-alerts\"",
        "    name: \"ops#primary\"",
      ]],
      ["flow-configured.yml", "configured", [
        "route:",
        "  receiver: ops",
        "receivers:",
        "  - name: ops",
        "    slack_configs: [{api_url: https://hooks.example.test/services/unit}]",
      ]],
    ];
    for (const [name, expected, contentLines] of fixtures) {
      const cfgPath = join(amDir, name);
      writeFileSync(cfgPath, `${contentLines.join("\n")}\n`);
      assertBoth(cfgPath, expected, name);
    }
  } finally {
    rmSync(amDir, { recursive: true, force: true });
  }

  // Python Prometheus 라이브 검증 블록을 정상·누락 job·오류 rule 3경우로 직접 실행한다.
  const pyMatch = script.match(/python3 -[\s\S]*?<<'PY'\n([\s\S]*?)\nPY/);
  assert.ok(pyMatch, "prometheus live verification python block missing");
  const dir = mkdtempSync(join(tmpdir(), "k3s-obs-verify-"));
  try {
    const configPath = join(dir, "config.json");
    const rulesPath = join(dir, "rules.json");
    const promYaml = read(`${K8S}/prometheus.yml`);
    writeFileSync(configPath, JSON.stringify({ status: "success", data: { yaml: promYaml } }));
    writeFileSync(rulesPath, JSON.stringify({
      status: "success",
      data: { groups: [{ name: "easysubway-observability", rules: [{ name: "AquilaBackendReadinessProbeFailed", health: "ok" }] }] },
    }));
    const commonArgs = ["-c", pyMatch[1], "b".repeat(40), "1".repeat(64), "2".repeat(64), "3".repeat(64), "4".repeat(64), "5".repeat(64), configPath, rulesPath, "host-override", "configured", "6".repeat(64)];
    const okRun = spawnSync("python3", commonArgs, { encoding: "utf8" });
    assert.equal(okRun.status, 0, okRun.stderr);
    const receipt = JSON.parse(okRun.stdout);
    assert.equal(receipt.schemaVersion, "HOMESERVER_K3S_OBSERVABILITY_DEPLOY_RECEIPT_V1");
    assert.equal(receipt.prometheusVerification.ready, true);
    assert.equal(receipt.prometheusVerification.verifiedJobs.length, 11);
    assert.equal(receipt.digests.grafanaDashboardsSha256, "6".repeat(64));
    assert.deepEqual(receipt.alertmanagerVerification, { configOrigin: "host-override", receiverStatus: "configured" });

    // job 누락 시 실패
    writeFileSync(configPath, JSON.stringify({ status: "success", data: { yaml: "scrape_configs: []\n" } }));
    const missingJob = spawnSync("python3", commonArgs, { encoding: "utf8" });
    assert.notEqual(missingJob.status, 0);
    assert.match(missingJob.stderr, /missing expected jobs/);

    // rule health=err 시 실패
    writeFileSync(configPath, JSON.stringify({ status: "success", data: { yaml: promYaml } }));
    writeFileSync(rulesPath, JSON.stringify({
      status: "success",
      data: { groups: [{ name: "easysubway-observability", rules: [{ name: "BrokenRule", health: "err" }] }] },
    }));
    const errRule = spawnSync("python3", commonArgs, { encoding: "utf8" });
    assert.notEqual(errRule.status, 0);
    assert.match(errRule.stderr, /bad_rules/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("MinIO 백업 CronJob 템플릿은 pvc 모드와 hostpath 모드 볼륨 스펙을 주입해 렌더한다", () => {
  const template = read(`${K8S}/60-backup-cronjobs.yaml`);
  const render = (volumeSpec) => template
    .replaceAll("__MINIO_BACKUP_SUSPEND__", "false")
    .replaceAll("__MINIO_BACKUP_TARGET__", "object-storage-backups")
    .replaceAll("__MINIO_BACKUP_VOLUME_SPEC__: {}", volumeSpec);

  const pvcRendered = render("persistentVolumeClaim: {claimName: object-storage-backups}");
  assert.doesNotMatch(pvcRendered, /__MINIO_BACKUP_(SUSPEND|TARGET|VOLUME_SPEC)__/);
  assert.equal((pvcRendered.match(/suspend: false/g) ?? []).length, 2);
  assert.equal((pvcRendered.match(/persistentVolumeClaim: \{claimName: object-storage-backups\}/g) ?? []).length, 2);
  assert.doesNotMatch(pvcRendered, /hostPath:/);

  const hostpathRendered = render("hostPath: {path: /mnt/backup, type: Directory}");
  assert.doesNotMatch(hostpathRendered, /__MINIO_BACKUP_(SUSPEND|TARGET|VOLUME_SPEC)__/);
  assert.equal((hostpathRendered.match(/suspend: false/g) ?? []).length, 2);
  assert.equal((hostpathRendered.match(/hostPath: \{path: \/mnt\/backup, type: Directory\}/g) ?? []).length, 2);
  assert.doesNotMatch(hostpathRendered, /claimName: object-storage-backups/);

  const inlineScripts = (manifest) => [...manifest.matchAll(/- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/g)].map((m) => m[1]);
  assert.equal(inlineScripts(pvcRendered).length, 4);
  assert.deepEqual(inlineScripts(pvcRendered), inlineScripts(hostpathRendered));
  for (const rendered of [pvcRendered, hostpathRendered]) {
    assert.equal((rendered.match(/MINIO_BACKUP_TARGET, value: "object-storage-backups"/g) ?? []).length, 2);
    assert.match(rendered, /mc mirror --preserve --remove source\/easysubway-datapacks "\$\{backup_dir\}"/);
    assert.match(rendered, /verify_mc_diff source\/easysubway-datapacks "\$\{backup_dir\}" "object storage backup"/);
    assert.match(rendered, /retention_days=30 rpo_hours=24/);
    assert.match(rendered, /schedule: "30 19 \* \* 0"/);
  }
});

test("MinIO 백업 CronJob 스크립트와 Phase 1 통합 테스트 스크립트는 POSIX 구문 검사와 필수 Fail-Closed 검증을 갖춘다", () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  for (const name of ["object-storage-backup", "object-storage-restore-rehearsal"]) {
    const match = backupManifest.match(new RegExp(`name: ${name}[\\s\\S]*?- -c\\n\\s+- \\|\\n([\\s\\S]*?)\\n\\s+resources:`));
    assert.ok(match, `${name} inline shell script missing`);
    const script = match[1].replace(/^                  /gm, "");
    assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0, `${name} script must be POSIX sh valid`);
    assert.match(script, /MINIO_BACKUP_TARGET is required/);
    assert.match(script, /source object storage credentials missing/);
    assert.doesNotMatch(script, /backup credentials missing/);
    assert.match(script, /mc diff /);
    assert.doesNotMatch(script, /mc diff[^\n]*\|\|\s*true/);
    assert.match(script, /diff_rc=0\n\s*diff_output="\$\(mc diff [^\n]+\)" \|\| diff_rc=\$\?/);
    assert.match(script, /if \[ "\$\{diff_rc\}" -ne 0 \]; then/);
    assert.match(script, /exit_code=%s/);
    assert.match(script, /\/backups\/\$\{MINIO_BACKUP_TARGET\}/);
  }
  const backupScript = backupManifest.match(/name: object-storage-backup[\s\S]*?- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/)[1];
  assert.match(backupScript, /mc mirror --preserve --remove/);
  assert.match(backupScript, /test -z "\$\{diff_output\}"/);

  for (const scriptPath of [
    "tools/ops/minio-test-bucket-bootstrap.sh",
    "tools/ops/minio-conditional-put-integration.sh",
  ]) {
    assert.equal(spawnSync("bash", ["-n", fileURLToPath(new URL(scriptPath, root))], { encoding: "utf8" }).status, 0, scriptPath);
  }
  const conditionalPut = read("tools/ops/minio-conditional-put-integration.sh");
  assert.match(conditionalPut, /If-None-Match: \*/);
  assert.match(conditionalPut, /\^2\[0-9\]\[0-9\]\$/);
  assert.match(conditionalPut, /!= "412"/);
  assert.match(conditionalPut, /!= "200"/);
  assert.match(conditionalPut, /actual_sha.*expected_sha|expected_sha.*actual_sha/s);
  assert.match(conditionalPut, /signed_request DELETE/);
  assert.doesNotMatch(conditionalPut, /set -x/);
  const bootstrap = read("tools/ops/minio-test-bucket-bootstrap.sh");
  assert.match(bootstrap, /easysubway-datapacks-test/);
  assert.match(bootstrap, /public_policy=none/);
});

test("MinIO 백업·복구 리허설 스크립트는 mc diff 오류 종료를 빈 출력으로 통과시키지 않고 차이 출력 시 목록을 남긴다", () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  const extractScript = (name) => {
    const match = backupManifest.match(new RegExp(`name: ${name}[\\s\\S]*?- -c\\n\\s+- \\|\\n([\\s\\S]*?)\\n\\s+resources:`));
    assert.ok(match, `${name} inline shell script missing`);
    return match[1].replace(/^                  /gm, "");
  };
  const dir = mkdtempSync(join(tmpdir(), "k3s-minio-diff-fail-"));
  try {
    const binDir = join(dir, "bin");
    const backupsDir = join(dir, "backups");
    const metricsDir = join(dir, "backup-metrics");
    const mcHostLog = join(dir, "mc-host.log");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(metricsDir, { recursive: true });
    mkdirSync(join(backupsDir, "object-storage-backups", "easysubway-datapacks", "catalog"), { recursive: true });
    writeFileSync(
      join(binDir, "mc"),
      [
        "#!/bin/sh",
        `printf '%s\\n' "\${MC_HOST_source:-}" >> ${JSON.stringify(mcHostLog)}`,
        'case "$1" in',
        "  diff)",
        '    if [ -n "${MC_DIFF_STDOUT:-}" ]; then printf "%s\\n" "${MC_DIFF_STDOUT}"; fi',
        '    if [ -n "${MC_DIFF_STDERR:-}" ]; then printf "%s\\n" "${MC_DIFF_STDERR}" >&2; fi',
        '    exit "${MC_DIFF_EXIT:-0}" ;;',
        "  *) exit 0 ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    for (const [name, successMarker, failureMarker] of [
      ["object-storage-backup", "k3s object storage mirror backup complete:", "mc diff failed during object storage backup"],
      ["object-storage-restore-rehearsal", "k3s object storage restore rehearsal passed:", "mc diff failed during restore rehearsal"],
    ]) {
      const script = extractScript(name).replaceAll("/backups", backupsDir).replaceAll("/backup-metrics", metricsDir);
      assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0, name);
      const run = (env = {}) =>
        spawnSync("sh", ["-eu", "-c", script], {
          encoding: "utf8",
          env: {
            PATH: `${binDir}:/usr/bin:/bin`,
            HOME: dir,
            MC_CONFIG_DIR: join(dir, "mc"),
            MINIO_BACKUP_TARGET: "object-storage-backups",
            MINIO_ROOT_USER: "unit-user",
            MINIO_ROOT_PASSWORD: "unit-password@not:secret/pass%1",
            ...env,
          },
        });

      // 1. mc diff exit 0·출력 없음이면 완료 문자열을 출력한다.
      const ok = run();
      assert.equal(ok.status, 0, `${name}: ${ok.stderr}`);
      assert.match(ok.stdout, new RegExp(successMarker));
      assert.match(
        readFileSync(mcHostLog, "utf8"),
        /^http:\/\/unit-user:unit-password@not:secret\/pass%1@object-storage:9000$/m,
        `${name}: MC_HOST_source must pass raw credentials without percent-encoding`,
      );

      // 2. mc diff가 오류로 종료하고 stdout이 비면 체크섬 검증 없이 통과하지 않고 Fail-Closed 종료한다.
      const silentFailure = run({ MC_DIFF_EXIT: "1", MC_DIFF_STDERR: "mc: disk read failure" });
      assert.notEqual(silentFailure.status, 0, name);
      assert.match(silentFailure.stderr, new RegExp(failureMarker));
      assert.match(silentFailure.stderr, /exit_code=1/);
      assert.doesNotMatch(silentFailure.stdout, new RegExp(successMarker));

      // 3. mc diff가 오류로 종료하며 차이 목록을 출력하면 목록을 남기고 실패한다.
      const diffOnFailure = run({ MC_DIFF_EXIT: "1", MC_DIFF_STDOUT: "<object-a>" });
      assert.notEqual(diffOnFailure.status, 0, name);
      assert.match(diffOnFailure.stderr, /<object-a>/);
      assert.doesNotMatch(diffOnFailure.stdout, new RegExp(successMarker));

      // 4. exit 0이어도 차이 출력이 있으면 목록을 남기고 실패한다.
      const diffOnSuccess = run({ MC_DIFF_STDOUT: "<object-b>" });
      assert.notEqual(diffOnSuccess.status, 0, name);
      assert.match(diffOnSuccess.stderr, /<object-b>/);
      assert.doesNotMatch(diffOnSuccess.stdout, new RegExp(successMarker));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("10-data.yaml object-storage postStart 훅은 기동 시 datapack 공개 읽기 정책(candidate-inputs/sha256/* 포함)을 수렴·검증하고 비공개 경로를 닫는다", () => {
  const dataManifest = read(`${K8S}/10-data.yaml`);
  const hookMatch = dataManifest.match(/lifecycle:\n\s+postStart:\n\s+exec:\n\s+command:\n\s+- sh\n\s+- -eu\n\s+- -c\n\s+- \|\n([\s\S]*?)\n\s+securityContext:/);
  assert.ok(hookMatch, "object-storage postStart hook missing in 10-data.yaml");
  const script = hookMatch[1].replace(/^ {20}/gm, "");
  assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0, "postStart script must be POSIX sh valid");

  const dir = mkdtempSync(join(tmpdir(), "k3s-minio-poststart-"));
  try {
    const binDir = join(dir, "bin");
    const tmpDir = join(dir, "tmp");
    const readyCountFile = join(dir, "ready.count");
    const mcLog = join(dir, "mc.log");
    const mcHostLog = join(dir, "mc-host.log");
    const appliedPolicyPath = join(dir, "applied-policy.json");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });

    writeFileSync(
      join(binDir, "sleep"),
      "#!/bin/sh\nexit 0\n",
      { mode: 0o755 },
    );
    writeFileSync(
      join(binDir, "mc"),
      [
        "#!/bin/sh",
        "set -eu",
        `printf '%s\\n' "$*" >> ${JSON.stringify(mcLog)}`,
        `printf '%s\\n' "\${MC_HOST_local:-}" >> ${JSON.stringify(mcHostLog)}`,
        'case "${1:-}" in',
        "  alias)",
        '    echo "mc alias CLI credential args are forbidden" >&2',
        '    exit 99 ;;',
        "  ready)",
        `    n=0; [ -f ${JSON.stringify(readyCountFile)} ] && n="$(cat ${JSON.stringify(readyCountFile)})"`,
        `    n=$((n + 1)); printf '%s' "$n" > ${JSON.stringify(readyCountFile)}`,
        '    if [ "$n" -ge "${MC_READY_ON:-1}" ]; then exit 0; fi',
        "    exit 1 ;;",
        "  mb)",
        "    exit 0 ;;",
        "  anonymous)",
        '    if [ "${2:-}" = "set-json" ]; then',
        `      cp "$3" ${JSON.stringify(appliedPolicyPath)}`,
        "      exit 0",
        "    fi",
        '    if [ "${2:-}" = "get-json" ]; then',
        '      if [ -n "${MC_GET_JSON_OVERRIDE:-}" ]; then printf "%s\\n" "${MC_GET_JSON_OVERRIDE}"; exit 0; fi',
        `      cat ${JSON.stringify(appliedPolicyPath)}`,
        "      exit 0",
        "    fi",
        "    exit 1 ;;",
        "  *) exit 1 ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    const localized = script.replaceAll("/tmp/", `${tmpDir}/`);
    const runHook = (env = {}) =>
      spawnSync("sh", ["-eu", "-c", localized], {
        encoding: "utf8",
        env: {
          PATH: `${binDir}:/usr/bin:/bin`,
          MINIO_ROOT_USER: "homeserver-admin",
          MINIO_ROOT_PASSWORD: "super-secret@minio:pass/word%1",
          ...env,
        },
      });

    // 1. 3회차에 ready가 되면 버킷 생성·정책 적용·읽기 검증을 통과하고 helper 정책과 일치한다.
    const ok = runHook({ MC_READY_ON: "3" });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(readFileSync(readyCountFile, "utf8"), "3");
    assert.doesNotMatch(`${ok.stdout}\n${ok.stderr}`, /super-secret@minio:pass\/word%1/);
    assert.match(
      readFileSync(mcHostLog, "utf8"),
      /^http:\/\/homeserver-admin:super-secret@minio:pass\/word%1@127\.0\.0\.1:9000$/m,
      "postStart MC_HOST_local must pass raw credentials without percent-encoding",
    );
    const appliedPolicy = JSON.parse(readFileSync(appliedPolicyPath, "utf8"));
    const helperPolicyRun = spawnSync(
      "python3",
      [
        "-B",
        "-c",
        `import importlib.util, sys
spec = importlib.util.spec_from_file_location("helper", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
sys.stdout.buffer.write(mod.build_datapack_bucket_policy())`,
        helperPath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(helperPolicyRun.status, 0, helperPolicyRun.stderr);
    assert.deepEqual(appliedPolicy, JSON.parse(helperPolicyRun.stdout));
    const logText = readFileSync(mcLog, "utf8");
    assert.match(logText, /mb --ignore-existing local\/easysubway-datapacks/);
    assert.match(logText, /mb --ignore-existing local\/easysubway-map-catalog/);
    assert.match(logText, /anonymous set-json .* local\/easysubway-datapacks/);
    assert.doesNotMatch(logText, /anonymous set-json .* easysubway-map-catalog/);

    // 2. read-back에 필수 prefix 누락·ListBucket 거부 누락·금지 권한(DeleteObject/broad candidate-inputs/*)이 있으면 Fail-Closed로 실패한다.
    rmSync(readyCountFile, { force: true });
    const missingPrefix = runHook({
      MC_READY_ON: "1",
      MC_GET_JSON_OVERRIDE: '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::easysubway-datapacks/catalog/*"]}]}',
    });
    assert.notEqual(missingPrefix.status, 0);
    assert.match(missingPrefix.stderr, /missing required resource: arn:aws:s3:::easysubway-datapacks\/candidate-inputs\/sha256\/\*/);

    rmSync(readyCountFile, { force: true });
    const forbiddenDelete = runHook({
      MC_READY_ON: "1",
      MC_GET_JSON_OVERRIDE: '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":["s3:ListBucket"],"Resource":["arn:aws:s3:::easysubway-datapacks"]},{"Effect":"Allow","Action":["s3:GetObject","s3:DeleteObject"],"Resource":["arn:aws:s3:::easysubway-datapacks/catalog/*","arn:aws:s3:::easysubway-datapacks/candidate-inputs/sha256/*","arn:aws:s3:::easysubway-datapacks/server-route-bundles/*","arn:aws:s3:::easysubway-datapacks/server-route-bundle-publication-descriptors/*"]}]}',
    });
    assert.notEqual(forbiddenDelete.status, 0);
    assert.match(forbiddenDelete.stderr, /forbidden prefix or write permission/);

    rmSync(readyCountFile, { force: true });
    const broadCandidateInputs = runHook({
      MC_READY_ON: "1",
      MC_GET_JSON_OVERRIDE: '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":["s3:ListBucket"],"Resource":["arn:aws:s3:::easysubway-datapacks"]},{"Effect":"Allow","Action":["s3:GetObject"],"Resource":["arn:aws:s3:::easysubway-datapacks/catalog/*","arn:aws:s3:::easysubway-datapacks/candidate-inputs/sha256/*","arn:aws:s3:::easysubway-datapacks/candidate-inputs/*","arn:aws:s3:::easysubway-datapacks/server-route-bundles/*","arn:aws:s3:::easysubway-datapacks/server-route-bundle-publication-descriptors/*"]}]}',
    });
    assert.notEqual(broadCandidateInputs.status, 0);
    assert.match(broadCandidateInputs.stderr, /forbidden prefix or write permission/);

    // 3. 30회 재시도 후에도 MinIO가 준비되지 않으면 Fail-Closed로 실패한다.
    rmSync(readyCountFile, { force: true });
    const timedOut = runHook({ MC_READY_ON: "99" });
    assert.notEqual(timedOut.status, 0);
    assert.equal(readFileSync(readyCountFile, "utf8"), "30");
    assert.match(timedOut.stderr, /did not become ready/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("postgres-restore-rehearsal CronJob은 실제 임시 scratch DB에 pg_restore·flyway/핵심 테이블 검증을 수행하고 EXIT 트랩으로 항상 정리한다", () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  const jobBlock = backupManifest.match(/name: postgres-restore-rehearsal[\s\S]*?(?=\n---\n)/);
  assert.ok(jobBlock, "postgres-restore-rehearsal manifest block missing");
  assert.match(jobBlock[0], /secretRef: \{name: data-credentials\}/);
  assert.match(jobBlock[0], /readOnlyRootFilesystem: true/);
  assert.match(jobBlock[0], /runAsNonRoot: true/);
  assert.match(jobBlock[0], /mountPath: \/backups, readOnly: true/);
  assert.match(jobBlock[0], /image: imresamu\/postgis:18-3\.6@sha256:[a-f0-9]{64}/);

  const scriptMatch = jobBlock[0].match(/- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/);
  assert.ok(scriptMatch, "postgres-restore-rehearsal inline script missing");
  const script = scriptMatch[1].replace(/^ {18}/gm, "");
  assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0, "postgres-restore-rehearsal script must be POSIX sh valid");

  const dir = mkdtempSync(join(tmpdir(), "k3s-pg-rehearsal-scratch-"));
  try {
    const backupsDir = join(dir, "backups");
    const binDir = join(dir, "bin");
    const psqlLog = join(dir, "psql.log");
    const restoreLog = join(dir, "pg_restore.log");
    mkdirSync(backupsDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });

    const dumpFile = join(backupsDir, "easysubway-postgres-20261226T000000Z.dump");
    writeFileSync(dumpFile, "PGDMP-stub-payload\n");
    writeFileSync(`${dumpFile}.sha256`, `0000000000000000000000000000000000000000000000000000000000000000  ${dumpFile}\n`);

    writeFileSync(join(binDir, "sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(binDir, "sha256sum"), '#!/bin/sh\nif [ "${STUB_BAD_SHA:-0}" = "1" ]; then exit 1; fi\nexit 0\n', { mode: 0o755 });
    writeFileSync(join(binDir, "pg_isready"), '#!/bin/sh\necho "postgres:5432 - accepting connections"\nexit 0\n', { mode: 0o755 });
    writeFileSync(
      join(binDir, "pg_restore"),
      [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> ${JSON.stringify(restoreLog)}`,
        'if [ "${1:-}" = "--list" ]; then',
        '  echo "123; 0 0 TABLE DATA public facility_reports easysubway"',
        "  exit 0",
        "fi",
        'if [ "${STUB_RESTORE_FAIL:-0}" = "1" ]; then echo "pg_restore simulated corruption" >&2; exit 1; fi',
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    writeFileSync(
      join(binDir, "psql"),
      [
        "#!/bin/sh",
        `printf '%s\\n' "$*" >> ${JSON.stringify(psqlLog)}`,
        'case "$*" in',
        '  *"FROM flyway_schema_history"*) printf "%s\\n" "${STUB_FLYWAY_ROWS:-79}" ;;',
        '  *"table_name IN"*) printf "%s\\n" "${STUB_CORE_TABLES:-4}" ;;',
        '  *"FROM information_schema.tables"*) printf "%s\\n" "${STUB_PUBLIC_TABLES:-42}" ;;',
        "esac",
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    const localized = script.replaceAll("/backups", backupsDir);
    const runRehearsal = (env = {}) => {
      rmSync(psqlLog, { force: true });
      rmSync(restoreLog, { force: true });
      return spawnSync("sh", ["-euo", "pipefail", "-c", localized], {
        encoding: "utf8",
        env: {
          PATH: `${binDir}:/usr/bin:/bin`,
          PGHOST: "postgres",
          PGPORT: "5432",
          POSTGRES_USER: "easysubway",
          POSTGRES_DB: "easysubway",
          POSTGRES_PASSWORD: "super-secret-pg-password",
          ...env,
        },
      });
    };

    // 1. 정상 복원: easysubway_rehearsal_<pid> 생성 -> pg_restore -> flyway/핵심 테이블 검증 -> EXIT 트랩 DROP DATABASE
    const ok = runRehearsal();
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /k3s postgres restore rehearsal passed:.*scratch_db=easysubway_rehearsal_\d+.*flyway_rows=79 core_tables=4 public_tables=42/);
    assert.doesNotMatch(`${ok.stdout}\n${ok.stderr}`, /super-secret-pg-password/);
    const okRestore = readFileSync(restoreLog, "utf8");
    assert.match(okRestore, /--exit-on-error --no-owner --no-privileges -h postgres -p 5432 -U easysubway -d easysubway_rehearsal_\d+/);
    const okPsql = readFileSync(psqlLog, "utf8");
    assert.match(okPsql, /CREATE DATABASE "easysubway_rehearsal_\d+"/);
    assert.match(okPsql, /DROP DATABASE IF EXISTS "easysubway_rehearsal_\d+" WITH \(FORCE\)/);

    // 2. pg_restore 실패 시에도 EXIT 트랩이 임시 DB를 반드시 삭제하고 Fail-Closed 종료한다.
    const restoreFail = runRehearsal({ STUB_RESTORE_FAIL: "1" });
    assert.notEqual(restoreFail.status, 0);
    assert.match(readFileSync(psqlLog, "utf8"), /DROP DATABASE IF EXISTS "easysubway_rehearsal_\d+" WITH \(FORCE\)/);
    assert.doesNotMatch(`${restoreFail.stdout}\n${restoreFail.stderr}`, /super-secret-pg-password/);

    // 3. flyway_schema_history 성공 행이 0개이면 Fail-Closed 실패 + 임시 DB 삭제.
    const noFlyway = runRehearsal({ STUB_FLYWAY_ROWS: "0" });
    assert.notEqual(noFlyway.status, 0);
    assert.match(noFlyway.stderr, /no successful flyway_schema_history rows/);
    assert.match(readFileSync(psqlLog, "utf8"), /DROP DATABASE IF EXISTS "easysubway_rehearsal_\d+" WITH \(FORCE\)/);

    // 4. 핵심 테이블이 누락되면 Fail-Closed 실패 + 임시 DB 삭제.
    const missingCore = runRehearsal({ STUB_CORE_TABLES: "3" });
    assert.notEqual(missingCore.status, 0);
    assert.match(missingCore.stderr, /missing core tables \(found 3 of 4\)/);
    assert.match(readFileSync(psqlLog, "utf8"), /DROP DATABASE IF EXISTS "easysubway_rehearsal_\d+" WITH \(FORCE\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("object-storage-backup CronJob은 제보 사진 버킷 미러·선택적 홈서버 보조 백업 훅(dir/s3)·성공 하트비트를 Fail-Closed로 수행한다", () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  const jobBlock = backupManifest.match(/name: object-storage-backup[\s\S]*?(?=\n---\n)/);
  assert.ok(jobBlock, "object-storage-backup block missing");
  assert.match(jobBlock[0], /configMapRef: \{name: object-storage-backup-config, optional: true\}/);
  assert.match(jobBlock[0], /secretRef: \{name: homeserver-secondary-backup-target, optional: true\}/);

  const scriptMatch = jobBlock[0].match(/- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/);
  assert.ok(scriptMatch, "object-storage-backup inline script missing");
  const script = scriptMatch[1].replace(/^ {18}/gm, "");
  assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0);

  const dir = mkdtempSync(join(tmpdir(), "k3s-minio-report-sec-"));
  try {
    const binDir = join(dir, "bin");
    const backupsDir = join(dir, "backups");
    const metricsDir = join(dir, "backup-metrics");
    const mcLog = join(dir, "mc.log");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(metricsDir, { recursive: true });
    mkdirSync(join(backupsDir, "usb-offsite"), { recursive: true });

    writeFileSync(
      join(binDir, "mc"),
      [
        "#!/bin/sh",
        "set -eu",
        `printf '%s\\n' "$*" >> ${JSON.stringify(mcLog)}`,
        'case "${1:-}" in',
        "  diff)",
        '    if [ -n "${MC_FAIL_DIFF_MATCH:-}" ]; then',
        '      case "$*" in',
        '        *"${MC_FAIL_DIFF_MATCH}"*) echo "diff-mismatch-entry"; exit 1 ;;',
        "      esac",
        "    fi",
        "    exit 0 ;;",
        "  *) exit 0 ;;",
        "esac",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    const localized = script.replaceAll("/backups", backupsDir).replaceAll("/backup-metrics", metricsDir);
    const hbPath = join(metricsDir, "object-storage-backup.prom");
    const runBackup = (env = {}) => {
      rmSync(mcLog, { force: true });
      rmSync(hbPath, { force: true });
      return spawnSync("sh", ["-eu", "-c", localized], {
        encoding: "utf8",
        env: {
          PATH: `${binDir}:/usr/bin:/bin`,
          HOME: dir,
          MC_CONFIG_DIR: join(dir, "mc"),
          MINIO_BACKUP_TARGET: "object-storage-backups",
          MINIO_ROOT_USER: "unit-user",
          MINIO_ROOT_PASSWORD: "unit-root-secret-value",
          ...env,
        },
      });
    };

    // 1. EASYSUBWAY_REPORT_UPLOAD_BUCKET + dir 보조 백업(외장 USB/NAS 하위 디렉터리): 두 버킷 모두 미러·diff + 하트비트 3종 기록
    const dirMode = runBackup({
      EASYSUBWAY_REPORT_UPLOAD_BUCKET: "easysubway-reports",
      EASYSUBWAY_SECONDARY_BACKUP_MODE: "dir",
      EASYSUBWAY_SECONDARY_BACKUP_SUBDIR: "usb-offsite",
    });
    assert.equal(dirMode.status, 0, dirMode.stderr);
    assert.match(dirMode.stdout, /report_bucket=easysubway-reports secondary=dir:usb-offsite/);
    const dirLog = readFileSync(mcLog, "utf8");
    assert.match(dirLog, /mirror --preserve --remove source\/easysubway-reports .*object-storage-backups\/easysubway-reports/);
    assert.match(dirLog, /diff source\/easysubway-reports .*object-storage-backups\/easysubway-reports/);
    assert.match(dirLog, /mirror --preserve --remove source\/easysubway-datapacks .*usb-offsite\/easysubway-datapacks/);
    assert.match(dirLog, /mirror --preserve --remove source\/easysubway-reports .*usb-offsite\/easysubway-reports/);
    const hbDir = readFileSync(hbPath, "utf8");
    assert.match(hbDir, /easysubway_backup_last_success_timestamp_seconds\{target="object-storage"\} \d+/);
    assert.match(hbDir, /easysubway_backup_last_success_timestamp_seconds\{target="report-photos"\} \d+/);
    assert.match(hbDir, /easysubway_backup_last_success_timestamp_seconds\{target="secondary"\} \d+/);
    assert.equal(statSync(hbPath).mode & 0o777, 0o644);

    // 2. report bucket이 easysubway-datapacks와 같으면 중복 미러 없이 통과
    const sameBucket = runBackup({ EASYSUBWAY_REPORT_UPLOAD_BUCKET: "easysubway-datapacks" });
    assert.equal(sameBucket.status, 0, sameBucket.stderr);
    assert.match(sameBucket.stdout, /report_bucket=same-as-datapacks secondary=disabled/);

    // 3. s3 보조 백업 모드: 홈 NAS/S3 호환 타깃에 미러·검증하고 비밀 키를 출력하지 않는다.
    const s3Mode = runBackup({
      EASYSUBWAY_REPORT_UPLOAD_BUCKET: "easysubway-reports",
      EASYSUBWAY_SECONDARY_BACKUP_MODE: "s3",
      EASYSUBWAY_SECONDARY_BACKUP_ENDPOINT: "https://nas-minio.local:9000",
      EASYSUBWAY_SECONDARY_BACKUP_BUCKET: "homeserver-offsite",
      EASYSUBWAY_SECONDARY_BACKUP_ACCESS_KEY: "sec-access-key",
      EASYSUBWAY_SECONDARY_BACKUP_SECRET_KEY: "sec-super-secret-key",
    });
    assert.equal(s3Mode.status, 0, s3Mode.stderr);
    assert.match(s3Mode.stdout, /report_bucket=easysubway-reports secondary=s3:homeserver-offsite/);
    assert.doesNotMatch(`${s3Mode.stdout}\n${s3Mode.stderr}`, /sec-super-secret-key|unit-root-secret-value/);
    const s3Log = readFileSync(mcLog, "utf8");
    assert.match(s3Log, /mirror --preserve --remove source\/easysubway-datapacks secondary\/homeserver-offsite\/easysubway-datapacks/);
    assert.match(s3Log, /mirror --preserve --remove source\/easysubway-reports secondary\/homeserver-offsite\/easysubway-reports/);

    // 4. Fail-Closed 검증: 잘못된 report bucket, 누락된 s3 자격증명, 존재하지 않는 dir, 충돌 subdir, 알 수 없는 mode, report diff 실패
    assert.notEqual(runBackup({ EASYSUBWAY_REPORT_UPLOAD_BUCKET: "Bad_Bucket" }).status, 0);
    assert.notEqual(
      runBackup({
        EASYSUBWAY_SECONDARY_BACKUP_MODE: "s3",
        EASYSUBWAY_SECONDARY_BACKUP_ENDPOINT: "https://nas-minio.local:9000",
        EASYSUBWAY_SECONDARY_BACKUP_BUCKET: "homeserver-offsite",
      }).status,
      0,
    );
    assert.notEqual(
      runBackup({
        EASYSUBWAY_SECONDARY_BACKUP_MODE: "dir",
        EASYSUBWAY_SECONDARY_BACKUP_SUBDIR: "missing-usb",
      }).status,
      0,
    );
    assert.notEqual(
      runBackup({
        EASYSUBWAY_SECONDARY_BACKUP_MODE: "dir",
        EASYSUBWAY_SECONDARY_BACKUP_SUBDIR: "object-storage-backups",
      }).status,
      0,
    );
    assert.notEqual(runBackup({ EASYSUBWAY_SECONDARY_BACKUP_MODE: "oci" }).status, 0);

    const diffFail = runBackup({
      EASYSUBWAY_REPORT_UPLOAD_BUCKET: "easysubway-reports",
      MC_FAIL_DIFF_MATCH: "easysubway-reports",
    });
    assert.notEqual(diffFail.status, 0);
    assert.match(diffFail.stderr, /report photo bucket backup checksum diff/);
    assert.equal(existsSync(hbPath), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("postgres-backup CronJob은 선택적 홈서버 보조 백업 훅(dir/s3)·SHA-256 검증·postgres-secondary 하트비트를 Fail-Closed로 수행한다", async () => {
  const backupManifest = read(`${K8S}/60-backup-cronjobs.yaml`);
  const jobBlock = backupManifest.match(/kind: CronJob\nmetadata:\n  name: postgres-backup\n[\s\S]*?(?=\n---\n)/);
  assert.ok(jobBlock, "postgres-backup block missing");
  assert.match(jobBlock[0], /secretRef: \{name: homeserver-secondary-backup-target, optional: true\}/);

  const scriptMatch = jobBlock[0].match(/- -c\n\s+- \|\n([\s\S]*?)\n\s+resources:/);
  assert.ok(scriptMatch, "postgres-backup inline script missing");
  const script = scriptMatch[1].replace(/^ {18}/gm, "");
  assert.equal(spawnSync("sh", ["-n", "-c", script], { encoding: "utf8" }).status, 0);

  const dir = mkdtempSync(join(tmpdir(), "k3s-pg-secondary-"));
  const { createServer } = await import("node:http");
  const { createHash } = await import("node:crypto");
  const { spawn } = await import("node:child_process");
  const store = new Map();
  let corruptGet = false;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const auth = String(req.headers.authorization || "");
      if (!auth.startsWith("AWS4-HMAC-SHA256 Credential=sec-pg-key/")) {
        res.statusCode = 403;
        res.end("forbidden");
        return;
      }
      if (req.method === "PUT") {
        const body = Buffer.concat(chunks);
        const expected = String(req.headers["x-amz-content-sha256"] || "");
        const actual = createHash("sha256").update(body).digest("hex");
        if (expected !== actual) {
          res.statusCode = 400;
          res.end("sha256-mismatch");
          return;
        }
        store.set(req.url, body);
        res.statusCode = 200;
        res.end("ok");
        return;
      }
      if (req.method === "GET") {
        const body = store.get(req.url);
        if (!body) {
          res.statusCode = 404;
          res.end("not-found");
          return;
        }
        res.statusCode = 200;
        res.end(corruptGet ? Buffer.from("corrupted-bytes") : body);
        return;
      }
      res.statusCode = 405;
      res.end("method-not-allowed");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    const binDir = join(dir, "bin");
    const backupsDir = join(dir, "backups");
    const metricsDir = join(dir, "backup-metrics");
    const tmpDir = join(dir, "tmp");
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(backupsDir, "usb-offsite"), { recursive: true });
    mkdirSync(metricsDir, { recursive: true });
    mkdirSync(tmpDir, { recursive: true });

    writeFileSync(join(binDir, "pg_isready"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(join(binDir, "pg_dump"), "#!/bin/sh\nprintf 'PGDMP-secondary-payload\\n'\n", { mode: 0o755 });
    writeFileSync(join(binDir, "pg_restore"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    writeFileSync(
      join(binDir, "sha256sum"),
      '#!/bin/sh\nif [ "$#" -eq 0 ]; then shasum -a 256; else shasum -a 256 "$@"; fi\n',
      { mode: 0o755 },
    );

    const localized = script
      .replaceAll("/backups", backupsDir)
      .replaceAll("/backup-metrics", metricsDir)
      .replaceAll("/tmp/postgres-secondary-verify", join(tmpDir, "postgres-secondary-verify"));
    const hbPath = join(metricsDir, "postgres-backup.prom");
    const runBackup = (env = {}) =>
      new Promise((resolve) => {
        rmSync(hbPath, { force: true });
        const child = spawn("sh", ["-euo", "pipefail", "-c", localized], {
          env: {
            PATH: `${binDir}:/usr/bin:/bin`,
            PGHOST: "postgres",
            PGPORT: "5432",
            POSTGRES_USER: "easysubway",
            POSTGRES_DB: "easysubway",
            POSTGRES_PASSWORD: "pg-unit-secret-password",
            ...env,
          },
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (d) => {
          stdout += d.toString("utf8");
        });
        child.stderr.on("data", (d) => {
          stderr += d.toString("utf8");
        });
        child.on("close", (status) => resolve({ status, stdout, stderr }));
      });

    // 1. dir 모드: 보조 디렉터리 복제 + SHA-256 검증 + postgres-secondary 하트비트 기록
    const dirMode = await runBackup({
      EASYSUBWAY_SECONDARY_BACKUP_MODE: "dir",
      EASYSUBWAY_SECONDARY_BACKUP_SUBDIR: "usb-offsite",
    });
    assert.equal(dirMode.status, 0, dirMode.stderr);
    assert.match(dirMode.stdout, /secondary=dir:usb-offsite/);
    const hbDir = readFileSync(hbPath, "utf8");
    assert.match(hbDir, /easysubway_backup_last_success_timestamp_seconds\{target="postgres"\} \d+/);
    assert.match(hbDir, /easysubway_backup_last_success_timestamp_seconds\{target="postgres-secondary"\} \d+/);

    // 2. s3 모드: 실제 SigV4 PUT + GET SHA-256 라운드트립 검증 및 비밀 마스킹
    const s3Mode = await runBackup({
      EASYSUBWAY_SECONDARY_BACKUP_MODE: "s3",
      EASYSUBWAY_SECONDARY_BACKUP_ENDPOINT: `http://127.0.0.1:${port}`,
      EASYSUBWAY_SECONDARY_BACKUP_BUCKET: "homeserver-offsite",
      EASYSUBWAY_SECONDARY_BACKUP_ACCESS_KEY: "sec-pg-key",
      EASYSUBWAY_SECONDARY_BACKUP_SECRET_KEY: "sec-pg-super-secret",
    });
    assert.equal(s3Mode.status, 0, s3Mode.stderr);
    assert.match(s3Mode.stdout, /secondary=s3:homeserver-offsite/);
    assert.doesNotMatch(`${s3Mode.stdout}\n${s3Mode.stderr}`, /sec-pg-super-secret|pg-unit-secret-password/);
    const hbS3 = readFileSync(hbPath, "utf8");
    assert.match(hbS3, /easysubway_backup_last_success_timestamp_seconds\{target="postgres-secondary"\} \d+/);
    assert.ok([...store.keys()].some((k) => k.startsWith("/homeserver-offsite/postgres/easysubway-postgres-") && k.endsWith(".dump")));
    assert.ok([...store.keys()].some((k) => k.endsWith(".dump.sha256")));

    // 3. s3 모드에서 원격 파일 손상 시 Fail-Closed 실패 및 하트비트 미기록
    corruptGet = true;
    const corrupted = await runBackup({
      EASYSUBWAY_SECONDARY_BACKUP_MODE: "s3",
      EASYSUBWAY_SECONDARY_BACKUP_ENDPOINT: `http://127.0.0.1:${port}`,
      EASYSUBWAY_SECONDARY_BACKUP_BUCKET: "homeserver-offsite",
      EASYSUBWAY_SECONDARY_BACKUP_ACCESS_KEY: "sec-pg-key",
      EASYSUBWAY_SECONDARY_BACKUP_SECRET_KEY: "sec-pg-super-secret",
    });
    corruptGet = false;
    assert.notEqual(corrupted.status, 0);
    assert.match(corrupted.stderr, /SHA-256 verification failed/);
    assert.equal(existsSync(hbPath), false);

    // 4. 잘못된 모드·누락 디렉터리·누락 자격증명은 Fail-Closed 종료
    assert.notEqual((await runBackup({ EASYSUBWAY_SECONDARY_BACKUP_MODE: "oci" })).status, 0);
    assert.notEqual((await runBackup({ EASYSUBWAY_SECONDARY_BACKUP_MODE: "dir", EASYSUBWAY_SECONDARY_BACKUP_SUBDIR: "missing-usb" })).status, 0);
    assert.notEqual(
      (await runBackup({
        EASYSUBWAY_SECONDARY_BACKUP_MODE: "s3",
        EASYSUBWAY_SECONDARY_BACKUP_ENDPOINT: `http://127.0.0.1:${port}`,
        EASYSUBWAY_SECONDARY_BACKUP_BUCKET: "homeserver-offsite",
      })).status,
      0,
    );
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("infra/homeserver/k3s/kustomization.yaml lists every numbered k3s manifest cleanly and justfile wires k3s-kustomize-check", () => {
  const kustomizationText = read(`${K8S}/kustomization.yaml`);
  assert.match(kustomizationText, /^apiVersion: kustomize\.config\.k8s\.io\/v1beta1$/m);
  assert.match(kustomizationText, /^kind: Kustomization$/m);

  const resourcesMatch = kustomizationText.match(/^resources:\n((?:  - [^\n]+\n?)+)/m);
  assert.ok(resourcesMatch, "kustomization.yaml must declare a resources list");
  const listed = resourcesMatch[1]
    .trimEnd()
    .split("\n")
    .map((line) => line.replace(/^\s*-\s+/, "").trim());
  assert.equal(new Set(listed).size, listed.length, "kustomization.yaml resources must not contain duplicates");

  const diskNumbered = readdirSync(fileURLToPath(new URL(K8S, root)))
    .filter((name) => /^[0-9]{2}-.*\.yaml$/u.test(name))
    .sort();
  assert.deepEqual(listed, diskNumbered, "kustomization.yaml must list every infra/homeserver/k3s/[0-9][0-9]-*.yaml in sorted order");
  assert.deepEqual(listed, MANIFESTS, "kustomization.yaml must match MANIFESTS constant");

  const seenResourceIds = new Set();
  for (const name of listed) {
    const manifestText = read(`${K8S}/${name}`);
    assert.match(manifestText, /^apiVersion:\s+\S+/m, `${name} missing apiVersion`);
    assert.match(manifestText, /^kind:\s+\S+/m, `${name} missing kind`);
    for (const doc of manifestText.split(/^---$/m)) {
      const kind = doc.match(/^kind:\s*(\S+)/m)?.[1];
      const metaBlock = doc.match(/^metadata:\n((?:  [^\n]+\n)+)/m)?.[1];
      if (!kind || !metaBlock) continue;
      const resName = metaBlock.match(/^  name:\s*(\S+)/m)?.[1];
      const resNs = metaBlock.match(/^  namespace:\s*(\S+)/m)?.[1] ?? "";
      if (!resName) continue;
      const id = `${kind}/${resNs}/${resName}`;
      assert.equal(seenResourceIds.has(id), false, `duplicate k3s resource id ${id} in ${name}`);
      seenResourceIds.add(id);
    }
  }

  const justfile = read("justfile");
  assert.match(justfile, /^k3s-kustomize-check:/m);
  assert.match(justfile, /kubectl kustomize infra\/homeserver\/k3s/);
});

test("k3s·deploy·ops 스크립트는 mc alias set CLI 인자로 자격증명을 노출하지 않고 raw MC_HOST_* 환경변수를 사용한다", () => {
  const checkedPaths = [
    `${K8S}/10-data.yaml`,
    `${K8S}/60-backup-cronjobs.yaml`,
    "tools/deploy/deploy-backend.sh",
    "tools/ops/reconcile-homeserver-bucket-policy.sh",
  ];
  for (const relPath of checkedPaths) {
    const content = read(relPath);
    assert.doesNotMatch(
      content,
      /\bmc\s+alias\s+set\b/,
      `${relPath} must not pass credentials via mc alias set CLI arguments`,
    );
    assert.match(
      content,
      /\bMC_HOST_(?:local|source|secondary|target)=/,
      `${relPath} must configure MinIO client via MC_HOST_* environment variable`,
    );
    assert.doesNotMatch(
      content,
      /\buri_encode\b/,
      `${relPath} must not percent-encode MC_HOST_* credentials because mc does not URL-decode them`,
    );
    assert.match(
      content,
      /\bMC_HOST_(?:local|source|secondary|target)="[^"\n]*\$\{(?:MINIO_ROOT_USER|sec_access)\}:\$\{(?:MINIO_ROOT_PASSWORD|sec_secret)\}@[^"\n]*"/,
      `${relPath} must pass raw credentials in MC_HOST_* environment variables`,
    );
  }
});
