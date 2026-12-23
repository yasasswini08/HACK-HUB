# Round 2 Isolated Execution Worker — Deployment & Environment Guide

## Current Security Posture (Fail-Closed)

HackHub's Node.js API backend **never** executes untrusted student repository code in-process. All Round 2 repository execution jobs are dispatched exclusively to the remote `execution-worker` service (`EXECUTION_WORKER_URL`).

The `execution-worker` inspects its runtime isolation capabilities at startup via [`execution-worker/security/isolationRuntime.js`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js):

| Mode | Condition | Untrusted Execution Allowed? |
| --- | --- | --- |
| `docker_container` | Docker daemon reachable, verified sandbox image (`SANDBOX_CONTAINER_IMAGE`, default `hackhub-sandbox:latest`) present, AND `DOCKER_EXECUTION_VERIFIED=true` | Yes (per-job `--network=none`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, UID `10001:10001` container session via `sandboxRunner.js` + `processManager.js`) |
| `docker_detected_not_verified` | Docker daemon reachable, but sandbox image missing or `DOCKER_EXECUTION_VERIFIED` is not `"true"` | **No — fails closed (`HTTP 503 ENVIRONMENT_UNAVAILABLE`)** |
| `container_self` | Single-job disposable microVM **only** (`EXECUTION_ISOLATION_MODE=container_self`, `CONTAINER_ISOLATION_VERIFIED=true`, `CONTAINER_SELF_ISOLATION_SCOPE=disposable_per_job_microvm`, `MAX_CONCURRENT_JOBS=1`). Ordinary / shared-UID multi-job `container_self` is rejected (`container_self_shared_uid_rejected`). | **Restricted:** Same-UID processes inside a microVM can still read worker `/proc/<pid>/environ`, so `docker_container` is required for production or per-job ephemeral credentials outside the microVM must be used. |
| `local_dev_unisolated` | Non-production ONLY with explicit `ALLOW_UNISOLATED_LOCAL_EXECUTION=true` | Dev/test only |
| `unavailable` | Default when neither Docker executor nor verified container isolation exists (including Render free-tier `runtime: node`) | **No — returns HTTP `503 ENVIRONMENT_UNAVAILABLE`** |

> [!NOTE]
> **Phase 4 Per-Job Container Lifecycle (`docker_container`):**
> - Every untrusted job running in `docker_container` mode starts one dedicated container session (`startContainerSession` via `docker run -d` using `buildHardenedDockerArgs` and `0600` `--env-file`) immediately after `git clone`. If container initialization fails, the job terminates immediately with `SANDBOX_INITIALIZATION_FAILED` and **never** falls back to host execution.
> - All adapters (`PythonAdapter`, `NodeJsExpressAdapter`, `NodeJsViteAdapter`, `NextJsAdapter`, `JavaAdapter`, `StaticHtmlAdapter`, `MultiServiceAdapter`) route both short-lived commands (`runCommand`) and long-running servers (`spawnLongRunning`) through `security/processManager.js` (`docker exec` inside the container namespace). Direct `child_process.spawn()` calls inside adapters have been eliminated.
> - HTTP health checking and safe GET API probing (`services/healthChecker.js`) run **inside the `--network=none` container namespace** via `docker exec <container> node -e ...` against loopback `127.0.0.1:<port>`, without publishing host ports or weakening `--network=none`.
> - Timeouts, cancellation (`/cancel/:jobId`), and `finally` cleanup execute `cancelJobProcesses` + `stopContainerSession` (`docker rm -f <container>`), release all allocated ports (including secondary `MultiServiceAdapter` ports), and remove temporary sandboxes and `0600` env files.

## Supported & Missing Runtime Toolchains

HackHub separates the **Execution Worker HTTP service image** ([`execution-worker/Dockerfile`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile)) from the **dedicated multi-runtime per-job Sandbox image** ([`execution-worker/Dockerfile.sandbox`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile.sandbox), built from isolated empty context `execution-worker/sandbox-context/` with zero worker code, backend source, or `.env` secrets):

