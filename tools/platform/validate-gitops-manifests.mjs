#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isMainModule } from "../lib/is-main-module.mjs";

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_KUSTOMIZE_OUTPUT_BYTES = 16 * 1024 * 1024;
const PINNED_IMAGE_RE = /@sha256:[a-f0-9]{64}$/u;
const PLACEHOLDER_RE = /__[A-Z0-9_]+__/gu;
const FORBIDDEN_SECURITY_RE = /\b(hostNetwork:\s*true|privileged:\s*true|hostPort:)/u;
const REMOTE_KUSTOMIZE_REF_RE = /^\s*-\s*https?:\/\//m;

const PROTECTED_STATEFUL_PVCS = [
  "object-storage-data",
  "object-storage-backups",
  "postgres-backups",
  "backup-metrics",
  "prometheus-data",
  "loki-data",
  "grafana-data",
];

const POD_WORKLOAD_KINDS = new Set(["Deployment", "StatefulSet", "DaemonSet", "ReplicaSet", "Job", "CronJob"]);

const EXPECTED_GENERATED_CONFIGMAP_PREFIXES = [
  "alertmanager-config-",
  "alertmanager-templates-",
  "alloy-config-",
  "caddy-config-",
  "grafana-dashboards-json-",
  "grafana-dashboards-provider-",
  "grafana-datasources-",
  "journey-profile-resource-policy-",
  "loki-config-",
  "prometheus-config-",
];

export function resolveKubectlBinary() {
  if (process.env.KUBECTL_BIN) return process.env.KUBECTL_BIN;
  for (const candidate of ["/usr/local/bin/kubectl", "/opt/homebrew/bin/kubectl", "/usr/bin/kubectl"]) {
    if (existsSync(candidate)) return candidate;
  }
  return "kubectl";
}

export function renderKustomize(targetDir, { repoRoot = DEFAULT_REPO_ROOT, kubectlBin = resolveKubectlBinary() } = {}) {
  const absTarget = path.resolve(repoRoot, targetDir);
  if (!existsSync(absTarget)) {
    throw new Error(`E_GITOPS_MISSING_DIR: kustomize target directory missing: ${targetDir}`);
  }
  return execFileSync(kubectlBin, ["kustomize", absTarget], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: MAX_KUSTOMIZE_OUTPUT_BYTES,
  });
}

export function splitYamlDocuments(yamlText) {
  return yamlText
    .split(/^---\s*$/m)
    .map((doc) => doc.trim())
    .filter((doc) => doc.length > 0 && /^apiVersion:/m.test(doc) && /^kind:/m.test(doc));
}

export function extractDocHeader(doc) {
  const apiVersion = doc.match(/^apiVersion:\s*(\S+)/m)?.[1] ?? "";
  const kind = doc.match(/^kind:\s*(\S+)/m)?.[1] ?? "";
  const metaMatch = doc.match(/^metadata:\n((?:  [^\n]*\n?)+)/m);
  const metaBlock = metaMatch ? metaMatch[1] : "";
  const name = metaBlock.match(/^  name:\s*(\S+)/m)?.[1] ?? "";
  const namespace = metaBlock.match(/^  namespace:\s*(\S+)/m)?.[1] ?? "";
  return { apiVersion, kind, name, namespace, metaBlock };
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function collectListItemFields(doc, fieldName) {
  const lines = doc.split("\n");
  const itemLists = [];
  for (let i = 0; i < lines.length; i += 1) {
    const keyMatch = lines[i].match(/^(\s*)([A-Za-z0-9_.-]+):\s*$/);
    if (!keyMatch || keyMatch[2] !== fieldName) continue;
    const keyIndent = keyMatch[1].length;
    const items = [];
    let itemDashIndent = null;
    let currentItem = null;
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const indent = line.length - line.trimStart().length;
      const isDash = trimmed === "-" || trimmed.startsWith("- ");
      if (indent < keyIndent) break;
      if (indent === keyIndent && !isDash) break;
      if (isDash && (itemDashIndent === null || indent === itemDashIndent)) {
        if (itemDashIndent === null) itemDashIndent = indent;
        currentItem = {};
        items.push(currentItem);
        const inline = trimmed.replace(/^-\s*/, "");
        const inlineMatch = inline.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
        if (inlineMatch) currentItem[inlineMatch[1]] = unquoteYamlScalar(inlineMatch[2]);
        continue;
      }
      if (currentItem && itemDashIndent !== null && indent === itemDashIndent + 2) {
        const fieldMatch = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
        if (fieldMatch) currentItem[fieldMatch[1]] = unquoteYamlScalar(fieldMatch[2]);
      }
    }
    itemLists.push(items);
  }
  return itemLists;
}

