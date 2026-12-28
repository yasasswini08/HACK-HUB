# HackHub AI — Production Deployment Readiness Report

**Preparation Date:** 2026-12-26  
**Scope:** Local MongoDB integration verification, AWS EC2 `linux/amd64` sandbox compatibility audit, Phase 2 resource vs host capacity planning, environment/build/health/rollback/smoke checklist, and final readiness gate (**zero commits, pushes, or production modifications performed**).  
**Final Verdict:** **`READY FOR CONTROLLED DEPLOYMENT`**

---

## 1. MongoDB Integration & Persistence Verification

### 1.1 Expected MongoDB Driver & Server Versions
- **Locked Dependencies (`HackHub-AI-backend-comms/HackHub-AI/package.json` & `package-lock.json`):**
  - `mongoose@8.24.15`
  - `mongodb@6.22.0` (Node.js engine `>=16.20.1`; backend `package.json` specifies Node `>=20.0.0`)
  - MongoDB Node Driver `6.x` supports **MongoDB Server 4.0 through 8.0** (MongoDB Atlas M0/Flex/Dedicated 7.0/8.0 fully compatible; verified locally against **MongoDB Server `v7.0.50`**).

### 1.2 Connection Lifecycle, Hardening & Migrations/Indexes
- **Connection Module (`config/db.js`):**
  - `resolveDbConfig()` requires explicit database selection (either via `MONGODB_DB_NAME` or URI path) and aborts startup if both are set and mismatch, if a reserved DB (`admin`, `local`, `config`) is targeted, or if `NODE_ENV=production|staging` attempts to connect to implicit `test` without dual opt-in.
  - `connectDB()` deduplicates concurrent initialization (`inFlightConnectPromise`), defaults `serverSelectionTimeoutMS` to `10000`, sets **`autoIndex: !isHardenedEnv()` (`false` in `production` and `staging`)**, and redacts `mongodb(+srv)://...` credentials from error logs.
  - **Server Startup & Shutdown (`server.js`):** `startServer()` runs `assertSafeStagingConfig()` -> `connect()` BEFORE `app.listen()`, `GET /health` reports HTTP `200` only when `mongoose.connection.readyState === 1` (`503 degraded` otherwise), and `createGracefulShutdown()` stops timers, drains HTTP sockets, and disconnects Mongoose cleanly.
- **Models & Index Synchronization Finding:**
  - Zero `syncIndexes()`, `createIndexes()`, or `ensureIndexes()` calls exist in application startup (`grep` across `HackHub-AI` excluding `node_modules`). Because `config/db.js` disables `autoIndex` in `production`, **newly added/modified indexes (e.g., `ExecutionJob` compound/unique indexes, `SubmissionDelegation`, `SubmissionApprovalRequest`, `AuditLog`, `Notification`) must be explicitly synced against production MongoDB before serving heavy traffic**.
  - Verified `ExecutionJob` `idempotencyKey` uses `default: undefined` with `{ unique: true, sparse: true }` so multiple jobs without `idempotencyKey` do not collide on `null` in MongoDB 7.
- **Migration Scripts Audited (`scripts/`):** `backfillMissingHackathonRounds.js`, `migrateRoundDeliveryModes.js`, and `resetDatabase.js` (`--dry-run` default + `utils/testDbGuard.js` destructive gate). Note no schema migration script is required for Phase 2/3/4 changes because `ExecutionJob` additions (`structuredError`, `resourcePlan`, `runtimeResult.previewRouting`, and expanded `errorCode` enums) are backward-compatible and nullable (`default: null`).

### 1.3 Safe Disposable Local MongoDB Test Results
Created [HackHub-AI/tests/phase4_mongodb_persistence.test.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/HackHub-AI-backend-comms/HackHub-AI/tests/phase4_mongodb_persistence.test.js) guarded strictly by `utils/testDbGuard.js` (never reads `.env`, blocks production/unnamed/`test` DBs) and executed it against an ephemeral local Docker `mongo:7` (`v7.0.50`) container (`hh_phase4_mongo` on `127.0.0.1:27099`), followed by dropping the test database and removing only `hh_phase4_mongo`:

