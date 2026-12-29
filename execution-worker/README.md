# HackHub AI — Execution Worker & Universal Sandbox Platform

The **HackHub Execution Worker** (`execution-worker`) is the isolated project validation, dependency installation, compilation, test execution, runtime health-check, and live preview microservice for HackHub Round 2 submissions.

It runs as an independent service communicating with the HackHub backend (`HackHub-AI-backend-comms/HackHub-AI`), executing untrusted student repositories inside hardened per-job Docker containers (`hackhub-sandbox:latest`) with fail-closed security boundaries.

---

## 1. Architecture

```text
  Student / Judge Browser (hackhub-ai-frontend-comms)
          │  REST + Authenticated Scoped Preview Proxy (?pt=<HMAC>)
          ▼
  HackHub Backend (HackHub-AI-backend-comms/HackHub-AI)
    ├─ executionRoutes.js (/api/judge/submissions/:id/executions, /api/judge/executions/pools, /worker/health, ...)
    ├─ submissionRoutes.js (/api/submissions/executions/*)
    ├─ internalExecutionRoutes.js (/api/internal/executions/progress|complete, /workers/register|heartbeat)
    ├─ workerRegistryService.js (HMAC/nonce replay-safe worker capability registry & atomic slot/RAM/disk reservations)
    ├─ executionSchedulerService.js (deterministic routing across standard, scientific & gpu pools)
    └─ executionService.js (dispatch, SSRF/RBAC, worker health, preview token signing & proxy, student sanitization)
          │  X-Execution-Secret + X-Worker-Timestamp/Nonce/Signature
          ▼
  HackHub Execution Worker Pools (`standard` | `scientific` | `gpu`)
    ├─ workerCapabilities.js (capability advertisement, system lib & GPU probes, image allowlist/digest checks)
    ├─ projectClassifier.js + repoIntelligence.js + runtimeMetadata.js (scientific/geospatial/GPU/DB classification)
    ├─ resourcePlanner.js (9-profile manifest estimator & disk/memory/scratch preflight)
    ├─ serviceOrchestrator.js + MultiServiceAdapter (ephemeral Redis, multi-backend wiring, background workers)
    ├─ dependencyCache.js (namespace-isolated LRU host cache w/ SHA-256 checksums, symlink strip & TTL)
    ├─ security/installProxy.js (ephemeral --internal network SSRF-filtered CONNECT proxy sidecar)
    └─ services/previewSessionManager.js (lease-managed HTTP forwarding over container/loopback ports)
          │
          ▼
  Disposable Per-Job Sandbox (`hackhub-sandbox:latest` | `Dockerfile.scientific`)
    └─ --read-only --network=none --cap-drop=ALL --security-opt=no-new-privileges --user=10001:10001
```

Key architectural guarantees:
- **Fail-closed isolation**: Production and staging refuse in-process student code execution if Docker isolation is not verified (`getIsolationCapabilities()`).
- **Zero student repository mutations**: Student source repositories, `requirements.txt`, `pyproject.toml`, and manifests are never permanently altered upstream.
- **No direct internet from runtime containers**: Runtime containers always use `--network=none`. Dependency fetches (when `EXECUTION_ALLOW_INSTALL_NETWORK=true`) happen only inside an ephemeral `--internal` container routed through the SSRF-filtered CONNECT proxy sidecar (`installProxy.js`) before returning to `--network=none` for build, tests, and startup.

---

## 2. Supported Technology Stacks

Support tiers below distinguish **Verified via Live Docker Tests**, **Verified via Unit / Contract Tests**, and **Infrastructure-Dependent / Restricted** capabilities.