function collectStatefulSetClaimTemplateNames(doc) {
  const names = [];
  const lines = doc.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const keyMatch = lines[i].match(/^(\s*)volumeClaimTemplates:\s*$/);
    if (!keyMatch) continue;
    const keyIndent = keyMatch[1].length;
    let dashIndent = null;
    let inMetadata = false;
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      const trimmed = line.trim();
      if (trimmed === "" || trimmed.startsWith("#")) continue;
      const indent = line.length - line.trimStart().length;
      const isDash = trimmed === "-" || trimmed.startsWith("- ");
      if (indent < keyIndent) break;
      if (indent === keyIndent && !isDash) break;
      if (isDash && (dashIndent === null || indent === dashIndent)) {
        if (dashIndent === null) dashIndent = indent;
        const inline = trimmed.replace(/^-\s*/, "");
        inMetadata = /^metadata:\s*$/.test(inline);
        continue;
      }
      if (dashIndent === null) continue;
      if (indent === dashIndent + 2) {
        inMetadata = /^metadata:\s*$/.test(trimmed);
        continue;
      }
      if (inMetadata && indent === dashIndent + 4) {
        const nameMatch = trimmed.match(/^name:\s*(.+)$/);
        if (nameMatch) names.push(unquoteYamlScalar(nameMatch[1]));
      }
    }
  }
  return names;
}

// Rejects rendered pod templates that Kubernetes would refuse at apply time: a volume with
// zero or multiple volume types (e.g. a ConfigMap->Secret patch that leaves both keys) or a
// volumeMount whose name does not resolve to a declared volume.
export function validatePodVolumeDeclarations(doc, { overlayName, kind, name }) {
  const errors = [];
  const volumeLists = collectListItemFields(doc, "volumes");
  const mountLists = collectListItemFields(doc, "volumeMounts");
  const volumeNames = new Set(kind === "StatefulSet" ? collectStatefulSetClaimTemplateNames(doc) : []);

  for (const volumes of volumeLists) {
    for (const volume of volumes) {
      const volumeName = volume.name ?? "";
      const declaredTypes = Object.keys(volume).filter((key) => key !== "name");
      if (!volumeName) {
        errors.push(`${overlayName}: ${kind}/${name} declares a volume without metadata.name`);
      } else if (volumeNames.has(volumeName)) {
        errors.push(`${overlayName}: ${kind}/${name} declares duplicate volume name ${volumeName}`);
      }
      if (volumeName) volumeNames.add(volumeName);
      if (declaredTypes.length === 0) {
        errors.push(`${overlayName}: ${kind}/${name} volume ${volumeName || "<unnamed>"} declares no volume type`);
      } else if (declaredTypes.length > 1) {
        errors.push(
          `${overlayName}: ${kind}/${name} volume ${volumeName || "<unnamed>"} declares multiple volume types: ${declaredTypes.join(", ")}`,
        );
      }
    }
  }

  for (const mounts of mountLists) {
    for (const mount of mounts) {
      const mountName = mount.name ?? "";
      if (mountName && !volumeNames.has(mountName)) {
        errors.push(`${overlayName}: ${kind}/${name} volumeMount references undefined volume ${mountName}`);
      }
    }
  }

  return errors;
}

