# HackHub Phase 3 — End-to-End Integration Audit

**Audit Date:** 2026-12-25
**Scope:** Full-stack Round 2 Universal Execution Engine integration across Frontend (`hackhub-ai-frontend-comms`), Backend (`HackHub-AI-backend-comms/HackHub-AI`), Python AI Service (`HackHub-AI-backend-comms/python-ai-service`), and Execution Worker (`execution-worker`), plus reconciliation of `execution-worker/UNIVERSAL_EXECUTION_ENGINE_REPORT.md`.
**Final Verdict:** **`READY FOR DEPLOYMENT REVIEW`**

---

## Executive Summary

End-to-end integration tracing and live loopback Docker testing uncovered **5 real integration defects** between the Phase 2 Universal Execution Engine and the HackHub frontend/backend application stack — most critically a **double `/api/api/` preview URL prefix bug** that would have caused HTTP 404 on every student and judge live preview open, plus dropped Phase 2 failure error codes (`UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED`, `DISK_QUOTA_EXCEEDED`, `JOB_CANCELLED`), stripped structured diagnostic metadata (`structuredError`, `resourcePlan`, `runtimeResult.previewRouting`), missing Go/Rust/Ruby/PHP GitHub pre-submission static inspection patterns, and missing preview-token role binding / form body parser coverage.

All 5 defects were repaired without altering Round 1 logic or weakening Docker isolation, and verified after final edits across **83 worker unit tests**, **30 live Docker E2E tests** (on clean standalone run), **91 backend regression & 3-tier E2E tests**, **23 Python AI tests**, and **frontend lint + production TypeScript/Vite build**. Local integration is clean and code-complete for deployment review, with live MongoDB persistence and deployed Vercel/Render/EC2 verification explicitly documented below as deployment prerequisites (local `mongod`/`mongosh` binaries are unavailable on this host).

---

## 1. Frontend Integration Status

Inspected `src/api/client.ts`, `src/api/executions.ts`, `src/hooks/useExecutions.ts`, `src/types/index.ts`, `src/components/student-workspace/Round2RepoSubmissionForm.tsx`, `src/components/student-workspace/StudentExecutionPreviewCard.tsx`, and `src/components/judge-workspace/ExecutionPanel.tsx`.

- **API Wiring & Polling Architecture:**
  - `Round2RepoSubmissionForm.tsx` triggers repository verification and Round 2 submission creation/update, displaying the static Execution Readiness Plan during GitHub verification.
  - `useExecutions.ts` polls active job state on HTTP intervals (`2–2.5s` status, `1.5s` logs) via student `/api/submissions/executions/*` and judge `/api/judge/.../executions` endpoints — HackHub uses HTTP polling rather than SSE/WebSockets.
- **Type & Diagnostic Alignment:**
  - `src/types/index.ts` updated so `BuildResult.status` includes `"unsupported"`, `RuntimeResult` includes `previewRouting`, `InstallResult` includes `detectedManifest`, `cacheHit`, and `failureClassification`, and `ExecutionJob` includes `structuredError` and `resourcePlan`.
  - `ExecutionPanel.tsx` renders distinct callout titles for `RESOURCE_LIMIT_EXCEEDED` and `UNSUPPORTED_STACK`, displays `structuredError.likelyCause` and `structuredError.recommendedNextAction`, and appends `previewRouting.websocketLimitation` in preview banners.
  - `StudentExecutionPreviewCard.tsx` displays `structuredError.likelyCause` and `structuredError.recommendedNextAction` alongside `failureReason`.
- **Status Banner Nuance:**
  - `LIFECYCLE_STAGES` in `ExecutionPanel.tsx` displays a 9-stage pill strip; `QUEUED` and `ANALYZING_RESULTS` sit outside that 9-pill array and surface via status badge and progress state.
- **Verified Checks:** `oxlint` (`0 errors`, `358` pre-existing warnings across `216` files) and `tsc -b && vite build` (`2808 modules transformed`, exit `0`).

---

## 2. Backend Integration Status

Inspected `HackHub-AI/server.js`, `models/ExecutionJob.js`, `controllers/executionController.js`, `services/executionService.js`, `services/githubService.js`, `services/studentWorkspaceService.js`, `routes/executionRoutes.js`, `routes/internalExecutionRoutes.js`, and `routes/submissionRoutes.js`.