### Verified via Live Docker Integration (`npm run test:docker`)
| Stack / Ecosystem | Adapter(s) | Package Manager / Build | Runtime & Live Preview |
|---|---|---|---|
| **Static HTML/CSS/JS/MJS** | `StaticHtmlAdapter` | None required | In-container Node HTTP server + preview proxy |
| **React + Vite / Svelte + Vite** | `NodeJsViteAdapter` (`FrontendAdapter`) | `npm ci`/`install` + `vite build` | `vite preview` + `/preview` proxy |
| **Next.js 14** | `NextJsAdapter` (`FrontendAdapter`) | `npm install` + `next build` (`--pids-limit=128`) | `next start` (`127.0.0.1`) |
| **Node.js + Express / Fastify** | `NodeJsExpressAdapter` (`NodeAdapter`) | `npm install` + `node --test` | HTTP server + `/health` & API probes |
| **pnpm Workspaces** (when opted in) | `NodeJsExpressAdapter` / `MultiServiceAdapter` | `pnpm install --frozen-lockfile` (`EXECUTION_ALLOW_PNPM_YARN_NETWORK=true`) | HTTP server + preview |
| **Python + Flask / FastAPI** | `PythonAdapter` | `pip --only-binary=:all:` (`requirements.txt` & PEP 621 `pyproject.toml`) | Flask dev server / Uvicorn |
| **Scientific Python & CV** | `PythonAdapter` (`scientific_python` / `computer_vision`) | `numpy`, `pandas`, `scikit-learn`, `opencv-python-headless` | Flask API server |
| **Java (Plain `javac` & Gradle zero-dep)** | `JavaAdapter` | `javac` / `gradle assemble` | Java HTTP server |
| **Go (`go.mod`)** | `GoAdapter` | Offline build/test (`GOTMPDIR=/workspace/.hh_gotmp`) | Compiled `.hh_go_bin` HTTP server |
| **Rust (`Cargo.toml` zero-dep)** | `RustAdapter` | `cargo build --offline` + `cargo test --offline` | Compiled binary HTTP server |
| **Ruby (stdlib Webrick/server)** | `RubyAdapter` | `ruby -c` syntax check | `ruby app.rb` HTTP server |
| **PHP (built-in server)** | `PhpAdapter` | `php -l` syntax check | `php -S 127.0.0.1:$PORT` |
| **Multi-Service Monorepos** | `MultiServiceAdapter` | Backend + Frontend ordered orchestration (e.g. FastAPI/Express + Vite) | `/` UI + `/api/*`, `/graphql` routing |

### Verified via Unit / Contract Tests (`npm test`)
- **Frontend SPAs & Meta-Frameworks**: `FrontendSpaAdapter` (`FrontendAdapter`) for Create React App (`react-scripts`), Angular (`angular.json` / `@angular/core`), Vue CLI (`@vue/cli-service`), SvelteKit (`@sveltejs/kit`), Vue/Vite (`@vitejs/plugin-vue`), Nuxt, Astro, Remix, and custom bundler React projects (`react` + `react-dom` + `scripts.build`).
- **Node Frameworks**: `NodeJsExpressAdapter` / `NodeAdapter` for NestJS (`@nestjs/core`), Koa, Hapi, and Restify.
- **Python Frameworks & TOML**: Django (`manage.py runserver --noreload`), Streamlit (`streamlit run --server.headless=true`), Gradio (`GRADIO_SERVER_NAME`), Dash, Poetry declarative dependencies, UTF-16 LE/BE and UTF-8 BOM `requirements.txt` decoding, and preflight rejection (`RESOURCE_LIMIT_EXCEEDED`) for heavyweight CUDA ML packages (`torch`, `nvidia-*`, `triton`, `tensorflow`) before `venv`/`pip` invocation.