export function validateRenderedOverlay(yamlText, { overlayName, mode = "single-node" }) {
  const errors = [];
  const docs = splitYamlDocuments(yamlText);
  if (docs.length === 0) {
    errors.push(`${overlayName}: rendered YAML contains zero Kubernetes documents`);
    return errors;
  }

  const placeholders = [...new Set(yamlText.match(PLACEHOLDER_RE) ?? [])];
  if (placeholders.length > 0) {
    errors.push(`${overlayName}: unresolved runtime placeholder(s): ${placeholders.join(", ")}`);
  }

  if (FORBIDDEN_SECURITY_RE.test(yamlText)) {
    errors.push(`${overlayName}: forbidden pod security setting (hostNetwork/privileged/hostPort) detected`);
  }

  const seenIds = new Set();
  const configMapNames = [];
  const configMapDocs = new Map();
  const pvcMap = new Map();
  const deploymentMap = new Map();
  const cronJobMap = new Map();
  let postgresStsDoc = null;
  let hpaCount = 0;
  let pdbCount = 0;
  let ingressCount = 0;

  for (const doc of docs) {
    const { apiVersion, kind, name, namespace, metaBlock } = extractDocHeader(doc);
    if (!apiVersion || !kind || !name) {
      errors.push(`${overlayName}: malformed resource missing apiVersion/kind/metadata.name`);
      continue;
    }

    const resourceId = `${apiVersion}/${kind}/${namespace}/${name}`;
    if (seenIds.has(resourceId)) {
      errors.push(`${overlayName}: duplicate resource ID ${resourceId}`);
    }
    seenIds.add(resourceId);

    if (POD_WORKLOAD_KINDS.has(kind)) {
      errors.push(...validatePodVolumeDeclarations(doc, { overlayName, kind, name }));
    }

    if (kind === "Secret" && !/^sops:/m.test(doc)) {
      errors.push(`${overlayName}: plaintext Secret ${namespace}/${name} is forbidden (missing sops encryption metadata)`);
    }

    if (["Namespace", "StorageClass", "ClusterRole", "ClusterRoleBinding"].includes(kind)) {
      errors.push(`${overlayName}: cluster-scoped resource ${kind}/${name} must not be reconciled by namespace-scoped workload overlay`);
    }

    for (const line of doc.split("\n")) {
      if (!/^\s+(?:-\s+)?image:\s*/.test(line)) continue;
      const imageRef = line.replace(/^\s+(?:-\s+)?image:\s*/, "").trim().replace(/^["']|["']$/g, "");
      if (!PINNED_IMAGE_RE.test(imageRef)) {
        errors.push(`${overlayName}: unpinned container image in ${kind}/${name}: ${imageRef}`);
      }
    }

    if (kind === "ConfigMap") {
      configMapNames.push(name);
      configMapDocs.set(name, doc);
    }
    if (kind === "PersistentVolumeClaim") pvcMap.set(name, { doc, metaBlock });
    if (kind === "Deployment") deploymentMap.set(name, doc);
    if (kind === "CronJob") cronJobMap.set(name, doc);
    if (kind === "StatefulSet" && name === "postgres") postgresStsDoc = doc;
    if (kind === "HorizontalPodAutoscaler") hpaCount += 1;
    if (kind === "PodDisruptionBudget") pdbCount += 1;
    if (kind === "Ingress") ingressCount += 1;
  }

  for (const prefix of EXPECTED_GENERATED_CONFIGMAP_PREFIXES) {
    if (!configMapNames.some((name) => name.startsWith(prefix) && name.length > prefix.length)) {
      errors.push(`${overlayName}: missing content-hashed ConfigMap matching ${prefix}*`);
    }
  }

  for (const pvcName of PROTECTED_STATEFUL_PVCS) {
    const entry = pvcMap.get(pvcName);
    if (!entry) {
      errors.push(`${overlayName}: missing expected stateful PVC ${pvcName}`);
      continue;
    }
    if (!/kustomize\.toolkit\.fluxcd\.io\/prune:\s*disabled/u.test(entry.metaBlock)) {
      errors.push(`${overlayName}: stateful PVC ${pvcName} missing prune protection annotation`);
    }
  }

  if (!postgresStsDoc) {
    errors.push(`${overlayName}: missing StatefulSet/postgres`);
  } else if (!/kustomize\.toolkit\.fluxcd\.io\/prune:\s*disabled/u.test(extractDocHeader(postgresStsDoc).metaBlock)) {
    errors.push(`${overlayName}: StatefulSet/postgres missing prune protection annotation`);
  }

  for (const cjName of ["object-storage-backup", "object-storage-restore-rehearsal"]) {
    const cjDoc = cronJobMap.get(cjName);
    if (!cjDoc) {
      errors.push(`${overlayName}: missing CronJob/${cjName}`);
      continue;
    }
    if (!/^  suspend:\s*false$/m.test(cjDoc)) {
      errors.push(`${overlayName}: CronJob/${cjName} must set boolean suspend: false`);
    }
    if (!/claimName:\s*object-storage-backups/u.test(cjDoc)) {
      errors.push(`${overlayName}: CronJob/${cjName} must mount object-storage-backups PVC`);
    }
    const envItems = collectListItemFields(cjDoc, "env").flat();
    const backupTargetEnv = envItems.find((item) => item.name === "MINIO_BACKUP_TARGET");
    if (!backupTargetEnv || backupTargetEnv.value !== "object-storage-backups") {
      errors.push(`${overlayName}: CronJob/${cjName} must set env MINIO_BACKUP_TARGET=object-storage-backups`);
    }
    const homeEnv = envItems.find((item) => item.name === "HOME");
    const mcConfigEnv = envItems.find((item) => item.name === "MC_CONFIG_DIR");
    if (!homeEnv || homeEnv.value !== "/tmp" || !mcConfigEnv || mcConfigEnv.value !== "/tmp/mc") {
      errors.push(`${overlayName}: CronJob/${cjName} must preserve HOME=/tmp and MC_CONFIG_DIR=/tmp/mc env vars`);
    }
  }

  const backendDoc = deploymentMap.get("backend");
  if (!backendDoc) {
    errors.push(`${overlayName}: missing Deployment/backend`);
  } else {
    if (!/envFrom:\n\s+- secretRef:\n\s+name: backend-env\n\s+- configMapRef:\n\s+name: journey-runtime\b/u.test(backendDoc)) {
      errors.push(`${overlayName}: Deployment/backend must mount secretRef backend-env followed by configMapRef journey-runtime`);
    }
    if (!/easysubway\.io\/journey-runtime-sha256:\s*["']?[a-f0-9]{64}["']?/u.test(backendDoc)) {
      errors.push(`${overlayName}: Deployment/backend missing 64-hex easysubway.io/journey-runtime-sha256 rollout annotation`);
    }
  }

  const journeyRuntimeCm = configMapDocs.get("journey-runtime");
  if (!journeyRuntimeCm) {
    errors.push(`${overlayName}: missing ConfigMap/journey-runtime`);
  } else if (/^\s+[A-Z0-9_]*(?:SERVICE_TOKEN|CONTROL_TOKEN|PASSWORD|SECRET_KEY)[A-Z0-9_]*:/mu.test(journeyRuntimeCm)) {
    errors.push(`${overlayName}: ConfigMap/journey-runtime must not contain secret token or credential keys`);
  }

  if (mode === "single-node") {
    if (hpaCount > 0) errors.push(`${overlayName}: single-node overlay must not include HorizontalPodAutoscaler`);
    if (pdbCount > 0) errors.push(`${overlayName}: single-node overlay must not include PodDisruptionBudget on replicas=1`);
    if (/requiredDuringSchedulingIgnoredDuringExecution/u.test(yamlText)) {
      errors.push(`${overlayName}: single-node overlay must not enforce required anti-affinity`);
    }
  } else if (mode === "multi-node") {
    if (hpaCount < 2) errors.push(`${overlayName}: multi-node overlay must declare HPAs for backend and caddy`);
    if (pdbCount < 3) errors.push(`${overlayName}: multi-node overlay must declare PDBs for backend, caddy, and cloudflared`);
    if (ingressCount < 1) errors.push(`${overlayName}: multi-node overlay must include standard Ingress abstraction`);
    if (/requiredDuringSchedulingIgnoredDuringExecution/u.test(yamlText)) {
      errors.push(`${overlayName}: multi-node overlay should use preferred anti-affinity / ScheduleAnyway to avoid outage wedges`);
    }
    for (const statelessName of ["backend", "caddy", "cloudflared"]) {
      const depDoc = deploymentMap.get(statelessName);
      if (!depDoc) {
        errors.push(`${overlayName}: missing stateless Deployment/${statelessName}`);
        continue;
      }
      if (!/^  replicas:\s*[2-9]/m.test(depDoc)) {
        errors.push(`${overlayName}: Deployment/${statelessName} must set replicas >= 2 in multi-node overlay`);
      }
      if (!/preferredDuringSchedulingIgnoredDuringExecution/u.test(depDoc) || !/topologySpreadConstraints:/u.test(depDoc)) {
        errors.push(`${overlayName}: Deployment/${statelessName} missing preferred anti-affinity or topologySpreadConstraints`);
      }
    }
    for (const [pvcName, { doc }] of pvcMap.entries()) {
      if (!/storageClassName:\s*easysubway-replicated-retain/u.test(doc)) {
        errors.push(`${overlayName}: PVC ${pvcName} did not apply replicated StorageClass abstraction`);
      }
    }
    if (postgresStsDoc && !/storageClassName:\s*easysubway-replicated-retain/u.test(postgresStsDoc)) {
      errors.push(`${overlayName}: StatefulSet/postgres volumeClaimTemplates did not apply replicated StorageClass abstraction`);
    }
  }

  return errors;
}

export function validateClusterSyncBundle(yamlText, { repoRoot = DEFAULT_REPO_ROOT, kubectlBin = resolveKubectlBinary() } = {}) {
  const errors = [];
  const docs = splitYamlDocuments(yamlText);
  if (docs.length === 0) {
    errors.push("clusters/homeserver: rendered bundle is empty");
    return errors;
  }

  const byKindName = new Map();
  for (const doc of docs) {
    const hdr = extractDocHeader(doc);
    byKindName.set(`${hdr.kind}/${hdr.name}`, doc);
    if (hdr.kind === "Secret" && !/^sops:/m.test(doc)) {
      errors.push(`clusters/homeserver: plaintext Secret ${hdr.name} is forbidden`);
    }
    if (hdr.kind === "ClusterRole" || hdr.kind === "ClusterRoleBinding") {
      errors.push(`clusters/homeserver: cluster-wide RBAC ${hdr.kind}/${hdr.name} is forbidden`);
    }
  }

  const gitRepo = byKindName.get("GitRepository/easysubway");
  if (!gitRepo) {
    errors.push("clusters/homeserver: missing GitRepository/easysubway");
  } else if (!/branch:\s*main\b/u.test(gitRepo)) {
    errors.push("clusters/homeserver: GitRepository/easysubway must track main branch");
  }

  const ksSecrets = byKindName.get("Kustomization/easysubway-secrets");
  if (!ksSecrets) {
    errors.push("clusters/homeserver: missing Kustomization/easysubway-secrets");
  } else {
    if (!/prune:\s*false\b/u.test(ksSecrets)) errors.push("clusters/homeserver: easysubway-secrets must set prune: false");
    if (!/provider:\s*sops\b/u.test(ksSecrets) || !/name:\s*sops-age\b/u.test(ksSecrets)) {
      errors.push("clusters/homeserver: easysubway-secrets must configure age decryption secretRef sops-age");
    }
  }

  const ksWorkloads = byKindName.get("Kustomization/easysubway-workloads");
  if (!ksWorkloads) {
    errors.push("clusters/homeserver: missing Kustomization/easysubway-workloads");
  } else {
    if (!/name:\s*easysubway-secrets\b/u.test(ksWorkloads)) {
      errors.push("clusters/homeserver: easysubway-workloads must depend on easysubway-secrets");
    }
    if (!/serviceAccountName:\s*easysubway-reconciler\b/u.test(ksWorkloads)) {
      errors.push("clusters/homeserver: easysubway-workloads must impersonate easysubway-reconciler");
    }
  }

  if (!byKindName.has("NetworkPolicy/default-deny-all")) {
    errors.push("clusters/homeserver: missing default-deny-all NetworkPolicy in flux-system");
  }

  for (const [key, doc] of byKindName.entries()) {
    if (!key.startsWith("Kustomization/")) continue;
    const rawPath = doc.match(/^  path:\s*(\S+)/m)?.[1] ?? "";
    const normalized = rawPath.replace(/^\.\//, "");
    if (!normalized || normalized.includes("..") || path.isAbsolute(normalized)) {
      errors.push(`clusters/homeserver: invalid Kustomization path in ${key}: ${rawPath}`);
      continue;
    }
    const targetAbs = path.resolve(repoRoot, normalized);
    if (!existsSync(targetAbs)) {
      errors.push(`clusters/homeserver: Kustomization ${key} path does not exist: ${normalized}`);
      continue;
    }
    renderKustomize(normalized, { repoRoot, kubectlBin });
  }

  return errors;
}

export function scanGitopsTreeHygiene(gitopsRoot) {
  const errors = [];
  if (!existsSync(gitopsRoot)) {
    return [`missing gitops root: ${gitopsRoot}`];
  }
  const stack = [gitopsRoot];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      if (statSync(fullPath).size > 2 * 1024 * 1024) {
        errors.push(`file exceeds 2 MiB safety cap: ${fullPath}`);
        continue;
      }
      const text = readFileSync(fullPath, "utf8");
      if (/\.md$/iu.test(entry.name)) {
        errors.push(`tracked Markdown file is forbidden under infra/gitops: ${path.relative(gitopsRoot, fullPath)}`);
      }
      if (entry.name === "kustomization.yaml" && REMOTE_KUSTOMIZE_REF_RE.test(text)) {
        errors.push(`remote HTTP/HTTPS resource forbidden in offline kustomization: ${path.relative(gitopsRoot, fullPath)}`);
      }
      if (/\.ya?ml$/u.test(entry.name) && /^kind:\s*Secret\b/m.test(text) && !/^sops:/m.test(text)) {
        errors.push(`unencrypted Secret manifest tracked at ${path.relative(gitopsRoot, fullPath)}`);
      }
    }
  }
  return errors;
}

export function validateAllGitopsTargets({ repoRoot = DEFAULT_REPO_ROOT, kubectlBin = resolveKubectlBinary() } = {}) {
  const errors = [];

  // Legacy push-deploy index must continue to render cleanly.
  const legacyRendered = renderKustomize("infra/homeserver/k3s", { repoRoot, kubectlBin });
  const legacyDocs = splitYamlDocuments(legacyRendered);
  if (legacyDocs.length < 50) {
    errors.push("infra/homeserver/k3s: rendered fewer Kubernetes resources than expected");
  }
  for (const doc of legacyDocs) {
    const hdr = extractDocHeader(doc);
    if (!POD_WORKLOAD_KINDS.has(hdr.kind) || !hdr.name) continue;
    errors.push(
      ...validatePodVolumeDeclarations(doc, {
        overlayName: "infra/homeserver/k3s",
        kind: hdr.kind,
        name: hdr.name,
      }),
    );
  }

  const baseKustomization = readFileSync(path.join(repoRoot, "infra/gitops/base/kustomization.yaml"), "utf8");
  if (/\/spec\/jobTemplate\/spec\/template\/spec\/(?:containers\/\d+\/env\/\d+|volumes\/\d+)/u.test(baseKustomization)) {
    errors.push("infra/gitops/base/kustomization.yaml: fragile positional array-index JSON patch on CronJob env/volumes is forbidden; use name-matched Strategic Merge Patch");
  }

  const baseRendered = renderKustomize("infra/gitops/base", { repoRoot, kubectlBin });
  errors.push(...validateRenderedOverlay(baseRendered, { overlayName: "infra/gitops/base", mode: "single-node" }));

  const singleRendered = renderKustomize("infra/gitops/overlays/single-node", { repoRoot, kubectlBin });
  errors.push(...validateRenderedOverlay(singleRendered, { overlayName: "infra/gitops/overlays/single-node", mode: "single-node" }));

  const multiRendered = renderKustomize("infra/gitops/overlays/multi-node", { repoRoot, kubectlBin });
  errors.push(...validateRenderedOverlay(multiRendered, { overlayName: "infra/gitops/overlays/multi-node", mode: "multi-node" }));

  const secretsRendered = renderKustomize("infra/gitops/secrets", { repoRoot, kubectlBin });
  for (const doc of splitYamlDocuments(secretsRendered)) {
    const hdr = extractDocHeader(doc);
    if (hdr.kind === "Secret" && !/^sops:/m.test(doc)) {
      errors.push(`infra/gitops/secrets: unencrypted Secret ${hdr.name} detected`);
    }
  }

  const clusterRendered = renderKustomize("infra/gitops/clusters/homeserver", { repoRoot, kubectlBin });
  errors.push(...validateClusterSyncBundle(clusterRendered, { repoRoot, kubectlBin }));

  errors.push(...scanGitopsTreeHygiene(path.join(repoRoot, "infra/gitops")));

  const policyPath = path.join(repoRoot, "infra/gitops/policy.json");
  const policy = JSON.parse(readFileSync(policyPath, "utf8"));
  if (policy.schemaVersion !== "HOMESERVER_K3S_GITOPS_POLICY_V1") {
    errors.push(`infra/gitops/policy.json: unexpected schemaVersion ${String(policy.schemaVersion)}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    counts: {
      legacyK3s: splitYamlDocuments(legacyRendered).length,
      base: splitYamlDocuments(baseRendered).length,
      singleNode: splitYamlDocuments(singleRendered).length,
      multiNode: splitYamlDocuments(multiRendered).length,
      clusterSync: splitYamlDocuments(clusterRendered).length,
      secrets: splitYamlDocuments(secretsRendered).length,
    },
  };
}

if (isMainModule(import.meta.url)) {
  const result = validateAllGitopsTargets();
  if (!result.ok) {
    for (const err of result.errors) {
      process.stderr.write(`GITOPS_VALIDATION_ERROR: ${err}\n`);
    }
    process.exit(1);
  }
  process.stdout.write(
    `gitops manifests verified: legacy=${result.counts.legacyK3s} base=${result.counts.base} single-node=${result.counts.singleNode} multi-node=${result.counts.multiNode} cluster-sync=${result.counts.clusterSync} secrets=${result.counts.secrets}\n`,
  );
}