- **Request Lifecycle & Fail-Closed Security:**
  - Caller-supplied `sourceUrl`, `files`, `ephemeralAuthToken`, and `callbackUrl` are rejected (`400`) in `executionController`; the backend resolves authorized team submission metadata directly from DB records and forwards execution requests with `X-Execution-Secret` to `EXECUTION_WORKER_URL`.
  - When `EXECUTION_WORKER_URL` is unreachable or worker health reports unisolated execution, execution fails closed with `ENVIRONMENT_UNAVAILABLE`.
  - Worker completion/status callbacks (including `POST /api/internal/executions/complete`, which supports `25mb` JSON bodies in `HackHub-AI/server.js`) require valid `X-Execution-Secret` authentication.
- **Schema & Projection Completeness (Fixed):**
  - `ExecutionJob` (`models/ExecutionJob.js`) and `VALID_ERROR_CODES` (`services/executionService.js`) now accept `UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED`, `DISK_QUOTA_EXCEEDED`, and `JOB_CANCELLED`.
  - `ExecutionJob`, `handleJobCompletion`, `getExecutionReport`, `listSubmissionExecutions`, and `studentWorkspaceService.js` (`executionSummary`) now persist and expose `structuredError`, `resourcePlan`, and `runtimeResult.previewRouting`.
  - `handleJobCompletion` maps `CANCELLED` status to `errorCode = "JOB_CANCELLED"` alongside `TIMED_OUT -> "EXECUTION_TIMEOUT"`.
- **GitHub Pre-Submission Verification (`services/githubService.js`):**
  - Extended `PROJECT_MANIFEST_FILES` and `buildStaticInspectionPlan()` with `go.mod`, `go.work`, `Cargo.toml`, `Cargo.lock`, `Gemfile`, `Gemfile.lock`, `composer.json`, `composer.lock`, and `nuxt`/`svelte`/`astro` config + `.rs`/`.rb`/`.php` extension recognition so supported universal stacks report accurate confidence before worker execution.
- **Role Privacy:**
  - Student endpoints continue stripping judge-private `aiAnalysis` (`phase3_fullstack_worker_e2e.test.js` verified `finalJob.aiAnalysis === undefined`).

---

## 3. Worker Integration Status

Inspected `execution-worker/server.js`, `services/sandboxRunner.js`, `services/previewSessionManager.js`, `adapters/*`, `security/*`.

- **Worker HTTP Contract:**
  - Exposes `/health`, `/execute`, `/status/:jobId`, `/cancel/:jobId`, and `/preview/:jobId/*`, reporting container capabilities, structured error taxonomy (`errorTaxonomy.js`), preflight resource planning (`resourcePlanner.js`), content-addressed dependency caching (`dependencyCache.js`), and repo intelligence (`repoIntelligence.js`).
- **Multi-Service Preview Metadata Propagation (Fixed):**
  - `previewSessionManager.js` (`registerPreviewSession` and `getPreviewSessionStatus` via `buildPreviewRoutingMeta`) and `sandboxRunner.js` now include `previewRouting` (`primaryPort`, `backendPort`, `apiPrefixes: ["/api", "/graphql", "/health", "/trpc", "/__api"]`, `websocketSupported: false`, `websocketLimitation`) so backend `/preview/session` responses and persisted reports accurately reflect multi-service routing and stdio-bridge WebSocket constraints.
- **Path-Prefix Routing Update:**
  - Added `/trpc` alongside `/api`, `/graphql`, and `/health` in `forwardHttpToPreviewSession()` so tRPC backend endpoints route to `backendPort` in multi-service deployments.

---

## 4. Actual End-to-End Test Results

All checks listed below were executed after all Phase 3 edits:

| Component | Command / Suite | Observed Result | Notes & Conditions |
|---|---|---|---|
| **3-Tier HTTP E2E** | `HackHub-AI`: `node tests/phase3_fullstack_worker_e2e.test.js` | **3 passed, 0 failed** | **REAL** `HackHub-AI/server.js` HTTP <-> **REAL** `execution-worker/server.js` <-> **REAL** `hackhub-sandbox:latest` container cloning public GitHub repos (`octocat/Spoon-Knife` preview HTTP 200 & `octocat/Hello-World` `UNSUPPORTED_STACK`); **in-memory Mongoose store & stubbed `pythonAiClient`** used because local `mongod`/`mongosh` is absent. |
| **Backend Suites** | `HackHub-AI`: 9 suites (`phase3_fullstack_worker_e2e`, `code_execution_agent`, `p0_remediation`, `phase6_security_contract`, `round2_github_eval_e2e`, `round2_github_verification_rate_limit`, `round2_delegated_submission_authorization`, `audit_notification_schema_regressions`, `round2_project_dev_platform`) | **91 passed, 0 failed** (`3+10+11+12+17+17+6+5+10`) | Ran with Mongoose model mocks where MongoDB daemon is absent (`Mongod` unavailable locally). |
| **Worker Unit Suites** | `execution-worker`: `npm test` (8 suites) | **83 passed, 0 failed** (`10+27+3+5+15+9+7+7`) | Deterministic sandbox/unit suite (`index`, `security_remediation`, `phase6_worker_regressions`, `round2_live_preview_and_monorepo`, `worker_docker_regressions`, `round2_execution_repair`, `universal_adapters`, `phase2_universal_engine`). |
| **Worker Live Docker** | `execution-worker`: `npm run test:docker` (`tests/live_docker_integration.test.js`) | **30 passed, 0 failed** (`4m20s` clean standalone run) | **Caveat:** An earlier run overlapped with backend suites took `16m02s` and failed Test 30 (`Svelte+Vite`) with `TIMED_OUT` at `180s`; isolated `Svelte+Vite` diagnostic run completed in `12,286ms`, and clean standalone `npm run test:docker` passed `30/30`. |
| **Python AI Service** | `python-ai-service`: `./venv/bin/pytest -q tests/test_round2_eval_pipeline_e2e.py tests/test_round2_remediation.py tests/test_phase6_regressions.py` | **23 passed** (`1.05s`) | Independent unit/regression verification of Python Round 2 evaluation service. |
| **Frontend Checks** | `hackhub-ai-frontend-comms`: `npm run lint` & `npm run build` | **0 errors** (`358` pre-existing warnings), **exit 0** (`2808 modules`, `284ms`) | TypeScript compilation (`tsc -b`), `oxlint`, and production bundle build succeeded cleanly. |
| **Docker Cleanup** | `docker ps -a --filter "name=hh_"` & `docker network ls --filter "name=hh_"` | **0 containers, 0 networks** | Verified after final `npm run test:docker` completion. |

---

## 5. Preview Functionality & Multi-Service Routing

- **Preview URL Flow (Fixed):**
  1. Backend `POST /api/submissions/executions/:jobId/preview/session` (and `/api/judge/...`) checks worker `getPreviewSessionStatus(jobId)`, signs an HMAC `pt` preview token (`EXECUTION_PREVIEW_SECRET`), and returns `apiPreviewUrl: "/api/{submissions|judge}/executions/:jobId/preview/?pt=..."`.
  2. Frontend `resolveFullPreviewUrl()` (`src/api/executions.ts`) strips the leading `/api` when `apiClient.defaults.baseURL` already ends with `/api` (`http://localhost:5000/api` or `https://hack-hub-0ort.onrender.com/api`), eliminating `/api/api/...` 404s.
- **CORS & Frame Embedding (`HackHub-AI/server.js`):**
  - `PREVIEW_ROUTE_RE` permits `Origin: null` strictly on execution preview routes (sandboxed iframe origin behavior), rewrites `./` relative assets to preserve `?pt=`, injects the runtime `data-hackhub-preview-bridge="true"` script, sets `Content-Security-Policy` `frame-ancestors`, and now preserves `application/x-www-form-urlencoded` request bodies via `express.text(...)`.
- **Multi-Service Routing Verification Scope:**
  - Worker-level multi-service routing (`/`, `/api/*`, `/graphql`, `/__api/*`) inside Docker containers is live-tested in `live_docker_integration.test.js` (Test 13 Express+React, Test 21 monorepo npm React+Vite+Express, Test 24 React+FastAPI dual-port, Test 30 Go+HTML `/`, `/api/info`, `/graphql`) and `round2_live_preview_and_monorepo.test.js` Test 5.
  - Through the 3-tier Backend HTTP stack (`phase3_fullstack_worker_e2e.test.js`), live container HTML preview + stop cleanup (`POST .../preview/stop` -> subsequent fetch `404/410`) ran end-to-end; multi-service `/api/*` + `x-www-form-urlencoded` forwarding through all 3 tiers simultaneously rests on unit/CORS/parser verification plus worker-level Docker routing tests rather than a separate live 3-tier multi-service HTTP test case.