- `phase4_mongodb_persistence.test.js`: **6 passed, 0 failed out of 6**
  1. Confirmed live `MongoDB Server v7.0.50`, `config/db.js` `connectDB()` hardening (`autoIndex: false` under staging-hardened invocation), and reconnect lifecycle.
  2. Loaded **all** `models/*.js` and verified `Model.syncIndexes()` succeeds cleanly on live MongoDB `v7.0.50`; verified `ExecutionJob` indexes (`jobId_1`, `idempotencyKey_1` unique+sparse, `submission_1_createdAt_-1`, `hackathon_1_round_1_team_1`, `judge_1_createdAt_-1`).
  3. Verified `ExecutionJob` allows multiple documents without `idempotencyKey` while throwing `E11000` on duplicate `jobId` and duplicate non-null `idempotencyKey`.
  4. Exercised real MongoDB persistence across `ExecutionJob` stages (`QUEUED` -> `PREPARING` -> ... -> `CAPTURING_EVIDENCE` -> `COMPLETED`), bounded log slices, `previewSession`, `runtimeResult.previewRouting`, `getExecutionReport` student stripping of `aiAnalysis`, and `listSubmissionExecutions`.
  5. Verified real MongoDB persistence of `UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED` (`resourcePlan.profile: "ml_heavyweight"`), `DISK_QUOTA_EXCEEDED`, `CANCELLED -> JOB_CANCELLED`, `AuditLog` (`AI_EVALUATION_BATCH_STARTED`), and `Notification` (`evaluation_completed`, `round_unlocked`, `schedule_updated`).
  6. Verified temporary test DB drop and `createGracefulShutdown` clean disconnect (`readyState === 0`).
- `tests/phase10_db_and_secret_hardening.test.js`: **8 passed, 0 failed**.
- Container cleanup verified after test: `hh_phase4_mongo` removed; `docker ps -a --filter "name=hh_"` returned empty; pre-existing sandbox images preserved untouched.

---

## 2. EC2 `linux/amd64` Architecture Compatibility Audit

Audited `execution-worker/Dockerfile.sandbox`, `execution-worker/Dockerfile`, `adapters/*`, and `security/*` against target **Ubuntu EC2 (`linux/amd64` / `x86_64`)** and executed a read-only `docker run --rm --platform linux/amd64 node:20-bookworm-slim` probe to inspect actual Debian 12 Bookworm `amd64` packages without overwriting the local `arm64` `hackhub-sandbox:latest` image.

### 2.1 Runtime & Toolchain Matrix (`linux/amd64` vs Local `linux/arm64`)