### Infrastructure-Dependent or Intentionally Restricted
- **Maven (`pom.xml`) plugins & third-party repositories in offline/proxy mode**: `resolveMavenDependencies` supports SSRF-pinned HTTPS artifact resolution (`pom.xml` JAR + SHA-1) when `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL=true`, whereas arbitrary Maven/Gradle plugin execution requires pre-warmed offline `.m2`/Gradle caches.
- **Heavyweight GPU/ML packages (`torch`, `tensorflow`, `jaxlib`, `vllm`, `nvidia-*-cu12`)**: Intentionally blocked at preflight with `RESOURCE_LIMIT_EXCEEDED` on standard CPU workers (`maxWorkspaceQuotaMb=750` default) to prevent EC2 `ENOSPC` and OOM crashes. Running full CUDA/PyTorch stacks requires a dedicated large-disk GPU/ML worker pool.
- **Nested student `Dockerfile` / `docker-compose` builds**: Disabled by default (`ALLOW_STUDENT_DOCKER_BUILD` unset/`false`; Docker socket is never mounted inside sandbox containers). Detected inner runtimes execute natively via `singleAdapters` or `MultiServiceAdapter`.
- **Headless browser screenshots & WebSockets**: Headless browser capture is skipped when running strictly inside `--network=none` containers (`runtimeResult.apiProbes` and HTTP health probes run inside the container network namespace instead). WebSocket upgrades through the backend HTTP preview proxy are not supported in HTTP proxy mode.

---

## 3. Adapter Interfaces & Hierarchy

Every adapter extends `BaseAdapter` (`execution-worker/adapters/BaseAdapter.js`) and supports the complete 10-method lifecycle contract:

```js
class BaseAdapter {
  async detect(projectDir)                        // Returns boolean (read-only/non-executing)
  async validate(projectDir, options)             // Validates directory safety & domain manifests
  async estimateResources(projectDir, options)    // Runs static resourcePlanner preflight
  async prepare(projectDir, options)              // Combines validation & optional resource preflight
  async install(projectDir, options)              // Installs dependencies inside isolated sandbox/proxy
  async build(projectDir, options)                // Builds compilation artifacts / production bundles
  async test(projectDir, options)                 // Discovers & parses structured test counts
  async start(projectDir, port, options)          // Launches app bound to 127.0.0.1:<port>
  async preview(projectDir, appHandle, options)   // Normalizes primaryPort/backendPort/apiPrefixes metadata
  async cleanup(projectDir, options)              // Terminates app child handles / runs cleanup hooks
}
```

### Core & Specialized Adapters (`execution-worker/adapters/index.js`)
- **Primary Core Facades & Adapters**:
  - `JavaAdapter` — Maven (`pom.xml`), Gradle (`build.gradle` / `.kts`), Spring Boot, plain `javac`
  - `NodeAdapter` (extends `NodeJsExpressAdapter`) — Express, NestJS, Fastify, Koa, Hapi, Restify, custom Node HTTP servers
  - `FrontendAdapter` (coordinates `NextJsAdapter`, `NodeJsViteAdapter`, `FrontendSpaAdapter`) — Next.js, Vite (React/Vue/SvelteKit), CRA, Angular, Vue CLI, Nuxt, Astro, Remix, generic React builds
  - `PythonAdapter` — FastAPI, Flask, Django, Streamlit, Gradio, Dash, PEP 621 `pyproject.toml`, Poetry declarative specs, `requirements.txt`
  - `StaticHtmlAdapter` — Static `index.html` sites with symlink-contained HTTP file serving
- **Additional Universal & Orchestration Adapters**:
  - `MultiServiceAdapter` — Coordinates monorepos (`backend/` + `frontend/`, `server/` + `client/`, `api/` + `web/`, workspaces, nested `apps/` or `services/`)
  - `GoAdapter`, `RustAdapter`, `RubyAdapter`, `PhpAdapter`, `DockerAdapter`

---

## 4. Execution Lifecycle

