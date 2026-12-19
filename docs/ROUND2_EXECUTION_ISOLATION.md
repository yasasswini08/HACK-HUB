# Round 2 Isolated Execution Worker — Deployment & Environment Guide

## Current Security Posture (Fail-Closed)

HackHub's Node.js API backend **never** executes untrusted student repository code in-process. All Round 2 repository execution jobs are dispatched exclusively to the remote `execution-worker` service (`EXECUTION_WORKER_URL`).

The `execution-worker` inspects its runtime isolation capabilities at startup via [`execution-worker/security/isolationRuntime.js`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js):

| Mode | Condition | Untrusted Execution Allowed? |
| --- | --- | --- |
| `docker_container` | Docker daemon reachable, verified sandbox image (`SANDBOX_CONTAINER_IMAGE`, default `hackhub-sandbox:latest`) present, AND `DOCKER_EXECUTION_VERIFIED=true` | Yes (per-job `--network=none`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, UID `10001:10001` container session via `sandboxRunner.js` + `processManager.js`) |
| `docker_detected_not_verified` | Docker daemon reachable, but sandbox image missing or `DOCKER_EXECUTION_VERIFIED` is not `"true"` | **No — fails closed (`HTTP 503 ENVIRONMENT_UNAVAILABLE`)** |
| `container_self` | Dedicated ephemeral container/microVM host with `EXECUTION_ISOLATION_MODE=container_self` AND `CONTAINER_ISOLATION_VERIFIED=true` | Yes (verified externally at host/microVM boundary) |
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
> **Strict Offline `--network=none` Policy:** Every per-job `hackhub-sandbox:latest` container executes strictly with `--network=none` after host-side SSRF-safe `git clone`. HackHub **never** enables unrestricted outbound networking to let `pip install`, `npm install`, `mvn`, or `gradle` download arbitrary packages during untrusted execution; repositories requiring uncached remote dependencies fail during installation under strict offline isolation.

> [!NOTE]
> **Docker CLI Discovery & Fail-Closed Production Gate:** Host `docker` CLI commands resolve `DOCKER_BIN` (if configured), standard `PATH`, and macOS `/Applications/Docker.app/Contents/Resources/bin` cleanly while isolating student container `env` (`--env-file`) from host credentials. Keeping `DOCKER_EXECUTION_VERIFIED=false` remains mandatory unless deploying onto a verified production isolation host.

## Why Render Free-Tier `runtime: node` Is Marked `BLOCKED`

The blueprint in [`render.yaml`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/render.yaml) configures `hackhub-execution-worker` on Render free-tier `runtime: node`, which has:
- No Docker daemon, gVisor, or Firecracker microVM runtime.
- No Java/Maven/Gradle or headless Chromium/Playwright binaries.
- Shared process environment without read-only rootfs or egress firewall isolation.

Therefore, `render.yaml` explicitly sets `EXECUTION_ISOLATION_MODE=unavailable` and `CONTAINER_ISOLATION_VERIFIED="false"` so the worker fails closed instead of running untrusted code unsafely.

## Provisioning a Truly Isolated Execution Host

Build and deploy [`execution-worker/Dockerfile`](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile) onto an isolated container/microVM platform such as:

- **Fly.io Machines** (Firecracker microVMs per job / worker)
- **AWS ECS Fargate** (non-root task, restrictive egress security group, read-only rootfs)
- **Google Cloud Run / GCE COS** with **gVisor (`runsc`)**

Example container build & local hardened verification (on a host with Docker installed):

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
  -e EXECUTION_ISOLATION_MODE=container_self \
  -e CONTAINER_ISOLATION_VERIFIED=true \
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
- `EXECUTION_ISOLATION_MODE` / `CONTAINER_ISOLATION_VERIFIED` — see table above.