| Toolchain / Package | `Dockerfile.sandbox` Source | Verified `linux/amd64` Version | Compatibility Assessment & Notes |
|---|---|---|---|
| Base Image / Node.js / Yarn | `FROM node:20-bookworm-slim` | `x86_64`, Node `v20.20.2`, Yarn `1.22.22` | **Compatible.** Official multi-arch manifest (`sha256:2cf067cfed83d5ea...` resolved to `amd64`). |
| npm / pnpm | `npm install -g npm@11.21.3 pnpm@9.15.4` | Pinned `npm@11.21.3`, `pnpm@9.15.4` | **Compatible.** Architecture-independent JS CLIs; pinned to prevent Bookworm/Node default npm `10.8.2` exit-handler regression. |
| Python + pip + venv | Debian `python3`, `python3-pip`, `python3-venv` | `3.11.2-1+b1`, pip `23.0.1+dfsg-1` | **Compatible.** Matches local `arm64` runtime (`3.11.2` / `23.0.1`). Uses `--only-binary=:all:` wheels (`x86_64` has broad manylinux wheel coverage). |
| OpenJDK 17 (`default-jdk-headless`) | Debian `default-jdk-headless` | `17.0.21.1+2-1~deb12u1` (`2:1.17-74`) | **Compatible.** `/usr/lib/jvm/default-java` symlink exists on Bookworm `amd64` matching `ENV JAVA_HOME=/usr/lib/jvm/default-java`. |
| Apache Maven | Debian `maven` | `3.8.7-1` | **Compatible.** Matches `arm64`; offline-limited unless `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL=true` (host SHA-1 resolver). |
| Gradle | `gradle-8.10.2-bin.zip` (`GRADLE_SHA256=31c55713...`) | `8.10.2` (arch-independent ZIP + SHA-256 check) | **Compatible.** Verified SHA-256 checksum matches upstream `services.gradle.org`; `GRADLE_USER_HOME=/workspace/.gradle-cache` avoids `/home/hackhub` `noexec`. |
| Go (`golang-go`) | Debian `golang-go` | `2:1.19~1` (**Go 1.19**) | **Partial / Version Caveat.** Works cleanly for Go `<=1.19` and `CGO_ENABLED=0` projects (`proxy.golang.org` + `sum.golang.org` allowlisted). Student repos requiring `go 1.21+` syntax/stdlib (`slices`, HTTP method routing `GET /path`) will fail compile under Bookworm's Go `1.19`. |
| Rust (`rustc`, `cargo`) | Debian `rustc` + `cargo` | `rustc 1.63.0`, `cargo 0.66.0` | **Partial / MSRV & Proxy Caveat.** Zero-external-dep Rust works cleanly (`Test 27`). External crates fail on two Debian Bookworm limits: (1) Rust `1.63` MSRV rejects modern crates (`axum`/`tokio` recent versions), and (2) `Cargo 0.66` defaults to the git index on `github.com` rather than sparse `index.crates.io` (introduced in Rust `1.68`), and `github.com` is intentionally excluded from `BASE_ALLOWED_REGISTRY_HOSTS`. |
| Ruby + Bundler | Debian `ruby` + `ruby-bundler` | `ruby 1:3.1`, `bundler 2.3.15` | **Compatible (Pure Ruby).** `build-essential`/`gcc` are intentionally absent from `Dockerfile.sandbox`; pure-Ruby/Rack/Sinatra apps work, whereas C-extension gems (e.g., native `puma`/`nokogiri` source builds) fail cleanly. |
| PHP + Composer | Debian `php-cli`, `php-mbstring`, `php-xml`, `composer` | `PHP 8.2+93`, `composer 2.5.5` | **Partial / Dist Download Caveat.** `php -S` & local/vendored PHP run cleanly (`Test 27`). Live `composer install` of GitHub-hosted Packagist zips (`codeload.github.com` redirects) will fail proxy host allowlist unless mirrored or vendored. |

### 2.2 Architecture-Neutral Code Check
- Audited all adapters and `isolationRuntime.js` / `isolationProvider.js`: zero hardcoded `arm64`/`aarch64`/`x86_64` paths exist; Go uses `CGO_ENABLED=0`; Node `@next/swc` / `esbuild` native optional deps resolve per container arch automatically when `npm install`/`npm ci` runs inside the `amd64` container (note `dependencyCache.js` includes `arch = process.arch` in `buildCacheKey()` so `arm64` vs `amd64` caches stay isolated).
- Minor note in `isolationProvider.js` (`prepareJob`): pre-creates `["tmp", "npm", "pip", "gocache", "composer"]` inside `/var/cache/hh-job`; Rust creates `/var/cache/hh-job/cargo` dynamically (succeeds because parent scratch dir is `0o2770`).

---

## 3. Production Resource Planning (EC2 Host vs Phase 2 Profiles)

### 3.1 Per-Job Phase 2 Profiles & Worker Ceilings (`resourcePlanner.js` & `isolationRuntime.js`)