```text
QUEUED (0%)
  └─▶ PREPARING (12%)             Capacity reservation, isolated job root & env creation
        └─▶ CLONING_SOURCE (18%)  GitHub shallow clone / ZIP unpack / inline files + symlink containment
              └─▶ VALIDATING_SOURCE (26%) Manifest URL/hook checks, secret redaction, resourcePlanner preflight
                    └─▶ DETECTING_RUNTIME (36%) Adapter detection & static runtimeMetadata (version, buildSystem)
                          └─▶ INSTALLING_DEPENDENCIES (48%) --network=none -> optional SSRF proxy retry + disk quota watch
                                └─▶ BUILDING (62%) Adapter production build inside --network=none container
                                      └─▶ RUNNING_TESTS (74%) Unit test suite discovery & metrics extraction
                                            └─▶ STARTING_APPLICATION (84%) Launch on 127.0.0.1:<port> + HTTP health & API probes
                                                  └─▶ CAPTURING_EVIDENCE (92–98%) Preview lease registration & cleanup setup
                                                        └─▶ COMPLETED | PARTIAL_SUCCESS | FAILED | TIMED_OUT | CANCELLED | UNSUPPORTED (100%)
```

Terminal states guarantee cleanup of child processes, ephemeral install proxies, allocated ports, preview sessions (when not leased), Docker containers (`hh_*`), and host job scratch/workspace directories (`cleanupWarnings` are recorded on `report` without masking primary errors).

---

## 5. Resource Limits & Admission Control

`execution-worker/services/resourcePlanner.js` classifies repositories statically into **9 bounded profiles**, clamped strictly downward against worker hard ceilings (`getWorkerHardResourceCeiling()`):

| Profile | Workspace Quota (MB) | Scratch Quota (MB) | tmpfs (MB) | RAM (MB) | vCPUs | PIDs Limit | Exec Timeout |
|---|---|---|---|---|---|---|---|
| `small_web` | 250 | 250 | 256 | 1024 | 1.0 | 128 | 180s |
| `standard_web` | 350 | 350 | 384 | 1024 | 1.0 | 128 | 180s |
| `large_frontend` | 550 | 500 | 512 | 1536 | 1.5 | 128 | 240s |
| `scientific_python` | 550 | 500 | 384 | 1536 | 1.5 | 128 | 240s |
| `computer_vision` | 600 | 550 | 384 | 1536 | 1.5 | 128 | 240s |
| `ml_heavyweight` | 750 | 750 | 512 | 2048 | 2.0 | 160 | 300s |
| `multi_service` | 600 | 550 | 512 | 1536 | 1.5 | 160 | 240s |
| `java_build` | 550 | 450 | 384 | 1536 | 1.5 | 160 | 240s |
| `systems_compiled` | 550 | 500 | 384 | 1536 | 1.5 | 160 | 240s |

- **Default Hard Ceilings** (unless capped/tuned by `MAX_WORKER_*` up to absolute upper bounds): `maxWorkspaceQuotaMb=750`, `maxScratchQuotaMb=800`, `maxTmpfsMb=512`, `maxMemoryMb=min(2048, max(1024, floor(hostRam * 0.5)))`, `maxCpus=2.0`, `maxPidsLimit=192`.
- **Admission Control (`computeAdmissionSnapshot` in `server.js`)**: Tracks active execution jobs + active preview containers against `MAX_CONCURRENT_JOBS`, `MAX_ACTIVE_PREVIEWS`, `MAX_TOTAL_CONTAINERS`, and `MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB`. Exceeding limits returns HTTP `429` (`Retry-After`).
- **Back-end Timeout Alignment**: `executionService.js` honors worker-reported profile timeouts bounded against known ceilings (`validateWorkerExecutionTimeoutMs`, default wait `330000 ms`).

---

## 6. Docker Configuration & Isolation

