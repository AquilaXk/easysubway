import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  renderKustomize,
  scanGitopsTreeHygiene,
  splitYamlDocuments,
  validateAllGitopsTargets,
  validatePodVolumeDeclarations,
  validateRenderedOverlay,
} from "./validate-gitops-manifests.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("all declarative GitOps overlays, cluster sync manifests, and policy pass validation cleanly", () => {
  const result = validateAllGitopsTargets({ repoRoot });
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.ok(result.counts.singleNode >= 50);
  assert.ok(result.counts.multiNode > result.counts.singleNode);
  assert.ok(result.counts.clusterSync >= 8);
});

test("single-node and multi-node rendered overlays fail closed on plaintext secrets, unpinned images, placeholders, and single-node hazards", () => {
  const validSingle = renderKustomize("infra/gitops/overlays/single-node", { repoRoot });
  assert.deepEqual(validateRenderedOverlay(validSingle, { overlayName: "fixture", mode: "single-node" }), []);

  // 1. Plaintext Secret without sops metadata must fail closed.
  const withPlaintextSecret = `${validSingle}\n---\napiVersion: v1\nkind: Secret\nmetadata:\n  name: leaked\n  namespace: easysubway\nstringData:\n  foo: bar\n`;
  const secretErrors = validateRenderedOverlay(withPlaintextSecret, { overlayName: "fixture", mode: "single-node" });
  assert.ok(secretErrors.some((e) => /plaintext Secret/.test(e)));

  // 2. Mutable image tag must fail closed.
  const withMutableTag = validSingle.replace(/@sha256:[a-f0-9]{64}/, ":latest");
  const imageErrors = validateRenderedOverlay(withMutableTag, { overlayName: "fixture", mode: "single-node" });
  assert.ok(imageErrors.some((e) => /unpinned container image/.test(e)));

  // 3. Unresolved runtime placeholder must fail closed.
  const withPlaceholder = `${validSingle}\n# __BACKEND_IMAGE__\n`;
  const phErrors = validateRenderedOverlay(withPlaceholder, { overlayName: "fixture", mode: "single-node" });
  assert.ok(phErrors.some((e) => /unresolved runtime placeholder/.test(e)));

  // 4. Unsatisfiable required anti-affinity or HPA on single-node must fail closed.
  const withHardAntiAffinity = `${validSingle}\n# requiredDuringSchedulingIgnoredDuringExecution\n`;
  const affinityErrors = validateRenderedOverlay(withHardAntiAffinity, { overlayName: "fixture", mode: "single-node" });
  assert.ok(affinityErrors.some((e) => /required anti-affinity/.test(e)));

  // 5. Cluster-scoped ClusterRole leaking into workload overlay must fail closed.
  const withClusterRole = `${validSingle}\n---\napiVersion: rbac.authorization.k8s.io/v1\nkind: ClusterRole\nmetadata:\n  name: excessive\n`;
  const rbacErrors = validateRenderedOverlay(withClusterRole, { overlayName: "fixture", mode: "single-node" });
  assert.ok(rbacErrors.some((e) => /cluster-scoped resource/.test(e)));
});