| Resource Profile | Workspace Quota | Host Scratch (`/var/cache/hh-job`) | Container `/tmp` (`noexec`) | Container RAM (`--memory` = swap cap) | `--cpus` | `--pids-limit` | Job Timeout |
|---|---:|---:|---:|---:|---:|---:|---:|
| `small_web` | `250 MB` | `250 MB` | `256 MB` | `1024 MB` | `1.0` | `128` | `180s` |
| `standard_web` | `350 MB` | `350 MB` | `384 MB` | `1024 MB` | `1.0` | `128` | `180s` |
| `large_frontend` | `550 MB` | `500 MB` | `512 MB` | `1536 MB` | `1.5` | `128` | `240s` |
| `scientific_python` | `550 MB` | `500 MB` | `384 MB` | `1536 MB` | `1.5` | `128` | `240s` |
| `computer_vision` | `600 MB` | `550 MB` | `384 MB` | `1536 MB` | `1.5` | `128` | `240s` |
| `ml_heavyweight` | `750 MB` | `750 MB` | `512 MB` | `2048 MB` | `2.0` | `160` | `300s` |
| `multi_service` | `600 MB` | `550 MB` | `512 MB` | `1536 MB` | `1.5` | `160` | `240s` |
| `java_build` | `550 MB` | `450 MB` | `384 MB` | `1536 MB` | `1.5` | `160` | `240s` |
| `systems_compiled` | `550 MB` | `500 MB` | `384 MB` | `1536 MB` | `1.5` | `160` | `240s` |

