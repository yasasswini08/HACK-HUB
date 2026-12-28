# HackHub `execution-worker` — Local Testing & Universal Execution Audit

**Audit Date:** December 25, 2026  
**Repository Commit Tested:** `73e5661` (`master`, before Phase 6 Next.js thread-pool fix) + local targeted fixes in `execution-worker/`  
**Scope:** Local macOS + Docker Desktop verification of `execution-worker/` only (zero EC2, Render, `.env`, or Round 1 modifications)

---

## 1. Environment Verification

| Component | Observed Value / State | Status |
|---|---|---|
| Host OS & Architecture | macOS `26.6` (`Build 25G72`), `arm64` | PASS |
| Host RAM & Free Disk | `16 GiB` (`17179869184` bytes), `326 GiB` free on `/System/Volumes/Data` | PASS |
| Host Node.js / npm | `Node v26.11.1`, `npm 11.20.0` | PASS |
| Local `.env` file | Not present (`execution-worker/.env` absent; `.env.example` verified only) | PASS |
| Docker Daemon | Docker `29.10.2` (`build 57d3ebd`), `aarch64`, `10` CPUs, `7.75 GiB` VM RAM (`8319438848` bytes) | PASS |
| Sandbox Image | `hackhub-sandbox:latest` (`arm64`, ID `sha256:c5a061771941...`, size `1.36 GB` / `1362272974` bytes) | PASS |
| Sandbox Container Toolchains | UID `10001:10001` (`hackhub`), Node `v20.20.2`, npm `11.21.3`, pnpm `9.15.4`, yarn `1.22.22`, Python `3.11.2`, pip `23.0.1`, OpenJDK/javac `17.0.21.1`, Apache Maven `3.8.7`, Gradle `8.10.2`, git `2.39.5` | PASS |
| Worker Default Posture (`/health`) | `mode: "unavailable"`, `isolated: false`, `canExecuteUntrustedCode: false` when `DOCKER_EXECUTION_VERIFIED` is unset | PASS |
| Worker Docker-Verified `/health` | HTTP `200`, `status: "healthy"`, `version: "2.1.0"`, `mode: "docker_container"`, `isolated: true`, `realDockerVerified: true` (`EXECUTION_ISOLATION_MODE=docker`, `DOCKER_EXECUTION_VERIFIED=true`) | PASS |

**Environment observation:** In `security/isolationRuntime.js` (`getRuntimeProbes`, lines 124–131), `/health` probes `python3`, `javac`, `mvn`, `gradle`, and `git` on the worker host (`runtimes.maven: false`, `runtimes.gradle: false` on this Mac), while student code actually compiles and executes inside `hackhub-sandbox:latest` where Maven `3.8.7` and Gradle `8.10.2` are present.

---

## 2. Existing Test Suite Results (Pre-Fix Baseline at `73e5661`)

### A. Unit & Regression Suites (`cd execution-worker && npm test`)

| Suite | Result | Observed Counts | Status |
|---|---|---|---|
| `tests/index.test.js` | Passed | `10 passed, 0 failed out of 10` *(note: Seatbelt host sandbox blocked local loopback GET with `EPERM`, verified honest `PARTIAL_SUCCESS`)* | PASS |
| `tests/security_remediation.test.js` | Passed | `27 passed, 0 failed out of 27` | PASS |
| `tests/phase6_worker_regressions.test.js` | Passed | `3 passed, 0 failed` | PASS |
| `tests/round2_live_preview_and_monorepo.test.js` | Passed | `5 passed, 0 failed out of 5` | PASS |
| `tests/worker_docker_regressions.test.js` | Passed | `15 passed, 0 failed out of 15` | PASS |
| `tests/round2_execution_repair.test.js` | Passed | `9 passed, 0 failed out of 9` | PASS |
| `tests/universal_adapters.test.js` | Passed | `7 passed, 0 failed out of 7` | PASS |

### B. Live Docker Suite (`cd execution-worker && npm run test:docker`)

- **`tests/live_docker_integration.test.js` (Baseline at `73e5661`):** `25 passed, 0 failed out of 25` — Status: **PASS**.

---

## 3. Project Compatibility Matrix (Live Local Docker + Worker HTTP Server)

All projects below were executed end-to-end through `server.js` (`POST /execute`, `/status/:jobId`, `POST /preview/:jobId/request`, `POST /preview/:jobId/stop`) with real package installs (over ephemeral `--internal` Docker network + SSRF CONNECT proxy), real builds, real container startups under `--network=none --read-only --user=10001:10001 --pids-limit=128 --memory=1024m`, and zero mocked adapters.