- **Explicit Limitation:** WebSocket `Upgrade` connections are not tunneled across the stdio-buffered `docker exec` preview bridge (`previewRouting.websocketSupported: false`).

---

## 6. Error and Log Propagation

- Worker `sandboxRunner.js` normalizes terminal failures into `errorCode`, `failureReason`, bounded `logs`, and `structuredError` (`code`, `diagnosticCode`, `legacyErrorCode`, `stage`, `explanation`, `likelyCause`, `recommendedNextAction`, `recentLogs`), plus `resourcePlan` when blocked or sized.
- Verified live across Backend <-> Worker <-> Docker in `phase3_fullstack_worker_e2e.test.js`:
  - **Public Unsupported Repo (`octocat/Hello-World`):** Backend Express received `status: "UNSUPPORTED"`, `errorCode: "UNSUPPORTED_STACK"`, and non-empty `structuredError.likelyCause` + `recommendedNextAction` via signed internal completion webhook and returned them intact via `GET /api/judge/executions/:jobId`.
  - **Preflight Resource Cap (`RESOURCE_LIMIT_EXCEEDED`):** Signed internal webhook payload carrying `RESOURCE_LIMIT_EXCEEDED` + `resourcePlan.profile === "ml_heavyweight"` persisted and returned intact via judge status API; real container block for `torch + tensorflow` verified in Docker Test 28.
  - **Stage Statuses:** Worker callbacks advance `PREPARING -> CLONING_SOURCE -> VALIDATING_SOURCE -> DETECTING_RUNTIME -> INSTALLING_DEPENDENCIES -> BUILDING -> RUNNING_TESTS -> STARTING_APPLICATION -> CAPTURING_EVIDENCE -> COMPLETED/FAILED/UNSUPPORTED/TIMED_OUT/CANCELLED`, consumed by frontend 1.5s–2.5s polling hooks.

---

## 7. Security and Session Isolation

- **Per-Job Container Isolation:** Preserved non-root UID `10001:10001`, `--network=none` runtime execution, `--read-only` root filesystem, `noexec` `/tmp` & `/home/hackhub`, `--cap-drop=ALL` + `--cap-add=DAC_OVERRIDE` + `--cap-add=DAC_READ_SEARCH`, `no-new-privileges`, bounded PIDs/memory/CPU/disk quota, and host scratch dir at `/var/cache/hh-job`. Dependency network downloads remain restricted to ephemeral `--internal` bridge networks with the SSRF-pinned install proxy.
- **Session Ownership & Token Hardening:**
  - `executionService.issuePreviewSession` and `proxyPreviewRequest` enforce team membership / assigned judge / organizer RBAC. `phase3_fullstack_worker_e2e.test.js` verified another team's student receives `403` and unauthenticated `/preview/` requests without `?pt=` or `Authorization` receive `401`.
  - `proxyPreviewRequest` now additionally validates `parsedPt.role === actorUser.role` so a stale token cannot bypass role changes.
  - Cookie headers are stripped across the preview bridge (`round2_live_preview_and_monorepo.test.js`), preventing cookie leakage across sessions.
- **Lifecycle Cleanup:** Active preview containers and temporary workspace dirs are destroyed immediately on `POST .../preview/stop`, `/cancel`, `DISK_QUOTA_EXCEEDED`, startup crash, or `SIGTERM` (`docker ps -a --filter "name=hh_"` and `docker network ls --filter "name=hh_"` both empty).

---

## 8. Defects Found During Phase 3 Audit