- **Hard Security Ceilings (`isolationRuntime.js` `buildHardenedDockerArgs`):** Clamps even profile requests at `memoryMb <= 2048`, `tmpfsMb <= 512`, `pidsLimit <= 192`, `cpus <= 2.0`, `--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, and `maxMemoryMb = min(2048, max(1024, floor(hostMemMb * 0.5)))`.
- **Dependency Cache (`dependencyCache.js`):** Default `EXECUTION_DEPENDENCY_CACHE_MAX_MB = 500 MB` on disk (`os.tmpdir()/hackhub-dep-cache` unless `EXECUTION_DEPENDENCY_CACHE_DIR` is set), copy-in hydration (never mounted writable across jobs).

### 3.2 Critical EC2 Capacity Sizing Gap & Recommendations (No Speculative Increases)
Exact production EC2 instance specs (vCPU, RAM, `/tmp` mount type, free EBS space) are **not checked into git** and cannot be verified without accessing EC2. However, the worst-case concurrency footprint under Phase 2 defaults (`MAX_CONCURRENT_JOBS=2` in `server.js`, `MAX_ACTIVE_PREVIEWS=4` in `previewSessionManager.js`) requires explicit validation:

- **Worst-Case Concurrent Memory Demand (with defaults `MAX_CONCURRENT_JOBS=2` + `4` live preview containers):**
  - 2 active `large_frontend`/`multi_service` builds (`2 × 1536 MB = 3072 MB` cgroup cap) OR 2 `ml_heavyweight` jobs (`2 × 2048 MB = 4096 MB`), plus `2 × 512 MB` RAM-backed container `tmpfs`, plus up to `4` idle preview containers (~`128–512 MB` each), plus Ubuntu OS + Docker daemon + Node worker + `cloudflared` (~`600–800 MB`).
  - **Action Required on EC2 Check:**
    - If EC2 has **`<= 2 GiB` RAM** (`t2.micro` / `t3.small`): **MUST set `MAX_CONCURRENT_JOBS=1` and `MAX_ACTIVE_PREVIEWS=2`** (keep `RESOURCE_PROFILES` unchanged) or upgrade instance to **>= `4 GiB` RAM / 2 vCPU (`t3.medium`), ideally `8 GiB` RAM / 2–4 vCPU (`t3.large`)** for default `MAX_CONCURRENT_JOBS=2`.
- **Disk & `/tmp` Mount Demand:**
  - `hackhub-sandbox:latest` image (`~2.9 GB` ARM64; comparable on `amd64`) + `500 MB` LRU dependency cache + concurrent `2 × (750 MB workspace + 750 MB scratch)` + active preview sandboxes requires **`>= 25–30 GB` EBS volume with >= `12 GB` free**.
  - Verify `/tmp` on Ubuntu EC2 is **EBS disk-backed** (not tiny RAM `tmpfs`); otherwise point `TMPDIR` and `EXECUTION_DEPENDENCY_CACHE_DIR` to an EBS-backed directory (e.g., `/var/lib/hackhub-worker/tmp` and `/var/lib/hackhub-worker/cache`) before starting the worker.
- **Timeout Alignment:** Async backend polling (`2–2.5s` UI poll + `POST /api/internal/executions/complete` webhook) decouples `240s–300s` job runs from Render's synchronous HTTP request timeout. Keep `BACKEND_INTERNAL_URL` reachable over HTTPS for webhooks.

---

## 4. Production Deployment Checklist

### 4.1 Frontend Prerequisites (Vercel — `hackhub-ai-frontend-comms`)
- Deploy updated commit from `master` with [vercel.json](file:///Users/yasasswini_idimukkala/Desktop/hhpp/hackhub-ai-frontend-comms/vercel.json) SPA rewrite (`"/(.*)" -> "/"`).
- Confirm canonical domain remains `https://hack-hub-gules.vercel.app` (never `hackhub-ai.vercel.app`).
- Verify fix in [src/api/executions.ts](file:///Users/yasasswini_idimukkala/Desktop/hhpp/hackhub-ai-frontend-comms/src/api/executions.ts) (`resolveFullPreviewUrl`) is live so preview iframe URLs do not double `/api/api/`.
- Required env var NAMES only (Vite build-time):
  - `VITE_API_BASE_URL` (must end with `/api`, e.g., Render backend `/api`)
  - `VITE_RAZORPAY_KEY_ID` (public key ID only; keep live vs test intentional)

### 4.2 Backend & Python AI Prerequisites (Render — `HackHub-AI` & `python-ai-service`)
- Confirm `hackhub-backend` and `hackhub-python-ai-service` build cleanly (`npm install` on Node `>=20.0.0`; `pip install -r requirements.txt`).
- **Sync MongoDB Production Indexes BEFORE Opening Traffic:** Because `config/db.js` enforces `autoIndex: false` in `production`, run one controlled index sync per model against the production database (especially `ExecutionJob`, `SubmissionDelegation`, `SubmissionApprovalRequest`, `AuditLog`, `Notification`) so unique/compound indexes exist.
- Note `render.yaml` keeps `hackhub-execution-worker` on free Node tier as `EXECUTION_ISOLATION_MODE=unavailable`; keep `hackhub-backend`'s `EXECUTION_WORKER_URL` overridden in Render Dashboard to the dedicated Ubuntu EC2 HTTPS tunnel URL (never rely on Render free-tier worker).
- Required Backend env var NAMES only (`HackHub-AI-backend-comms/HackHub-AI`):
  - `NODE_ENV`, `PORT`
  - `MONGODB_URI`, `MONGODB_DB_NAME`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS`
  - `JWT_SECRET`
  - `GITHUB_TOKEN_ENCRYPTION_KEY` (must remain unchanged unless migrating tokens; must be `>= 16` chars and distinct from `JWT_SECRET`)
  - `FRONTEND_URL`, `CORS_ORIGINS`, `CORS_ORIGIN`, `ALLOWED_OAUTH_REDIRECT_ORIGINS`
  - `PYTHON_AI_SERVICE_URL`, `PYTHON_AI_SERVICE_KEY`, `PYTHON_AI_HEALTH_TIMEOUT_MS`, `PYTHON_AI_DOC_INTEL_TIMEOUT_MS`, `PYTHON_AI_MULTI_AGENT_TIMEOUT_MS`
  - `EXECUTION_WORKER_URL`, `EXECUTION_WORKER_SECRET`, `EXECUTION_PREVIEW_SECRET`, `BACKEND_INTERNAL_URL`, `EXECUTION_WAIT_TIMEOUT_MS`
  - `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_CALLBACK_URL`, `GITHUB_API_BASE_URL`, `GITHUB_API_TIMEOUT_MS`, `GITHUB_PUBLIC_TOKEN`
  - `TIGRIS_BUCKET`, `TIGRIS_ENDPOINT`, `TIGRIS_REGION`, `TIGRIS_ACCESS_KEY_ID`, `TIGRIS_SECRET_ACCESS_KEY`, `TIGRIS_FORCE_PATH_STYLE`, `STORAGE_PROVIDER`
  - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_VERIFY_WITH_GATEWAY`
  - `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM`, `BREVO_API_KEY`, `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME`, `RESEND_API_KEY`, `RESEND_FROM`, `SENDGRID_API_KEY`, `SENDGRID_FROM`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
  - `MAX_PPTX_SLIDES`, `MAX_PPTX_ZIP_ENTRIES`, `ROUND1_EVAL_CONCURRENCY`, `UPLOAD_EXTRACTION_CONCURRENCY`
  - Safety flags (MUST remain disabled/false in prod): `ALLOW_DEV_SIMULATION`, `ALLOW_UNAUTH_LOCAL_DEV`, `ALLOW_OFFLINE_REPO_SUBMIT`, `ALLOW_STANDALONE_PAYMENT_DEMO`, `DISABLE_RATE_LIMIT`, `ALLOW_LOCAL_GITHUB_MOCK`
- Required Python AI env var NAMES only (`HackHub-AI-backend-comms/python-ai-service`):
  - `HOST`, `PORT`, `SERVICE_API_KEY`, `CORS_ORIGINS`
  - `DEFAULT_LLM_PROVIDER`, `GEMINI_MODEL`, `GEMINI_API_KEY`, `GROK_API_KEY`, `XAI_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`
  - `OCR_ENABLED`, `OCR_PROVIDER`, `OCR_GEMINI_MODEL`, `OCR_CONNECT_TIMEOUT_SECONDS`, `OCR_TIMEOUT_SECONDS`, `OCR_MIN_VIABLE_REQUEST_SECONDS`, `OCR_DOC_TOTAL_TIMEOUT_SECONDS`, `OCR_MAX_RETRIES`, `OCR_RETRY_MAX_BACKOFF_SECONDS`, `OCR_PREFER_JPEG`, `OCR_JPEG_QUALITY`, `OCR_MAX_IMAGE_DIMENSION`, `OCR_MAX_BATCH_PAYLOAD_BYTES`, `OCR_PDF_BATCH_SIZE`, `OCR_PPTX_BATCH_SIZE`, `OCR_MAX_PDF_PAGES`, `OCR_MAX_PPTX_SLIDES`, `OCR_MAX_CONCURRENT_REQUESTS`, `OCR_DATA_DISCLOSURE_ACCEPTED`
  - `MAX_PPTX_ZIP_ENTRIES`, `MAX_PPTX_SLIDES`, `MAX_PPTX_ENTRY_BYTES`, `MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES`

### 4.3 EC2 Worker Prerequisites (`execution-worker` on Ubuntu `x86_64`)
1. Pull audited `master` commit onto EC2 worker host and install production npm deps (`npm ci --omit=dev` or `npm install --omit=dev`).
2. Tag current working image as rollback backup BEFORE rebuilding:
   ```bash
   docker tag hackhub-sandbox:latest hackhub-sandbox:rollback-prev
   ```
3. Build new `linux/amd64` sandbox image strictly from the empty `sandbox-context/` (zero worker code or secrets):
   ```bash
   docker build --no-cache --platform linux/amd64 \
     -t hackhub-sandbox:latest \
     -f execution-worker/Dockerfile.sandbox \
     execution-worker/sandbox-context
   ```
   *(Optional if running worker itself inside Docker rather than systemd host node: `docker build --platform linux/amd64 -t hackhub-execution-worker:latest execution-worker` — keep host Docker CLI access scoped carefully.)*
4. Ensure host firewall / `DOCKER-USER` iptables blocks metadata IP `169.254.169.254/32` and private RFC1918 CIDRs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) from Docker bridge subnets whenever `EXECUTION_ALLOW_INSTALL_NETWORK=true`.
5. Configure a **persistent named Cloudflare Tunnel** (not an ephemeral `*.trycloudflare.com` quick tunnel) so `EXECUTION_WORKER_URL` on Render survives EC2 restarts.
6. Required Worker env var NAMES only (`execution-worker`):
  - `NODE_ENV`, `PORT`
  - `EXECUTION_WORKER_SECRET` (exact match to Render Backend)
  - `ALLOWED_ORIGINS`, `BACKEND_INTERNAL_URL`
  - `EXECUTION_ISOLATION_MODE` (`docker`), `DOCKER_EXECUTION_VERIFIED` (`true`), `SANDBOX_CONTAINER_IMAGE` (`hackhub-sandbox:latest`)
  - `CONTAINER_ISOLATION_VERIFIED`, `CONTAINER_SELF_ISOLATION_SCOPE` (`CONTAINER_ISOLATION_VERIFIED=false`, unset scope in `docker` mode)
  - `EXECUTION_ALLOW_INSTALL_NETWORK` (`true` for npm/PyPI proxy; optional flags `EXECUTION_ALLOW_PNPM_YARN_NETWORK`, `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL`, `EXECUTION_INSTALL_ALLOWED_HOSTS`)
  - `MAX_CONCURRENT_JOBS`, `MAX_ACTIVE_PREVIEWS`, `MAX_PREVIEW_TTL_MS`, `MAX_REPORT_LOGS`, `EXECUTE_RATE_MAX`, `CANCEL_CLEANUP_TIMEOUT_MS`
  - `EXECUTION_DEPENDENCY_CACHE_ENABLED`, `EXECUTION_DEPENDENCY_CACHE_DIR`, `EXECUTION_DEPENDENCY_CACHE_MAX_MB`, `EXECUTION_DEPENDENCY_CACHE_OFFLINE_HYDRATION`
  - `MAX_WORKER_DISK_QUOTA_MB`, `MAX_WORKER_SCRATCH_MB`, `MAX_WORKER_MEMORY_MB`, `MAX_WORKER_TMPFS_MB`, `SANDBOX_DISK_QUOTA_MB`, `DOCKER_BIN`
  - Dev-only flags (MUST remain unset/`false` in prod): `ALLOW_UNAUTH_LOCAL_DEV`, `ALLOW_UNISOLATED_LOCAL_EXECUTION`, `ALLOW_SETUP_PY_INSTALL`, `ALLOW_STUDENT_DOCKER_BUILD`, `DISABLE_RATE_LIMIT`