test("rendered pod volumes declare a single volume type, mounts resolve, and alertmanager mounts the receiver Secret", () => {
  const validSingle = renderKustomize("infra/gitops/overlays/single-node", { repoRoot });
  const alertmanagerDoc = splitYamlDocuments(validSingle).find(
    (doc) => /^kind: Deployment$/m.test(doc) && /^  name: alertmanager$/m.test(doc),
  );
  assert.ok(alertmanagerDoc, "single-node overlay must render Deployment/alertmanager");
  assert.match(
    alertmanagerDoc,
    /volumes:\n\s+- name: receiver-config\n\s+secret:\n\s+secretName: alertmanager-receiver-config/,
  );
  assert.match(alertmanagerDoc, /- mountPath: \/etc\/alertmanager\/config\n\s+name: receiver-config/);
  assert.doesNotMatch(alertmanagerDoc, /\n\s+- name: config\n\s+(?:configMap|secret):/);

  const dualVolumeDoc = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: dual-volume
  namespace: easysubway
spec:
  template:
    spec:
      containers:
        - name: app
          volumeMounts:
            - mountPath: /etc/app
              name: config
      volumes:
        - name: config
          configMap:
            name: legacy-config
          secret:
            secretName: receiver-config
`;
  const dualErrors = validatePodVolumeDeclarations(dualVolumeDoc, {
    overlayName: "fixture",
    kind: "Deployment",
    name: "dual-volume",
  });
  assert.ok(dualErrors.some((e) => /declares multiple volume types: configMap, secret/.test(e)));

  const danglingMountDoc = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: dangling-mount
  namespace: easysubway
spec:
  template:
    spec:
      containers:
        - name: app
          volumeMounts:
            - mountPath: /etc/app
              name: config
      volumes:
        - name: receiver-config
          secret:
            secretName: receiver-config
`;
  const danglingErrors = validatePodVolumeDeclarations(danglingMountDoc, {
    overlayName: "fixture",
    kind: "Deployment",
    name: "dangling-mount",
  });
  assert.ok(danglingErrors.some((e) => /volumeMount references undefined volume config/.test(e)));

  const overlayErrors = validateRenderedOverlay(`${validSingle}\n---\n${danglingMountDoc}`, {
    overlayName: "fixture",
    mode: "single-node",
  });
  assert.ok(overlayErrors.some((e) => /volumeMount references undefined volume config/.test(e)));
});