1. **[HIGH] Double `/api/api/` Preview URL Prefix Bug (`src/api/executions.ts`):** `apiClient.defaults.baseURL` always normalizes to end with `/api`, yet `issuePreviewSession()` returned `apiPreviewUrl: "/api/..."`. Both `ExecutionPanel.tsx` and `StudentExecutionPreviewCard.tsx` concatenated them into `/api/api/submissions/executions/.../preview/?pt=...` -> HTTP 404.
2. **[HIGH] Dropped Phase 2 `errorCode` Values & Missing Diagnostic Fields (`models/ExecutionJob.js`, `services/executionService.js`, `services/studentWorkspaceService.js`):** Backend Mongoose `enum` and `VALID_ERROR_CODES` lacked `UNSUPPORTED_STACK`, `RESOURCE_LIMIT_EXCEEDED`, `DISK_QUOTA_EXCEEDED`, and `JOB_CANCELLED`, and schemas/projections omitted `structuredError`, `resourcePlan`, and `runtimeResult.previewRouting`.
3. **[MEDIUM] GitHub Static Verification Blind to Go, Rust, Ruby, and PHP (`services/githubService.js`):** `PROJECT_MANIFEST_FILES` and `buildStaticInspectionPlan()` lacked `go.mod`, `go.work`, `Cargo.toml`, `Gemfile`, `composer.json`, and `svelte`/`nuxt`/`astro` config matching, misclassifying these stacks as `Unknown` / `low` confidence during Round 2 URL verification.
4. **[MEDIUM] Missing `previewRouting` Propagation, Form Body Support & Preview Token Role Check (`previewSessionManager.js`, `sandboxRunner.js`, `server.js`, `executionService.js`):** Multi-service routing prefixes & WebSocket limitation metadata were not attached to preview status/execution reports; `/trpc` wasn't forwarded; `PREVIEW_ROUTE_RE` `express.text` lacked `application/x-www-form-urlencoded`; and `proxyPreviewRequest` didn't verify `parsedPt.role === actorUser.role`.
5. **[MEDIUM] Incomplete UI Error & Routing Display (`src/types/index.ts`, `ExecutionPanel.tsx`, `StudentExecutionPreviewCard.tsx`):** UI banners grouped all `UNSUPPORTED` statuses under generic runtime-unavailable wording and did not render `structuredError.likelyCause`, `recommendedNextAction`, or `websocketLimitation`.

---

## 9. Fixes Made, Files Changed & Phase 2 Report Reconciliation

### 9.1 Fixes & Modified Files
- `hackhub-ai-frontend-comms/src/api/executions.ts` — Stripped overlapping `/api` prefix in `resolveFullPreviewUrl()` and added `previewRouting` to `PreviewSessionResponse`.
- `hackhub-ai-frontend-comms/src/types/index.ts` — Added `"unsupported"` build status, `previewRouting`, `structuredError`, `resourcePlan`, and extended `installResult` metadata.
- `hackhub-ai-frontend-comms/src/components/judge-workspace/ExecutionPanel.tsx` & `StudentExecutionPreviewCard.tsx` — Added specific `RESOURCE_LIMIT_EXCEEDED` / `UNSUPPORTED_STACK` labels, `structuredError` actionable guidance, and WebSocket limitation notes.
- `HackHub-AI-backend-comms/HackHub-AI/models/ExecutionJob.js`, `services/executionService.js`, `services/studentWorkspaceService.js` — Added Phase 2 `errorCode` enums and persisted/projected `structuredError`, `resourcePlan`, `JOB_CANCELLED`, and `runtimeResult.previewRouting`; enforced `parsedPt.role === actorUser.role`.
- `HackHub-AI-backend-comms/HackHub-AI/server.js` — Added `"application/x-www-form-urlencoded"` to `PREVIEW_ROUTE_RE` `express.text(...)`.
- `HackHub-AI-backend-comms/HackHub-AI/services/githubService.js` — Added Go, Rust, Ruby, PHP, Nuxt, Svelte, and Astro detection to static inspection.
- `execution-worker/services/previewSessionManager.js` & `services/sandboxRunner.js` — Attached `buildPreviewRoutingMeta()` onto session status and execution report `runtimeResult.previewRouting`; added `/trpc` backend prefix forwarding.
- `HackHub-AI-backend-comms/HackHub-AI/tests/phase3_fullstack_worker_e2e.test.js` — Added 3-tier loopback HTTP E2E integration regression test.
- Zero Round 1 evaluation, scoring, or unrelated files were modified; zero `.env` or secret files were read or altered.