- **Worker Service Image (`execution-worker/Dockerfile`)**: Non-root `USER 10001:10001`, runs Express worker HTTP server. Production must pair this with `docker_container` isolation (`hackhub-sandbox:latest`).
- **Sandbox Image (`execution-worker/Dockerfile.sandbox`)**: Multi-runtime Debian Bookworm Slim image (`node` 20 + `npm` 11.21 + `pnpm` 9.15, OpenJDK headless + `mvn` + Gradle 8.10.2 with SHA-256 check, `python3` + `pip` + `venv`, Go, Rust/Cargo, Ruby/Bundler, PHP/Composer) running strictly as unprivileged `USER 10001:10001`.
- **Runtime Container Flags**:
  - `--read-only` root filesystem
  - `--network=none` for all untrusted build/test/runtime execution
  - `--cap-drop=ALL`, `--security-opt=no-new-privileges`
  - Bind mounts isolated strictly to per-job workspace (`/workspace`) and disk-backed scratch (`/var/cache/hh-job`), plus `noexec` RAM `/tmp` `--tmpfs`
  - Docker labels (`hackhub.worker_pid`, `hackhub.worker_instance`, `hackhub.worker_host`) allow safe startup orphan cleanup without deleting containers owned by another active worker instance.

---

## 7. API Integration

### Execution Worker Endpoints (`execution-worker/server.js`)
Requires `X-Execution-Secret` matching `EXECUTION_WORKER_SECRET` on all control routes:
- `GET /health` — Non-sensitive worker status, version, admission capacity (`reserved` + `host`), and `isolation` attestation
- `POST /execute` — Enqueue & reserve execution job asynchronously (supports `sourceType`, `files`, `keepPreviewAliveMs`, `callbackUrl`)
- `GET /status/:jobId` — Poll cached job status/progress
- `POST /cancel/:jobId` — Cooperative abort + container/process termination
- `GET /preview/:jobId/status` — Preview lease metadata
- `POST /preview/:jobId/stop` — Terminate preview lease & container immediately
- `POST /preview/:jobId/request` — Forward isolated HTTP preview requests into active container

### Backend Endpoints (`HackHub-AI-backend-comms/HackHub-AI`)
- **Judge/Organizer (`protect` + `authorize("judge", "organizer", "admin")`)**:
  - `POST /api/judge/submissions/:submissionId/executions`
  - `GET /api/judge/submissions/:submissionId/executions`
  - `GET /api/judge/executions/worker/health`
  - `GET /api/judge/executions/:executionId`
  - `GET /api/judge/executions/:executionId/logs`
  - `GET /api/judge/executions/:executionId/report`
  - `POST /api/judge/executions/:executionId/cancel`
  - `POST /api/judge/executions/:executionId/retry`
  - `POST /api/judge/executions/:executionId/preview/session`
  - `POST /api/judge/executions/:executionId/preview/stop`
  - `ALL /api/judge/executions/:executionId/preview*`
- **Student (`protect` + `authorize("student")`)**:
  - Matching own-team routes under `/api/submissions/executions/*` and scoped preview proxy routes.
- **Internal Worker Webhooks (`X-Execution-Secret`)**:
  - `POST /api/internal/executions/progress`
  - `POST /api/internal/executions/complete`
  - `POST /api/internal/executions/workers/register` *(replay- & HMAC-protected capability registration)*
  - `POST /api/internal/executions/workers/heartbeat` *(replay- & timestamp-ordered liveness updates)*
- **Judge/Organizer Pool Diagnostics**:
  - `GET /api/judge/executions/pools` *(healthy workers, available slots, RAM/disk capacity, system libraries, GPU status; excludes internal URLs & secrets)*

---

## 7B. Worker Pools, Capabilities & Intelligent Scheduler (Phase 2)

| Pool Type | Target Workloads | Sandbox Image / Hardware |
|---|---|---|
| `standard` | Static web, Node/Express/Nest, React/Vite/Next/Angular/Vue, Java, Go, Rust, Ruby, PHP, normal Python web (`Flask`/`FastAPI`) | `hackhub-sandbox:latest` *(operational & live-verified)* |
| `scientific` | Scientific Python (`SciPy`, `Numba`), geospatial & remote sensing (`GDAL`, `GEOS`, `PROJ`, `GeoPandas`, `Rasterio`, `NetCDF4`, `HDF5`, `OpenDrift`), CPU ML (`torch` CPU, `tensorflow-cpu`) | `execution-worker/Dockerfile.scientific` (`hackhub-sandbox:scientific`) *(Dockerfile & scheduler implemented; native image build/deploy required on scientific host)* |
| `gpu` | Explicit CUDA PyTorch / `tensorflow-gpu` / `nvidia-*` workloads | Host NVIDIA GPU + `nvidia-smi` (`ENABLE_GPU_WORKER=true`) *(routing implemented & tested via mocks; fails closed with `GPU_UNAVAILABLE` when absent)* |