| Ecosystem / Tool | Included in Worker (`Dockerfile`)? | Included in Sandbox (`Dockerfile.sandbox` -> `hackhub-sandbox:latest`)? | Offline (`--network=none`) & Isolation Notes |
| --- | --- | --- | --- |
| Node.js 20 (`node`, `npm`, `npx`) | **Yes** | **Yes** | Zero-dependency Node apps and local/cached packages run offline. Uncached `npm install`/`ci` fails cleanly under `--network=none`. |
| `pnpm` / `yarn` | **No** | **Yes** | Pre-installed globally (`pnpm@9.15.4`, `yarn@1.22.22`) so no Corepack network fetch is needed at runtime. |
| Python 3 (`python3`, `venv`, `pip`) | **Yes** | **Yes** | Isolated `.venv_sandbox` in writable `/workspace`; stdlib/vendored code runs cleanly. Uncached `requirements.txt` requiring PyPI fails under strict `--network=none`. |
| Static HTML/CSS/JS | **Yes** | **Yes** | Served safely inside container via `StaticHtmlAdapter` (`node -e`) with `realpath` symlink checks. |
| Java 17 (`java`, `javac`), Maven (`mvn`), Gradle (`gradle`) | **No** | **Yes** | Native ARM64/AMD64 OpenJDK 17 (`default-jdk-headless`), Maven, and Gradle `8.10.2` (SHA-256 verified). Gradle uses `GRADLE_USER_HOME=/workspace/.gradle-cache` + `--no-daemon` while keeping `/tmp` & `/home/hackhub` mounted `noexec`. Uncached remote Maven/Gradle artifacts fail under `--network=none`. |
| Playwright / Chromium browser | **No** | **No** | Omitted intentionally; under strict `--network=none` per-job containers without host port forwarding, browser screenshots are skipped with an explicit limitation while in-container HTTP health/API probes run. |
| `execution-worker/package-lock.json` | **Missing** | N/A | Worker `Dockerfile` falls back to `npm install --omit=dev --ignore-scripts`; commit `package-lock.json` for deterministic worker builds. |

> [!IMPORTANT]
> **Strict Offline `--network=none` & SSRF-Filtered Install Proxy Policy:** Every per-job `hackhub-sandbox:latest` container executes strictly with `--network=none` after host-side SSRF-safe `git clone`. By default `EXECUTION_ALLOW_INSTALL_NETWORK=false` (fail closed on uncached registry downloads). When an operator explicitly sets `EXECUTION_ALLOW_INSTALL_NETWORK=true`, dependency installation never uses unrestricted `--network=bridge`: the worker validates manifests/configs (including ancestor directories and declared `package.json` `workspaces`), fails closed on `pnpm`, `yarn`, `setup.py`/`pyproject.toml`, and `JavaAdapter` (`Maven`/`Gradle`), and supports only `npm` (`package.json` / `package-lock.json`) and Python `requirements.txt` (`--only-binary=:all:`) over an ephemeral `--driver bridge --internal` Docker network + hardened, mountless, secret-free `hackhub-sandbox:latest` HTTPS `CONNECT` proxy sidecar (`registry.npmjs.org`, `pypi.org`, `files.pythonhosted.org`). Polling host-side workspace disk checks (`SANDBOX_DISK_QUOTA_MB` / `250 MB`) supplement container `tmpfs` caps as a soft safeguard rather than a hard kernel filesystem quota. If the proxy cannot start cleanly, installation fails closed with an explicit `environmentLimitation`.

> [!NOTE]
> **Docker CLI Discovery & Fail-Closed Production Gate:** Host `docker` CLI commands resolve `DOCKER_BIN` (if configured), standard `PATH`, and macOS `/Applications/Docker.app/Contents/Resources/bin` cleanly while isolating student container `env` (`--env-file`) from host credentials. Keeping `DOCKER_EXECUTION_VERIFIED=false` remains mandatory unless deploying onto a verified production isolation host.

## Why Render Free-Tier `runtime: node` Is Marked `BLOCKED`

The blueprint in [`render.yaml`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/render.yaml) configures `hackhub-execution-worker` on Render free-tier `runtime: node`, which has:
- No Docker daemon, gVisor, or Firecracker microVM runtime.
- No Java/Maven/Gradle or headless Chromium/Playwright binaries.
- Shared process environment without read-only rootfs or egress firewall isolation.

Therefore, `render.yaml` explicitly sets `EXECUTION_ISOLATION_MODE=unavailable` and `CONTAINER_ISOLATION_VERIFIED="false"` so the worker fails closed instead of running untrusted code unsafely.

## Provisioning a Truly Isolated Execution Host

> [!CAUTION]
> **Do NOT use shared-UID `container_self` for multi-tenant student execution:** Sanitizing child `process.env` (`envSanitizer.js`) is **not** a security boundary against arbitrary code running as the same OS UID (`10001`). Same-UID student processes in a single worker container can read worker secrets, open sockets/files, or inspect concurrent jobs via `/proc` or filesystem paths. Always deploy either **dedicated Docker-per-job isolation** or a **genuinely disposable single-job microVM**.

### Recommended Production Architecture — Dedicated Docker-Per-Job Execution Host (`docker_container`)

Run `execution-worker` on an isolated Linux VM or bare-metal Docker host where each student job spawns its own ephemeral `--network=none`, `--read-only`, `--cap-drop=ALL`, UID `10001:10001` `hackhub-sandbox:latest` container (never mount the Docker socket inside student containers; keep `DOCKER_EXECUTION_VERIFIED=false` in checked-in config and enable `DOCKER_EXECUTION_VERIFIED=true` only after verifying host firewalling and image provenance):