### 9.2 Reconciliation of `execution-worker/UNIVERSAL_EXECUTION_ENGINE_REPORT.md` (Phase 2 Report)
1. **Test Numbering & Counts:** `npm test` (`8 suites`, **83 passed, 0 failed** total: `index` 10, `security_remediation` 27, `phase6_worker_regressions` 3, `round2_live_preview_and_monorepo` 5, `worker_docker_regressions` 15, `round2_execution_repair` 9, `universal_adapters` 7, `phase2_universal_engine` 7) and `npm run test:docker` (**30/30** in standalone rerun) align accurately. Note clearly that Test 29 in `live_docker_integration.test.js` measures Maven host SHA-1 `resolveMavenDependencies`, cold/warm `npm` cache (`424ms` vs `333ms`), and `pnpm` offline/opt-in checks, whereas the standalone `514ms` live `pnpm` / heavy scientific Python benchmark (`Matrix Row 1/2/4` with `numpy`+`pandas`+`scikit-learn` & `opencv-python-headless`) originated from an earlier standalone `live_matrix_verify.js` run prior to final adapter edits.
2. **Live-Tested vs Unit-Tested Stacks:**
   - **Live Docker Executed (`hackhub-sandbox:latest`):** Static HTML/JS/CSS/MJS/JSON, Express, Fastify, React+Vite, Svelte+Vite, Next.js 14 (`--pids-limit=128`), FastAPI (`requirements.txt` & `pyproject.toml`), Flask, PyPI SSRF proxy install, Go (`go build` + Go+HTML polyglot), Rust (`Cargo.toml` zero-external-dep offline), Ruby (`app.rb`), PHP (`index.php`), Gradle, standalone `javac`, React/SPA + FastAPI dual-port, Express + React/Vite monorepo.
   - **Unit / Contract Tested Only:** Angular CLI, Create React App, Vue CLI, NestJS, Hapi, Remix, Nuxt, Astro, Streamlit, Django (`universal_adapters.test.js` / `phase2_universal_engine.test.js`), plus external dependency manifests for Rust crates, Ruby gems, and PHP Composer (tested offline / SSRF-unit level).
3. **Runtime Versions Verified in Sandbox (`task-4169` Test 3):** Node `v20.20.2`, npm `11.21.3`, npx `11.21.3`, pnpm `9.15.4`, yarn `1.22.22`, Python `3.11.2`, pip `23.0.1`, git `2.39.5`, OpenJDK `17.0.21.1` (`javac 17.0.21.1`), Apache Maven `3.8.7`, Gradle `8.10.2`. (Note: native Go/Rust/Ruby/PHP compilers inside `Dockerfile.sandbox` also passed Test 27 cleanly.)
4. **Explicit Known Limitations:**
   - **Maven:** Offline sandbox execution remains limited unless `EXECUTION_ALLOW_JAVA_MAVEN_INSTALL=true` (host SHA-1 resolution); multi-module/arbitrary third-party Maven plugin graphs without pre-populated cache can still require host opt-in.
   - **Heavy ML Packages:** Preflight `ResourcePlanner` intentionally blocks combined/oversized heavy ML stacks (`torch + tensorflow`) with `RESOURCE_LIMIT_EXCEEDED` before downloading multi-GB CUDA wheels into bounded sandboxes.
   - **WebSockets:** Unsupported over the stdio-buffered preview HTTP bridge (`websocketSupported: false`, surfaced explicitly in UI and API metadata).
   - **Install Timeout Sensitivity:** Uncached/unpinned third-party registry installs under network stalls can still approach the 180s per-job cap (`TIMED_OUT`), observed once during overlapped Test 30 before passing in `4m20s` total (`12.3s` isolated).

---

## 10. Remaining Deployment Prerequisites

Before marking production live-ready after commit approval:
1. **Live MongoDB E2E Validation:** Re-run `HackHub-AI` integration against a real MongoDB instance (local `mongod` binary was absent on this host, so persistence queries used an in-memory stub during 3-tier E2E).
2. **EC2 `x86_64` Sandbox Image Rebuild:** Rebuild `hackhub-sandbox:latest` on the Ubuntu AWS EC2 worker from updated `execution-worker/Dockerfile.sandbox` so ARM64 local Docker additions match `x86_64` production.
3. **Production Redeploy & Env Verification:** Deploy updated Frontend (Vercel), Backend (Render), and Worker (EC2 via Cloudflare Tunnel) using existing configured `EXECUTION_WORKER_URL`, `EXECUTION_WORKER_SECRET`, `EXECUTION_PREVIEW_SECRET`, `DOCKER_EXECUTION_VERIFIED=true`, and `EXECUTION_ALLOW_INSTALL_NETWORK=true`.
4. **Post-Deploy Live Smoke Click-Through:** Verify in a real browser that a student Round 2 submission of a Vite+Express multi-service repo renders inside the workspace preview iframe (no `/api/api/` 404, functional backend `/api/*` + form POST calls, live AI/structured error card on `UNSUPPORTED_STACK`).