### Scheduler Routing & Reservations (`executionSchedulerService.js`)
- Evaluates `projectProfile` (`projectType`, `requiresGPU`, `systemLibraries`, `recommendedWorkerPool`, `estimatedResources`) against live non-stale registered workers.
- **Strict capability isolation**: GPU jobs route **strictly** to `gpu` workers (`gpu.available=true`); GDAL/geospatial/heavy-scientific jobs route strictly to `scientific` workers (never falling back to `standard` when required native libraries or capacity are missing).
- **Atomic slot/RAM/disk reservation**: Reserved before dispatch and released deterministically on completion, failure, timeout, cancellation, or dispatch rejection.
- **Observability Events (`executionEvents`)**: `PROJECT_RECEIVED`, `PROJECT_ANALYZING`, `PROJECT_VALIDATED`, `RESOURCE_ESTIMATED`, `WORKER_SELECTED`, `PREPARING`, `DEPENDENCIES_INSTALLING`, `BUILDING`, `TESTING`, `STARTING`, `HEALTH_CHECKING`, `PREVIEW_READY`, `COMPLETED`, `FAILED`, `CLEANING_UP`.

### Dependency Cache Security (`dependencyCache.js`)
- Separate namespace storage by ecosystem/package manager (`npm/`, `pnpm/`, `yarn/`, `pip/`).
- Manifest validation always runs **before** cache hydration (`runNodeInstall`, `PythonAdapter`).
- Per-file SHA-256 checksums (`meta.json`) + symlink rejection + TTL expiration (`EXECUTION_DEPENDENCY_CACHE_TTL_MS`, default 7 days); corrupted or tampered entries are evicted automatically before clean reinstall.

---

## 8. Canonical Error Codes (`execution-worker/services/errorTaxonomy.js`)

| Code | Description | Retryable |
|---|---|---|
| `SOURCE_CLONE_FAILED` | Repository URL inaccessible, branch/commit missing, or Git auth rejected | No |
| `REPOSITORY_INVALID` | Invalid upload archive, payload structure, or symlink escape | No |
| `UNSUPPORTED_STACK` / `UNSUPPORTED_FRAMEWORK` | No matching adapter / framework, or unsupported sandbox policy | No |
| `MANIFEST_INVALID` | Syntax error or blocked registry/VCS/hook directive in manifest | No |
| `DEPENDENCY_INSTALL_FAILED` | Package manager resolution failed or package/wheel missing | No |
| `NATIVE_LIBRARY_FAILURE` | Missing shared OS library (`libgdal`, `libgeos`, `libproj`, `HDF5`, `NetCDF`, `libGL`) | No |
| `CACHE_FAILURE` | Corrupted/expired dependency cache verification failed | Yes |
| `MISSING_WORKER_CAPABILITY` | Required runtime or system library pool is unavailable | No |
| `GPU_UNAVAILABLE` | Project requires CUDA/GPU acceleration with no GPU pool online | No |
| `REGISTRY_UNAVAILABLE` | Blocked offline or upstream install registry/proxy unreachable | Yes |
| `DEPENDENCY_TIMEOUT` | Installation exceeded configured profile timeout | Yes |
| `RESOURCE_LIMIT_EXCEEDED` | Workspace, scratch (`ENOSPC`), tmpfs, RAM, CPU, or PID limits exceeded | No |
| `INSUFFICIENT_RAM` / `INSUFFICIENT_DISK` | Worker RAM or disk below estimated requirement | Yes |
| `WORKER_UNAVAILABLE` / `WORKER_HEARTBEAT_TIMEOUT` | Worker unreachable, unconfigured, or heartbeat stale | Yes |
| `QUEUE_TIMEOUT` / `RESOURCE_RESERVATION_FAILURE` | Capacity scheduling timeout or duplicate/conflicting reservation | Yes |
| `ISOLATION_FAILURE` | Fail-closed container isolation or image allowlist/digest check failed | No |
| `BUILD_FAILED` | Compilation / bundler / bytecode step failed | No |
| `STARTUP_FAILED` / `MULTI_SERVICE_STARTUP_FAILURE` | Entrypoint missing, process crash, or dependent service startup failed | No |
| `PORT_DETECTION_FAILED` | Process started without binding a discoverable listening port | No |
| `HEALTH_CHECK_FAILED` | Bound port failed HTTP 2xx readiness probes (`/health`, `/api/health`, `/`) | No |
| `PREVIEW_FAILED` | Live preview session expired or HTTP proxy forwarding failed | Yes |
| `SECURITY_BLOCKED` | SSRF, traversal, symlink, archive-slip, or disallowed hook block | No |
| `EXECUTION_TIMEOUT` | End-to-end job exceeded maximum allowed wall-clock timeout | Yes |
| `JOB_CANCELLED` | Job cancelled by user/judge action or graceful worker shutdown | No |