### 4.4 Post-Deploy Health-Check Commands
```bash
# 1. Backend API + MongoDB + Tigris Storage readiness (expect HTTP 200 & dbConnected:true)
curl -fsS https://<BACKEND_HOST>/health

# 2. Execution Worker isolation & image attestation
curl -fsS https://<WORKER_TUNNEL_HOST>/health
# Confirm: status="healthy", isolation.mode="docker_container",
#          isolation.isolated=true, isolation.realDockerVerified=true,
#          isolation.canExecuteUntrustedCode=true

# 3. EC2 sandbox image sanity probe (run on EC2 host)
docker run --rm --network=none --read-only --cap-drop=ALL --user=10001:10001 \
  hackhub-sandbox:latest sh -c "uname -m && node -v && npm -v && pnpm -v && python3 --version && java -version && go version && rustc --version && php -v && ruby -v"

# 4. Leaked container/network check (must return empty)
docker ps -a --filter "name=hh_"
docker network ls --filter "name=hh_"
```

### 4.5 Smoke-Test & Preview Verification Sequence
1. **GitHub Static Verification:** Verify Round 2 GitHub repo verification card detects Node/React/Python/Go/Rust/Ruby/PHP readiness cleanly with no rate-limit/encryption-key errors.
2. **React/Vite + Express Multi-Service Run:** Submit or trigger execution on a React/Vite + Express repository; confirm job advances through `PREPARING` -> `CLONING_SOURCE` -> `INSTALLING_DEPENDENCIES` -> `BUILDING` -> `STARTING_APPLICATION` -> `COMPLETED`.
3. **Preview Session & Proxy Verification:**
   - Open workspace Live Preview (`POST .../preview/session`).
   - Confirm iframe loads `/api/{submissions|judge}/executions/<jobId>/preview/?pt=...` with HTTP `200` (zero `/api/api/` 404).
   - Confirm `data-hackhub-preview-bridge="true"` rewrites relative paths, backend API calls under `/api/*` + `x-www-form-urlencoded` forms succeed, cookies are stripped, and UI displays WebSocket limitation cleanly.
   - Verify cross-student access fails (`403`), missing token fails (`401`), and clicking Stop destroys the container (`docker ps -a --filter "name=hh_"` empty; subsequent preview fetch returns `404`/`410`).