| Category | Required Test | Adapter Selected | Stage Outcome | Preview / HTTP Check | Status |
|---|---|---|---|---|---|
| Static HTML/CSS/JS | Serve HTML, CSS, `.mjs`, `.json` | `StaticHtmlAdapter` | `COMPLETED` | `/`, `/style.css`, `/app.mjs`, `/data.json` all `200` | **PASS** |
| React + Vite | Install, build, and preview (`react`, `vite`) | `NodeJsViteAdapter` | `COMPLETED` | `200` on `/` + built `/assets/*.js` | **PASS** |
| React + CRA | Install, build, preview (`react-scripts@5.0.1`) | `FrontendSpaAdapter` | `COMPLETED` | `200` on `/` via SPA static server | **PASS** |
| Next.js | Build and startup (`next@14.2.21`) — **Initial Baseline** | `NextJsAdapter` | `PARTIAL_SUCCESS` (`BUILD_FAILED`) | `spawn /usr/local/bin/node EAGAIN` in `jest-worker` | **FAIL** |
| Next.js | Build and startup (`next@14.2.21`) — **After Phase 6 Fix** | `NextJsAdapter` | `COMPLETED` | `200` SSR HTML (`Next Live App`) | **PASS** |
| Node.js + Express | Install (`express@^4.21.2`), REST GET/POST | `NodeJsExpressAdapter` | `COMPLETED` | `GET /health` `200`, `POST /api/echo` `200` | **PASS** |
| Python + FastAPI | Install (`fastapi`, `uvicorn`), startup | `PythonAdapter` | `COMPLETED` | `GET /health` `200` (`{"ok":true,"stack":"fastapi"}`) | **PASS** |
| Python + Flask | Install (`flask`), CLI launch without `PORT` env | `PythonAdapter` | `COMPLETED` | `GET /` `200` (`-m flask --app app:app run`) | **PASS** |
| Python + Django | Install (`django@5.1.4`), `manage.py runserver --noreload` | `PythonAdapter` | `COMPLETED` | `GET /` `200` (`{"ok": true, "stack": "django"}`) | **PASS** |
| Java + Maven | Standard `pom.xml` without pre-vendored `.m2` cache | `JavaAdapter` | `UNSUPPORTED` (`environment_limitation`) | Fail-closed: proxy disabled for Maven/Gradle | **BLOCKED** |
| Java + Gradle | Pure-JDK `build.gradle` JAR compile & HTTP server | `JavaAdapter` | `COMPLETED` | `GET /` `200` (`Gradle Live OK`) | **PASS** |
| Monorepo | Root npm `workspaces: ["packages/*"]` (`api` + `web`) | `MultiServiceAdapter` | `COMPLETED` | `/` (`200`, Vite asset), `/api/health` (`200`) | **PASS** |
| Multi-service | Frontend (`React+Vite`) + Backend (`Express`) dual-port | `MultiServiceAdapter` | `COMPLETED` | `/` -> UI `200`, `/api/greeting` -> Express `200` | **PASS** |
| Real GitHub Clone (Static) | `https://github.com/mdn/beginner-html-site-styled` | `StaticHtmlAdapter` | `COMPLETED` (`3.7s`, commit `ce5b1ce`) | `GET /` `200` (`<html` verified) | **PASS** |
| Real GitHub Clone (`AiMedScan`) | `https://github.com/yasasswini08/AiMedScan@d7a6b1c` | `MultiServiceAdapter` | `PARTIAL_SUCCESS` (`BUILD_FAILED`) | Clone + SSRF install passed; fails on repo JSX in `.js` | **PASS** *(honest repo error)* |

---

## 4. Actual Execution & Heavy Dependency Feasibility Results

### A. Measured PyPI / npm Package Footprints (Pre-Download Check)