*(Worker availability errors also surface `ENVIRONMENT_UNAVAILABLE` when `EXECUTION_WORKER_URL` is unconfigured/unreachable or unisolated. Student-facing responses automatically strip `selectedWorkerId`, `internalContext`, and internal URLs.)*

---

## 9. Local Development Setup

Configure environment variables via local `.env` files (**never commit `.env` or secret values**). See `execution-worker/.env.example`.

### Execution Worker Environment Variable Names
- `NODE_ENV` (`development` | `production`)
- `PORT` (default `5050`)
- `WORKER_ID`, `WORKER_POOL_TYPE` (`standard` | `scientific` | `gpu`), `WORKER_VERIFIED_SYSTEM_LIBRARIES`
- `HACKHUB_SCI_VENV` (`/opt/hackhub-sci-venv` on `scientific` image), `ENABLE_GPU_WORKER`, `WORKER_GPU_DEVICES`, `ENABLE_WORKER_HEARTBEAT`, `WORKER_HEARTBEAT_INTERVAL_MS`
- `EXECUTION_WORKER_SECRET`, `EXECUTION_WORKER_PUBLIC_URL`, `ALLOWED_ORIGINS`, `BACKEND_INTERNAL_URL`
- `EXECUTION_ISOLATION_MODE` (`docker` on Docker host; `unavailable` when unverified)
- `DOCKER_EXECUTION_VERIFIED` (`true` when sandbox image is built locally)
- `SANDBOX_CONTAINER_IMAGE`, `SANDBOX_SCIENTIFIC_IMAGE`, `SANDBOX_GPU_IMAGE`, `WORKER_ALLOWED_SANDBOX_IMAGES`, `SANDBOX_IMAGE_DIGEST`, `VERIFY_SANDBOX_IMAGE_DIGEST`
- `EXECUTION_ALLOW_INSTALL_NETWORK` (`true` to enable ephemeral SSRF-filtered install proxy)
- `EXECUTION_ALLOW_PNPM_YARN_NETWORK`, `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL`, `ALLOW_SETUP_PY_INSTALL`
- `MAX_CONCURRENT_JOBS`, `MAX_TOTAL_CONTAINERS`, `MAX_ACTIVE_PREVIEWS`
- `MAX_WORKER_DISK_QUOTA_MB`, `MAX_WORKER_SCRATCH_MB`, `MAX_WORKER_MEMORY_MB`, `MAX_WORKER_TMPFS_MB`, `MAX_WORKER_TOTAL_CONTAINER_MEMORY_MB`, `MAX_WORKER_CPUS`, `MAX_WORKER_PIDS_LIMIT`
- `MAX_SCIENTIFIC_DISK_QUOTA_MB`, `MAX_SCIENTIFIC_SCRATCH_MB`, `MAX_SCIENTIFIC_MEMORY_MB`, `MAX_SCIENTIFIC_TMPFS_MB`
- `MAX_GPU_DISK_QUOTA_MB`, `MAX_GPU_SCRATCH_MB`, `MAX_GPU_MEMORY_MB`, `MAX_GPU_TMPFS_MB`
- `EXECUTION_DEPENDENCY_CACHE_MAX_MB`, `EXECUTION_DEPENDENCY_CACHE_TTL_MS`, `EXECUTION_DEPENDENCY_CACHE_DIR`