4. **Structured Error Verification:** Trigger execution on an unsupported repo (`octocat/Hello-World`) and confirm UI displays `UNSUPPORTED_STACK` alongside `structuredError.likelyCause` and `structuredError.recommendedNextAction`.

### 4.6 Rollback Plan
- **Emergency Execution Kill-Switch (Zero Downtime to Round 1/HackHub Core):** Set `DOCKER_EXECUTION_VERIFIED=false` or `EXECUTION_ISOLATION_MODE=unavailable` on EC2 worker and restart `hackhub-worker` — worker fails closed cleanly with `503 ENVIRONMENT_UNAVAILABLE` without touching existing submissions or Round 1 evaluations.
- **EC2 Sandbox Image Rollback:** `docker tag hackhub-sandbox:rollback-prev hackhub-sandbox:latest && sudo systemctl restart hackhub-worker`.
- **Service Rollback:** Revert Vercel deployment via Vercel Deployments instant promote, redeploy prior Render backend commit (`ExecutionJob` additive schema fields are nullable/optional and remain backward compatible with prior backend code).

### 4.7 Known Limitations
- WebSockets (`Upgrade` requests) are unsupported across the stdio-buffered `docker exec` preview bridge (`websocketSupported: false`).
- Heavy ML CUDA packages (`torch`, `tensorflow`) exceed the `750 MB` per-job cap and are blocked pre-download with `RESOURCE_LIMIT_EXCEEDED`.
- Maven/Gradle remote downloads fail closed unless `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL=true` (Maven POM SHA-1 resolver).
- Bookworm `amd64` ships Go `1.19`, Rust `1.63` / Cargo `0.66`, PHP `8.2`, Ruby `3.1` without C compilers (`gcc`/`build-essential`); offline/stdlib Go/Rust/Ruby/PHP work, while newer MSERVs, Cargo git-index crates, Packagist `github.com` zipballs, or C-extension Ruby gems hit documented toolchain/proxy limits.
- Uncached npm/PyPI installs under extreme upstream registry slowness can hit the per-job `180s`–`240s` timeout.

---

## 5. Final Verdict & Unresolved Prerequisites

**Verdict:** **`READY FOR CONTROLLED DEPLOYMENT`**

**Basis:**
- Real MongoDB `v7.0.50` persistence, index sync, sparse unique enforcement, 17-stage job transitions, structured errors, preview metadata, and DB hardening are verified locally (`6/6` persistence + `8/8` DB hardening, plus `91/91` backend suite tests, `83/83` worker unit tests, `30/30` live Docker E2E tests, `23/23` Python tests, and frontend `0` lint errors / clean production build).
- **Unresolved Production Prerequisites (not executed in this no-deploy phase):**
  1. Confirm production EC2 RAM/vCPU/EBS size and `/tmp` mount backing (`MAX_CONCURRENT_JOBS=1` required if host RAM `<= 2 GiB`).
  2. Rebuild `hackhub-sandbox:latest` on EC2 `linux/amd64` from updated `Dockerfile.sandbox` and confirm `DOCKER-USER` metadata firewall + named Cloudflare Tunnel.
  3. Sync Mongoose indexes on production MongoDB Atlas (`autoIndex: false` in `production`).
  4. Authorize commit/push, redeploy Vercel/Render/EC2, and complete the live browser/iframe smoke test.