test("scanGitopsTreeHygiene rejects unencrypted tracked Secret YAML, remote kustomization URLs, and tracked Markdown", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gitops-hygiene-"));
  try {
    mkdirSync(path.join(dir, "secrets"), { recursive: true });
    writeFileSync(
      path.join(dir, "secrets", "bad.yaml"),
      "apiVersion: v1\nkind: Secret\nmetadata:\n  name: bad\nstringData:\n  token: abc\n",
      "utf8",
    );
    writeFileSync(
      path.join(dir, "kustomization.yaml"),
      "apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n  - https://example.invalid/remote.yaml\n",
      "utf8",
    );
    writeFileSync(path.join(dir, "notes.md"), "# forbidden\n", "utf8");
    const errors = scanGitopsTreeHygiene(dir);
    assert.ok(errors.some((e) => /unencrypted Secret manifest/.test(e)));
    assert.ok(errors.some((e) => /remote HTTP\/HTTPS resource forbidden/.test(e)));
    assert.ok(errors.some((e) => /tracked Markdown file is forbidden/.test(e)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("backend Deployment는 backend-env 뒤에 journey-runtime ConfigMap envFrom을 두어 공개 런타임 키를 덮어쓰고 해시 주석으로 롤링한다", () => {
  const singleRendered = renderKustomize("infra/gitops/overlays/single-node", { repoRoot });
  const docs = splitYamlDocuments(singleRendered);
  const backend = docs.find((doc) => /^kind: Deployment$/m.test(doc) && /^  name: backend$/m.test(doc));
  const configMap = docs.find((doc) => /^kind: ConfigMap$/m.test(doc) && /^  name: journey-runtime$/m.test(doc));
  assert.ok(backend, "single-node overlay must render Deployment/backend");
  assert.ok(configMap, "single-node overlay must render ConfigMap/journey-runtime");
  const keys = [...configMap.matchAll(/^  (EASYSUBWAY_JOURNEY_V3_[A-Z0-9_]+): /gmu)].map((match) => match[1]);
  assert.equal(keys.length, 11);
  assert.match(
    backend,
    /envFrom:\n\s+- secretRef:\n\s+name: backend-env\n\s+- configMapRef:\n\s+name: journey-runtime/u,
    "backend must source journey-runtime from envFrom after backend-env so it overrides equal keys",
  );
  for (const key of keys) {
    assert.doesNotMatch(backend, new RegExp(`- name: ${key}\\n`, "u"), `backend must not pin ${key} as an explicit env override`);
  }
  assert.doesNotMatch(backend, /configMapKeyRef:/u);
  assert.match(backend, /easysubway\.io\/journey-runtime-sha256: [a-f0-9]{64}/u);
});

test("CronJob 패치는 위치 인덱스 JSON 패치 대신 이름 기반 Strategic Merge Patch로 MINIO_BACKUP_TARGET과 backups PVC를 교체한다", () => {
  const baseKustomization = readFileSync(path.join(repoRoot, "infra/gitops/base/kustomization.yaml"), "utf8");
  assert.doesNotMatch(
    baseKustomization,
    /\/spec\/jobTemplate\/spec\/template\/spec\/(?:containers\/\d+\/env\/\d+|volumes\/\d+)/u,
  );
  const rendered = renderKustomize("infra/gitops/overlays/single-node", { repoRoot });
  const docs = splitYamlDocuments(rendered);
  for (const cjName of ["object-storage-backup", "object-storage-restore-rehearsal"]) {
    const cj = docs.find((doc) => /^kind: CronJob$/m.test(doc) && new RegExp(`^  name: ${cjName}$`, "m").test(doc));
    assert.ok(cj, `missing CronJob/${cjName}`);
    assert.match(cj, /name: MINIO_BACKUP_TARGET\n\s+value: object-storage-backups/u);
    assert.match(cj, /name: backups\n\s+persistentVolumeClaim:\n\s+claimName: object-storage-backups/u);
    assert.doesNotMatch(cj, /__MINIO_BACKUP_/u);
  }

  // validateRenderedOverlay itself must fail closed if MINIO_BACKUP_TARGET, HOME/MC_CONFIG_DIR,
  // Deployment/backend envFrom order, or journey-runtime secret hygiene is violated.
  const wrongTarget = rendered.replace(
    /name: MINIO_BACKUP_TARGET\n(\s+)value: object-storage-backups/,
    "name: MINIO_BACKUP_TARGET\n$1value: wrong-bucket",
  );
  assert.notEqual(wrongTarget, rendered);
  assert.ok(
    validateRenderedOverlay(wrongTarget, { overlayName: "fixture", mode: "single-node" }).some((e) =>
      /MINIO_BACKUP_TARGET=object-storage-backups/.test(e),
    ),
  );

  const clobberedHome = rendered.replaceAll(
    /name: HOME\n(\s+)value: \/tmp/g,
    "name: HOME\n$1value: object-storage-backups",
  );
  assert.notEqual(clobberedHome, rendered);
  assert.ok(
    validateRenderedOverlay(clobberedHome, { overlayName: "fixture", mode: "single-node" }).some((e) =>
      /HOME=\/tmp and MC_CONFIG_DIR=\/tmp\/mc/.test(e),
    ),
  );

  const reversedEnvFrom = rendered.replace(
    /(envFrom:\n)(\s+)(- secretRef:\n\s+name: backend-env\n)\2(- configMapRef:\n\s+name: journey-runtime)/,
    (_, head, indent, secretRef, configMapRef) => `${head}${indent}${configMapRef}\n${indent}${secretRef.trimEnd()}`,
  );
  assert.notEqual(reversedEnvFrom, rendered);
  assert.ok(
    validateRenderedOverlay(reversedEnvFrom, { overlayName: "fixture", mode: "single-node" }).some((e) =>
      /secretRef backend-env followed by configMapRef journey-runtime/.test(e),
    ),
  );

  const leakedTokenCm = docs
    .map((doc) =>
      /^kind: ConfigMap$/m.test(doc) && /^  name: journey-runtime$/m.test(doc)
        ? doc.replace(/^data:\n/m, "data:\n  EASYSUBWAY_JOURNEY_V3_READINESS_SERVICE_TOKEN: leaked\n")
        : doc,
    )
    .join("\n---\n");
  assert.notEqual(leakedTokenCm, docs.join("\n---\n"));
  assert.ok(
    validateRenderedOverlay(leakedTokenCm, { overlayName: "fixture", mode: "single-node" }).some((e) =>
      /must not contain secret token or credential keys/.test(e),
    ),
  );
});

test("Platform CI and justfile wire the GitOps manifest validation guard", () => {
  const platformCi = readFileSync(path.join(repoRoot, ".github/workflows/platform-ci.yml"), "utf8");
  assert.match(platformCi, /node --test tools\/platform\/gitops-manifests\.test\.mjs/);
  assert.match(platformCi, /node tools\/platform\/validate-gitops-manifests\.mjs/);

  const justfile = readFileSync(path.join(repoRoot, "justfile"), "utf8");
  assert.match(justfile, /node tools\/platform\/validate-gitops-manifests\.mjs/);
});