### Backend Environment Variable Names & Production Security Requirements
- `EXECUTION_WORKER_URL`, `EXECUTION_WORKER_SECRET` *(shared high-entropy HMAC secret matching worker)*, `EXECUTION_PREVIEW_SECRET`
- `STRICT_WORKER_HMAC` *(always enforced in `production`/`staging`; defaults enabled everywhere unless `STRICT_WORKER_HMAC=false` explicitly in non-production tests)*
- `PRE_DISPATCH_CLASSIFICATION_FAIL_CLOSED` (`true` fails closed on unclassified repos; multi-pool clusters always fail closed if pre-dispatch GitHub classification fails), `PRE_DISPATCH_CLASSIFICATION_TIMEOUT_MS`
- `EXECUTION_WORKER_HEARTBEAT_STALE_MS`, `WORKER_POOL_TYPE`
- `BACKEND_INTERNAL_URL`, `PORT`, `JWT_SECRET`, `FRONTEND_URL`

> **Staging/Production Worker Security Note:** Do not set `ALLOW_UNAUTH_LOCAL_DEV`, `ALLOW_UNISOLATED_LOCAL_EXECUTION`, or `STRICT_WORKER_HMAC=false` in staging/production. Configure `SANDBOX_IMAGE_DIGEST` + `VERIFY_SANDBOX_IMAGE_DIGEST=true`, `ENABLE_WORKER_HEARTBEAT=true` with `https://` `EXECUTION_WORKER_PUBLIC_URL`, and only enable `ENABLE_GPU_WORKER=true` on a dedicated `WORKER_POOL_TYPE=gpu` NVIDIA host.

### Building Local Sandbox Images
```bash
# Standard multi-runtime sandbox
docker build -f execution-worker/Dockerfile.sandbox -t hackhub-sandbox:latest execution-worker

# Dedicated scientific & geospatial sandbox (GDAL/GEOS/PROJ/HDF5/NetCDF/OpenBLAS)
docker build -f execution-worker/Dockerfile.scientific -t hackhub-sandbox:scientific execution-worker
```

---

## 10. Testing Instructions

```bash
# 1. Execution worker unit, contract & Phase 2 suite (10 files)
cd execution-worker
npm test

# 2. Live Docker sandbox integration suite (requires Docker daemon + hackhub-sandbox:latest)
npm run test:docker

# 3. Backend Phase 2 scheduler/pool, Phase 3 E2E, and security regression suites
cd ../HackHub-AI-backend-comms/HackHub-AI
node tests/phase2_scheduler_and_pools.test.js
node tests/phase3_fullstack_worker_e2e.test.js
node tests/phase1_phase2_remediation.test.js
node tests/p0_remediation.test.js
node tests/round2_project_dev_platform.test.js
node tests/round2_github_eval_e2e.test.js
node tests/code_execution_agent.test.js

# 4. MongoDB persistence test (run only against a disposable local test MongoDB instance)
# TEST_MONGODB_URI=mongodb://127.0.0.1:27099/hackhub_phase4_local_test node tests/phase4_mongodb_persistence.test.js

# 5. Frontend TypeScript & linter verification
cd ../../hackhub-ai-frontend-comms
npx tsc -b && npm run lint
```