| Ecosystem | Package | Latest Version Inspected | Archive / Wheel or Unpacked Size | Fits Default Limits (`250 MB` disk / `512 MB` `/tmp` / `1024 MB` RAM)? | Matrix Status |
|---|---|---|---|---|---|
| npm | `vite` | `8.4.6` | `2.51 MiB` unpacked (`5` deps) | Yes | **PASS** (tested `vite@5.4.11`) |
| npm | `express` | `5.3.0` | `0.07 MiB` unpacked (`28` deps) | Yes | **PASS** (tested `express@^4.21.2`) |
| npm | `react-scripts` | `5.0.1` | `0.11 MiB` pkg + `48` deps (~`200+ MB` tree) | Fits tight under `250 MB` for base CRA | **PASS** |
| npm | `next` + `@next/swc-linux-arm64-gnu` | `16.5.3` | `189.64 MiB` + `91.18 MiB` unpacked | **No for `next@16` (`>250 MB`)**; `next@14.2.21` fits | **PASS** (`next@14.2.21`) / **BLOCKED** (`next@16` >250 MB) |
| PyPI | `fastapi` + `uvicorn` | `0.168.5` / `0.58.0` | `0.16 MB` + `0.09 MB` wheel | Yes | **PASS** (`fastapi==0.115.6` / `uvicorn==0.34.0`) |
| PyPI | `flask` / `django` | `3.1.3` / `6.1.4` | `0.10 MB` / `8.05 MB` wheel | Yes | **PASS** (`flask==3.1.0` / `django==5.1.4`) |
| PyPI | `numpy` | `2.5.5` | `14.58 MB` wheel | Yes | **PASS** (live Docker `numpy==2.1.3`, `COMPLETED`) |
| PyPI | `opencv-python-headless` + `numpy` | `5.1.0.95` | `34.14 MB` + `14.58 MB` wheel | Yes | **PASS** (live Docker `4.10.0.84` + `2.1.3`, `31.6s`, preview `200`) |
| PyPI | `pandas` / `scikit-learn` / `scipy` | `3.1.2` / `1.10.0` / `1.18.1` | `11.22 MB` / `8.83 MB` / `32.45 MB` wheel | Estimated borderline combined (`~180–240 MB` unpacked) | **NOT TESTED** live (size checked via PyPI API) |
| PyPI | `geopandas` | `1.2.1` | `0.35 MB` wheel (+ `pyogrio`/`gdal`, `pyproj`, `shapely`, `pandas`, `numpy`) | Estimated marginal/close to `250 MB` unpacked quota | **NOT TESTED** live (size checked via PyPI API) |
| PyPI | `tensorflow` | `2.22.1` | `289.96 MB` wheel (~`900 MB` unpacked) | **No** — exceeds `250 MB` workspace `diskQuotaMb` | **BLOCKED** (pre-download quota check) |
| PyPI | `torch` | `2.16.0` | `468.03 MB` wheel (~`1.2–1.5 GB` unpacked) | **No** — exceeds `250 MB` `diskQuotaMb`, strains `512 MB` `/tmp` & `1024 MB` RAM | **BLOCKED** (pre-download quota check) |

---

## 5. Security Verification (Live Worker + Container Checks)

| Control | Verification Method & Observed Result | Status |
|---|---|---|
| Per-job Docker isolation | Distinct `hh_job_*` container created per execution (`--user=10001:10001`), destroyed in teardown | **PASS** |
| Read-only rootfs | Writing `/etc/hh_ro_probe` inside running student container returned `EROFS` | **PASS** |
| No unrestricted network (`--network=none`) | `net.connect('1.1.1.1', 443)` inside executing container returned `ENETUNREACH` | **PASS** |
| Worker endpoint authentication | `POST /execute` without `X-Execution-Secret` returned HTTP `401` | **PASS** |
| SSRF source URL protection | `sourceUrl: "http://169.254.169.254/latest/meta-data/"` blocked with `status: "FAILED"`, `errorCode: "SECURITY_BLOCKED"` | **PASS** |
| SSRF callback URL validation | `callbackUrl: "http://169.254.169.254/latest/meta-data/"` rejected synchronously with HTTP `400` | **PASS** |
| Install proxy allowlist & `--internal` net | Covered by live Test 17 (`live_docker_integration.test.js`): metadata/private/raw-IP CONNECT blocked, `--internal` net removed cleanly | **PASS** |
| Resource limits & quota | `--cpus=1.0`, `--memory=1024m`, `--pids-limit=128`, `--read-only`, `noexec` `/tmp` & `/home/hackhub`, `250 MB` disk quota (`Test 20`) | **PASS** |
| Secret isolation & log redaction | `EXECUTION_WORKER_SECRET` and `ephemeralAuthToken` (`ghp_AUDITSECRET...`) absent from `process.env` inside container (`hasWorkerSecret: false`, `hasToken: false`) and redacted from worker logs | **PASS** |
| Preview isolation & cookie stripping | Cross-job preview request returned `404`; `Set-Cookie` header stripped (`setCookieStripped: true`) | **PASS** |
| Cancellation & zero leaked resources | `POST /cancel/:jobId` transitioned running job to `CANCELLED`; `docker ps -a -q --filter name=hh_` returned empty after every batch and test run | **PASS** |