- Student code runs in a separate PID and mount namespace from the worker process, so `EXECUTION_WORKER_SECRET` in the worker's `/proc/<pid>/environ` and memory is inaccessible to student processes.
- Pre-build `hackhub-sandbox:latest` from [`execution-worker/Dockerfile.sandbox`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile.sandbox) using an empty build context.
- Block worker-host access to cloud instance metadata (`169.254.169.254`), private VPC endpoints, and backend internal services via host firewall / `DOCKER-USER` iptables rules (mandatory if `EXECUTION_ALLOW_INSTALL_NETWORK=true` is enabled for the sidecar install proxy).
- Run `EXECUTION_ISOLATION_MODE=docker`, `DOCKER_EXECUTION_VERIFIED=true`, `SANDBOX_CONTAINER_IMAGE=hackhub-sandbox:latest`, `EXECUTION_ALLOW_INSTALL_NETWORK=false` (or `true` only with host firewall egress rules).

### Restricted Alternative — Disposable Single-Job MicroVM (`container_self`)

Shared-UID `container_self` is rejected in production (`container_self_shared_uid_rejected`). Even inside a single-job Firecracker/microVM configured with `MAX_CONCURRENT_JOBS=1`, `EXECUTION_ISOLATION_MODE=container_self`, `CONTAINER_ISOLATION_VERIFIED=true`, and `CONTAINER_SELF_ISOLATION_SCOPE=disposable_per_job_microvm`, student processes run under the worker UID (`10001`) and can read `/proc/<worker_pid>/environ` and worker memory inside that microVM. Consequently, disposable microVM mode **must only** be used with short-lived per-job callback credentials or a separate secret-handling proxy outside the microVM — never a shared long-lived `EXECUTION_WORKER_SECRET`.

Example disposable single-job microVM launch (destroyed immediately after job completion):

```bash
docker build -t hackhub-execution-worker ./execution-worker
docker run --rm \
  --read-only \
  --cap-drop=ALL \
  --security-opt=no-new-privileges \
  --user=10001:10001 \
  --cpus=1.0 \
  --memory=1024m \
  --pids-limit=128 \
  --tmpfs /tmp:rw,noexec,nosuid,size=512m \
  -p 5050:5050 \
  -e NODE_ENV=production \
  -e EXECUTION_WORKER_SECRET="<strong-random-secret>" \
  -e ALLOWED_ORIGINS="https://your-backend-origin" \
  -e BACKEND_INTERNAL_URL="https://your-backend-origin/api/internal/executions" \
  -e MAX_CONCURRENT_JOBS=1 \
  -e EXECUTION_ISOLATION_MODE=container_self \
  -e CONTAINER_ISOLATION_VERIFIED=true \
  -e CONTAINER_SELF_ISOLATION_SCOPE=disposable_per_job_microvm \
  hackhub-execution-worker
```

> **Note:** Verify network egress rules at the host/VPC firewall layer so student code cannot reach internal backend endpoints, cloud metadata (`169.254.169.254`), or private RFC1918 networks.

## Required Environment Variables (Do Not Commit Secrets)

### Backend (`HackHub-AI-backend-comms/HackHub-AI`)
- `JWT_SECRET` — strong random JWT signing secret (no hardcoded fallback).
- `GITHUB_TOKEN_ENCRYPTION_KEY` — distinct secret (`>= 16` chars, MUST NOT equal `JWT_SECRET`) used for AES-256-GCM encryption of GitHub private-repo OAuth tokens.
- `EXECUTION_WORKER_URL` — full URL (`https://...` or `http://127.0.0.1:5050` in dev) pointing to the execution worker.
- `EXECUTION_WORKER_SECRET` — shared secret matching the worker's `EXECUTION_WORKER_SECRET`.
- `BACKEND_INTERNAL_URL` — reachable callback URL ending in `/api/internal/executions`.
- `PYTHON_AI_SERVICE_KEY` — MUST match `SERVICE_API_KEY` on `python-ai-service`.

### Python AI Service (`HackHub-AI-backend-comms/python-ai-service`)
- `SERVICE_API_KEY` — MUST match `PYTHON_AI_SERVICE_KEY` on the Node backend.
- `GEMINI_API_KEY` / `GROK_API_KEY` / `XAI_API_KEY` — optional; when absent or failing, Round 2 reports explicitly emit `analysisMode: "heuristic_fallback"` instead of claiming LLM evaluation.

### Execution Worker (`execution-worker`)
- `EXECUTION_WORKER_SECRET` — required in production (worker fails closed with HTTP `503` if unset).
- `ALLOWED_ORIGINS` — comma-separated list of authorized backend origins.
- `BACKEND_INTERNAL_URL` — callback URL allowlist entry.
- `MAX_CONCURRENT_JOBS` — optional cap (default `2`, returns HTTP `429` when saturated).
- `EXECUTION_ISOLATION_MODE` / `CONTAINER_ISOLATION_VERIFIED` / `CONTAINER_SELF_ISOLATION_SCOPE` / `DOCKER_EXECUTION_VERIFIED` / `EXECUTION_ALLOW_INSTALL_NETWORK` — see table above.
