set shell := ["bash", "-euo", "pipefail", "-c"]

# List available recipes
default:
    @just --list

# Run core repository contract, boundary, anti-cheat, and workflow checks
check-ci:
    node tools/ci/check-contracts.mjs --workspace contracts/workspaces/hub.json --current-only --local-contracts-only
    node tools/ci/check-boundaries.mjs
    node tools/repo/refresh-documentation-fragment.mjs --worktree --check
    node tools/ci/guard-anti-cheat.mjs
    node --test tools/ci/workflow-security-lint.test.mjs tools/ci/setup-node-pinned.test.mjs

# Run backend Gradle tests (Java 21) and backend Node contracts
backend-test:
    cd backend && ./gradlew test --no-daemon
    node --test backend/tools/*.test.mjs tools/routes/*.test.mjs tools/realtime/*.test.mjs

# Run Flutter analyze, format check, host tests, and mobile Node contracts
mobile-test:
    cd apps/mobile && dart format --output=none --set-exit-if-changed lib test && flutter analyze && flutter test
    node --test tools/mobile/*.test.mjs

# Verify datapack test discovery, anti-cheat guard, and datapack unit suites
datapack-verify:
    node tools/ci/data-test-discovery.mjs verify
    node tools/ci/guard-datapack-anti-cheat.mjs
    node --test tools/datapack/*.test.mjs tools/datapack/lib/*.test.mjs

# Run datapack auto-publish renewal guards and workflow contracts locally
datapack-auto-precheck:
    node tools/ci/precheck-datapack-auto-publish.mjs

# Run scheduled source-refresh guards (main re-baseline, KASI holiday fallback, Seoul follow-up, timeout budget) locally
schedule-refresh-precheck:
    node tools/ci/precheck-schedule-refresh.mjs

# Validate homeserver k3s manifests, Prometheus alert rules, and deploy scripts
k3s-validate:
    promtool check rules infra/homeserver/k3s/alerts.yml
    promtool test rules infra/homeserver/k3s/alerts.test.yml
    bash -n tools/deploy/homeserver-k8s-deploy.sh tools/deploy/homeserver-k8s-observability-deploy.sh tools/deploy/rotate-homeserver-deployer-token.sh tools/platform/bootstrap-homeserver-k3s.sh tools/ops/sync-actions-env-secret.sh
    python3 -m py_compile tools/deploy/homeserver-journey-helper.py tools/deploy/lib/inspect-alertmanager-receiver.py
    node --test tools/platform/homeserver-deploy.test.mjs tools/platform/homeserver-k3s.test.mjs tools/platform/homeserver-token-rotate.test.mjs

# Validate homeserver k3s Kustomize resource index and GitOps manifest rendering
k3s-kustomize-check:
    kubectl kustomize infra/homeserver/k3s >/dev/null
    node tools/platform/validate-gitops-manifests.mjs
    node --test tools/platform/homeserver-k3s.test.mjs --test-name-pattern "kustomization"
    node --test tools/platform/gitops-manifests.test.mjs

# Run release governance, ops, and security test suites
release-test:
    node --test tools/release/*.test.mjs tools/ops/*.test.mjs tools/security/*.test.mjs