---

## 6. Confirmed Defects Found During Audit

1. **Defect #1 (High — Fixed): Next.js build crashes with `spawn /usr/local/bin/node EAGAIN` under `--pids-limit=128` on multi-core hosts**
   - **Location:** [isolationProvider.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationProvider.js#L153-L157), [NextJsAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/NextJsAdapter.js#L35-L125), [processManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/processManager.js#L85-L98)
   - **Root Cause:** Although `--cpus=1.0` caps container CPU time, Linux `/proc` and Node `os.cpus()` inside Docker still expose all host CPU cores (`10` on this Mac). Unbounded `jest-worker` processes plus default V8 platform thread pools (`WorkerThreadsTaskRunner`), libuv threads (`UV_THREADPOOL_SIZE`), and SWC Rayon threads (`RAYON_NUM_THREADS`) exceed `--pids-limit=128`, causing `pthread_create` / `uv_thread_create` to abort with `EAGAIN` during `npx --no-install next build`.
   - **Isolation proof:** Running with `UV_THREADPOOL_SIZE=1 RAYON_NUM_THREADS=1` alone still crashed in `WorkerThreadsTaskRunner::DelayedTaskScheduler::Start`; adding `NODE_OPTIONS=--v8-pool-size=1` immediately resolved it on an unmodified Next.js `14.2.21` project while retaining `--pids-limit=128`.

2. **Defect #2 (Low / Architectural Note — Unchanged): `/health` `runtimes` probes host binaries rather than sandbox container binaries**
   - **Location:** [isolationRuntime.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js#L124-L131)
   - **Details:** Reports host-side `mvn` and `gradle` availability (`false` on hosts where only Docker + `hackhub-sandbox:latest` are installed), even though Maven `3.8.7` and Gradle `8.10.2` exist inside the container image. Left unchanged to keep `/health` fast and synchronous without spawning a container per health probe.

---

## 7. Fixes Implemented

1. [isolationProvider.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationProvider.js#L154-L157): Added `NEXT_TELEMETRY_DISABLED=1`, `UV_THREADPOOL_SIZE=1`, `RAYON_NUM_THREADS=1`, `TOKIO_WORKER_THREADS=1`, and `NODE_OPTIONS=--v8-pool-size=1` to the per-job `container.env` (`0600`) passed into `--env-file`.
2. [processManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/processManager.js#L85-L98): Forwarded bounded scalar worker/telemetry environment keys (`NEXT_TELEMETRY_DISABLED`, `UV_THREADPOOL_SIZE`, `RAYON_NUM_THREADS`, `TOKIO_WORKER_THREADS`) in `docker exec` invocation without weakening env allowlisting.
3. [NextJsAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/NextJsAdapter.js#L35-L125): Passed `NEXT_TELEMETRY_DISABLED=1`, `UV_THREADPOOL_SIZE=1`, `RAYON_NUM_THREADS=1`, and default `NODE_OPTIONS=--v8-pool-size=1` on `build()` and `start()`.
4. [universal_adapters.test.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/tests/universal_adapters.test.js#L219-L234): Added unit regression assertions verifying `NextJsAdapter` thread/V8 env flags and `DockerContainerProvider.prepareJob()` `container.env` contents.
5. [live_docker_integration.test.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/tests/live_docker_integration.test.js#L1568-L1606): Added Test 26 verifying an unmodified Next.js (`14.2.21`) repository installs via SSRF proxy, runs `npx --no-install next build` under `--pids-limit=128 --read-only --network=none`, boots `next start`, passes HTTP health check, and leaves zero leaked containers.

---

## 8. Tests Rerun After Final Edit

| Command / Verification | Result | Notes | Status |
|---|---|---|---|
| `cd execution-worker && npm test` | Exit `0` | `index.test.js` `10/10`, `security_remediation.test.js` `27/27`, `phase6_worker_regressions.test.js` `3/3`, `round2_live_preview_and_monorepo.test.js` `5/5`, `worker_docker_regressions.test.js` `15/15`, `round2_execution_repair.test.js` `9/9`, `universal_adapters.test.js` `7/7` | **PASS** |
| `cd execution-worker && npm run test:docker` | Exit `0` | `tests/live_docker_integration.test.js`: **`26 passed, 0 failed out of 26`** (including Test 26 unmodified live Next.js build & boot under `--pids-limit=128`) | **PASS** |
| Standalone Live Next.js Preview Probe | Exit `0` | Real `server.js` `/execute` -> `/preview/:jobId/request` (`/`): `status: "COMPLETED"`, `build: "passed"`, `health: "passed"`, `previewHttp: 200`, `hasHeading: true`, `LEAKED=` | **PASS** |

---

## 9. Unsupported Project Types

By design and verified in unit/Docker tests (`UNSUPPORTED` / `UNSUPPORTED_STACK`):
- **Non-adapter ecosystems:** Go (`go.mod`), Rust (`Cargo.toml`), Ruby (`Gemfile`), PHP (`composer.json`), unrecognized docs-only repos.
- **Unvendored Maven/Gradle dependencies:** Projects requiring online plugin/artifact downloads (`repo.maven.apache.org`, `services.gradle.org`) fail closed unless dependencies are pre-vendored offline.
- **`pnpm` and `yarn` with `EXECUTION_ALLOW_INSTALL_NETWORK=true`:** Intentionally fail closed (`npm` and `requirements.txt` `--only-binary=:all:` only for the SSRF install proxy).
- **`pyproject.toml` / `setup.py` without `requirements.txt` under networked install:** Blocked (`ALLOW_SETUP_PY_INSTALL` build hooks forbidden with network access).
- **`Dockerfile` arbitrary image builds (`DockerAdapter`):** Fail closed inside sandbox (`ALLOW_STUDENT_DOCKER_BUILD` disabled).

---

## 10. Remaining Limitations

1. **Workspace Disk & Temp Quotas (`250 MB` workspace / `512 MB` `/tmp` / `1024 MB` RAM):** Heavyweight Python ML stacks (`torch` ~`468 MB` wheel, `tensorflow` ~`290 MB` wheel) and huge frontend dependency trees (such as `next@16` ~`295+ MB` unpacked `next` + `@next/swc`) exceed the default per-job `250 MB` `diskQuotaMb` ceiling unless increased intentionally with matching EC2 EBS & memory provisioning.
2. **Maven Central / External Gradle Artifacts:** Fresh Maven projects without `.m2` cached plugins cannot execute builds under strict fail-closed network isolation (`pom.xml` hits `environment_limitation`).
3. **Browser Screenshots Disabled in Container Mode:** Headless Chromium screenshots are skipped when `--network=none` container isolation is active (`runtimeResult` HTTP health & preview proxy verify live HTTP responses instead).
4. **`preview` Port Heuristic vs Hardcoded SSR Ports:** Student servers that hardcode a non-`PORT` HTTP port require `/proc/net/tcp` fallback discovery (`healthChecker.js`), and multi-service builds assume frontend/backend HTTP separation via `/` vs `/api/*`, `/graphql/*`, `/health`, `/__api/*`.
5. **macOS Local Audit Difference vs EC2 Production:** Local tests ran on Apple Silicon `arm64` Docker Desktop with `hackhub-sandbox:latest` already rebuilt to `npm@11.21.3`; production EC2 still requires deploying `master` + rebuilding `hackhub-sandbox:latest` and confirming host `x86_64`/`arm64` free EBS & RAM before serving live traffic.

---

## 11. Production Deployment Readiness Assessment

- **Local Execution Worker Readiness:** **READY FOR APPROVED DEPLOYMENT** across standard web stacks (Static HTML/CSS/JS, React+Vite, React+CRA, Next.js `14`, Node.js/Express, Python FastAPI/Flask/Django + binary scientific wheels like NumPy/OpenCV up to `250 MB`, pure-JDK Gradle/javac Java, npm `workspaces` monorepos, multi-service JS/Python repos, and public GitHub repo clones) while preserving strict Docker isolation.
- **Prerequisites before relying on Production EC2:**
  1. Commit and push the verified `execution-worker/` Next.js thread-pool fix (`isolationProvider.js`, `processManager.js`, `NextJsAdapter.js`, and tests) when authorized.
  2. Rebuild `hackhub-sandbox:latest` from `execution-worker/Dockerfile.sandbox` (`npm@11.21.3`) on the EC2 host and restart the worker service.
  3. Set explicit expectations in student documentation/UI for unsupported stacks (`Go`, `Rust`), heavyweight ML limits (`torch`/`tensorflow` >`250 MB`), and unvendored Maven (`pom.xml`) limitations, plus use a named Cloudflare Tunnel to eliminate Quick Tunnel HTTP `530` URL rotations.
