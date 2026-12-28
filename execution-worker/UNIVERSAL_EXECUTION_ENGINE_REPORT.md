# HackHub Universal Execution Engine — Phase 2 Report

**Environment:** Apple Silicon macOS (`arm64`) local Docker Desktop engine (`hackhub-sandbox:latest` `bbc333debad9`, `linux/arm64`, `2.92 GB`; backup preserved as `hackhub-sandbox:pre-phase2` `c5a061771941`, `1.36 GB`)
**Worker Commit Base:** `master` @ `73e5661` (local changes only inside `execution-worker/`, uncommitted and undeployed per safety rules)

---

## 1. Executive Summary

Upgraded `execution-worker` into a resource-aware, extensible universal project execution platform while preserving strict container isolation (`--read-only`, `--network=none` runtime, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `USER 10001:10001`, `--pids-limit`, `--memory`, `--cpus`, and SSRF-filtered ephemeral `--internal` install proxy) and all prior Round 2 / Next.js fixes.

Key verified outcomes after the final code edit:
- **Unit & Regression Test Suite (`npm test`):** **8 / 8 suites, 83 passed, 0 failed**
  - `tests/index.test.js`: 10 / 10 passed
  - `tests/security_remediation.test.js`: 27 / 27 passed
  - `tests/phase6_worker_regressions.test.js`: 3 / 3 passed
  - `tests/round2_live_preview_and_monorepo.test.js`: 5 / 5 passed
  - `tests/worker_docker_regressions.test.js`: 15 / 15 passed
  - `tests/round2_execution_repair.test.js`: 9 / 9 passed
  - `tests/universal_adapters.test.js`: 7 / 7 passed
  - `tests/phase2_universal_engine.test.js`: 7 / 7 passed
- **Live Docker Integration Suite (`npm run test:docker`):** **30 passed, 0 failed** (`tests/live_docker_integration.test.js`) with **zero leaked `hh_*` containers or temp directories**.

---

## 2. Phase A Audit & Root Causes Resolved

1. **`/tmp` noexec vs Go Test Compilation (`fork/exec /tmp/go-build.../hhgo.test: permission denied`)**:
   `go test` compiles and executes temporary test binaries inside `GOTMPDIR` (which defaults to `/tmp`, mounted `noexec`). Setting `GOTMPDIR=/workspace/.hh_gotmp` (mapped dynamically via `_containerProjectDir`) kept `/tmp` strictly `noexec` while allowing `go test -v ./...` to execute safely inside `/workspace`.
2. **RAM `tmpfs` Pressure on Large Downloads**:
   Heavy npm/pip/Go/Rust/Composer caches previously wrote into RAM-backed `/tmp`. Added a per-job disk scratch mount (`sandboxTmpDir` -> `/var/cache/hh-job:rw`) in `isolationRuntime.js` & `isolationProvider.js` included in disk-quota accounting while preserving legacy `/tmp` defaults when `scratchTmpDir` is omitted and keeping `/tmp` `--tmpfs ...,noexec`.
3. **Hardcoded `/workspace/...` Paths in Multi-Service Subdirectories**:
   Go, Rust, and Ruby adapters originally hardcoded `/workspace/.hh_*` cache/target paths, failing inside `MultiServiceAdapter` subdirectories like `/workspace/backend`. Added `_containerProjectDir()` mapping against `workspaceDir` across `GoAdapter`, `RustAdapter`, and `RubyAdapter`.
4. **Vite Early-Return Mislabeling Framework**:
   `NodeJsViteAdapter.detect()` returned immediately when `vite.config.*` existed before reading `package.json`, labeling `Svelte/Vite` and `Vue/Vite` as `"React/Vite"`. Updated `detect()` to inspect `package.json` plugins cleanly before returning.
5. **Yarn Offline Error Detection**:
   `yarn install --offline` outputs `Can't make a request in offline mode`, which previously bypassed `offlineRegistryErr` / `retryEligibleOfflineFailure` in `nodePackageHelper.js` and `sandboxRunner.js`, reporting `FAILED` instead of fail-closed `UNSUPPORTED` under `EXECUTION_ALLOW_INSTALL_NETWORK=true` (when `EXECUTION_ALLOW_PNPM_YARN_NETWORK` is unset). Fixed.

---

## 3. Modules Created & Updated

### New Core Modules
- [services/errorTaxonomy.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/errorTaxonomy.js) — Canonical 16-code error taxonomy (`SOURCE_CLONE_FAILED`, `REPOSITORY_INVALID`, `UNSUPPORTED_STACK`, `MANIFEST_INVALID`, `DEPENDENCY_INSTALL_FAILED`, `REGISTRY_UNAVAILABLE`, `DEPENDENCY_TIMEOUT`, `RESOURCE_LIMIT_EXCEEDED`, `BUILD_FAILED`, `STARTUP_FAILED`, `PORT_DETECTION_FAILED`, `HEALTH_CHECK_FAILED`, `PREVIEW_FAILED`, `SECURITY_BLOCKED`, `EXECUTION_TIMEOUT`, `JOB_CANCELLED`), mapping legacy codes backward-compatibly onto `report.structuredError`.
- [services/resourcePlanner.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/resourcePlanner.js) — Manifest/lockfile estimator across 9 execution profiles (`small_web`, `standard_web`, `large_frontend`, `scientific_python`, `computer_vision`, `ml_heavyweight`, `multi_service`, `java_build`, `systems_compiled`) with preflight `RESOURCE_LIMIT_EXCEEDED` protection for oversized ML stacks (`torch`, `tensorflow`, `jaxlib`, `opendrift`) and strict downward clamping for `SANDBOX_DISK_QUOTA_MB`.
- [services/dependencyCache.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/dependencyCache.js) — Content-addressed, symlink-stripping, LRU-evicted host dependency cache (`EXECUTION_DEPENDENCY_CACHE_MAX_MB` default `500` MB) using copy-in hydration into per-job scratch dirs (never mounted writable into containers).
- [services/dependencyResolver.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/dependencyResolver.js) — Safe pure-JS PEP 621 `pyproject.toml` `[project].dependencies` extractor (blocking arbitrary `setup.py`/PEP 517 hooks), SSRF-pinned Maven Central POM/JAR fetcher with SHA-1 checksum verification (`resolveMavenDependencies`), and normalized failure classifier.
- New Universal Adapters: [adapters/GoAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/GoAdapter.js), [adapters/RustAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/RustAdapter.js), [adapters/RubyAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/RubyAdapter.js), [adapters/PhpAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/PhpAdapter.js).

### Updated Modules
- [services/repoIntelligence.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/repoIntelligence.js) — Added confidence-scored `detectedStacks[]`, `monorepoLayout` (`workspaces` + `dockerComposeServices`), conflicting lockfile detection, and `.vue`, `.svelte`, `.astro`, `.ex`, `.exs`, `.zig`, `.dart` / `mix.exs`, `build.zig`, `pubspec.yaml` intelligence.
- [services/sandboxRunner.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/sandboxRunner.js) — Wired preflight `planExecutionResources`, dynamic planned limits (`cpus`, `memoryMb`, `pidsLimit`, `tmpfsMb`, `executionTimeoutMs`), combined `sandboxDir + sandboxTmp` quota enforcement, `report.structuredError`, Go/Rust/Ruby/PHP/declarative-`pyproject.toml`/`pnpm` opt-in install-proxy gating, and scratch teardown.
- [security/isolationRuntime.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationRuntime.js), [security/isolationProvider.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/isolationProvider.js), [security/processManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/processManager.js) — Per-job `/var/cache/hh-job` scratch mounts, allowlisted runtime env keys on `docker exec`, and cleanup of scratch dirs.
- [security/packageManifestValidator.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/security/packageManifestValidator.js) — Added Go (`proxy.golang.org`, `sum.golang.org`), Rust (`crates.io`, `static.crates.io`, `index.crates.io`), Ruby (`rubygems.org`, `index.rubygems.org`), and PHP (`repo.packagist.org`) hosts plus `validateGoConfigs`, `validateCargoConfigs`, `validateRubyConfigs`, `validateComposerConfigs`.
- [adapters/nodePackageHelper.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/nodePackageHelper.js), [adapters/PythonAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/PythonAdapter.js), [adapters/JavaAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/JavaAdapter.js), [adapters/FrontendSpaAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/FrontendSpaAdapter.js), [adapters/NodeJsViteAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/NodeJsViteAdapter.js), [adapters/NodeJsExpressAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/NodeJsExpressAdapter.js), [adapters/MultiServiceAdapter.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/MultiServiceAdapter.js), [adapters/index.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/adapters/index.js), [services/previewSessionManager.js](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/services/previewSessionManager.js), [Dockerfile.sandbox](file:///Users/yasasswini_idimukkala/Desktop/hhpp/execution-worker/Dockerfile.sandbox).

---

## 4. Compatibility Matrix & Verification Evidence

> Status legend:
> - **PASS (Live Docker)**: Executed end-to-end inside `hackhub-sandbox:latest` (`--network=none` runtime, `--read-only`, `10001:10001`).
> - **PASS (Unit/Contract)**: Verified via adapter/security/detection unit tests in `npm test`.
> - **BLOCKED / LIMITATION**: Expected fail-closed guard or unverified external dependency condition documented honestly.

| Category / Stack | Detection | Install | Build | Test | Runtime / Preview | Overall Status |
|---|---|---|---|---|---|---|
| Static HTML/CSS/JS/MJS | `StaticHtmlAdapter` | N/A | N/A | N/A | Node static HTTP server (`200`) | **PASS (Live Docker — Tests 4, 16, 25)** |
| React + Vite | `NodeJsViteAdapter` | `npm ci`/`install` via proxy | `vite build` | Vitest/Jest parser | `vite preview` + `/preview` proxy (`200`) | **PASS (Live Docker — Tests 10, 21, 23)** |
| Svelte + Vite | `NodeJsViteAdapter` (`Svelte/Vite`) | `npm install` via proxy | `vite build` | Unit parser | `vite preview` + `/preview` proxy (`200`) | **PASS (Live Docker — Test 30)** |
| Next.js 14 (`--pids-limit=128`) | `NextJsAdapter` | `npm install` via proxy | `npx next build` | Script parser | `npx next start` (`200`) | **PASS (Live Docker — Test 26)** |
| Angular / CRA / Vue CLI / SvelteKit / Nuxt / Astro / Remix | `FrontendSpaAdapter` / `NodeJsViteAdapter` | `runNodeInstall` | Script build | Script parser | Built static / SSR server | **PASS (Unit/Contract — Universal #2, Phase2 #6)** |
| Node.js + Express / Fastify | `NodeJsExpressAdapter` | `npm install` via proxy | Skip/script | `node --test` | HTTP server + preview `/health` (`200`) | **PASS (Live Docker — Tests 5, 9, 28)** |
| NestJS / Koa / Hapi / Restify | `NodeJsExpressAdapter` | `runNodeInstall` | `tsc`/script | Script parser | Entry resolver (`dist/main.js`, etc.) | **PASS (Unit/Contract — Phase2 #6)** |
| pnpm (`EXECUTION_ALLOW_PNPM_YARN_NETWORK=true`) | `nodePackageHelper` | `pnpm install --frozen-lockfile` | Script | Script | HTTP server (`514ms` install, `200`) | **PASS (Live Docker — Matrix Row 4)** |
| pnpm & yarn (default strict proxy off) | `nodePackageHelper` | Fail-closed (`UNSUPPORTED`) | Skipped | Skipped | Zero proxy containers leaked | **PASS (Live Docker — Test 19)** |
| Python Flask (`requirements.txt`) | `PythonAdapter` | `pip --only-binary=:all:` | `compileall` | `unittest`/`pytest` | Flask server (`200`) | **PASS (Live Docker — Tests 6, 11)** |
| Python FastAPI (`pyproject.toml` PEP 621) | `PythonAdapter` | Declarative extraction -> `.hh_requirements.txt` | `compileall` | `unittest`/`pytest` | Uvicorn server (`200`) | **PASS (Live Docker — Tests 24, 28)** |
| Python Django / Streamlit / Gradio / Dash | `PythonAdapter` | `requirements.txt` / declarative | `compileall` | `unittest`/`pytest` | Framework launch args (`manage.py`/`streamlit`/`GRADIO_*`) | **PASS (Unit/Contract — Universal #3)** |
| Scientific Python (`numpy`+`pandas`+`scikit-learn`) | `PythonAdapter` (`scientific_python`) | `pip` (`35.3s` ARM64) | `compileall` | Verified | Flask sklearn prediction `{"pred":8.0}` | **PASS (Live Docker — Matrix Row 1)** |
| Computer Vision (`opencv-python-headless` 4.11) | `PythonAdapter` (`computer_vision`) | `pip` (`18.1s` ARM64) | `compileall` | Verified | Flask `cv2` health check (`200`) | **PASS (Live Docker — Matrix Row 2)** |
| Heavyweight ML (`torch` + `tensorflow`) | `resourcePlanner` (`ml_heavyweight`) | Preflight blocked | Skipped | Skipped | `UNSUPPORTED` / `RESOURCE_LIMIT_EXCEEDED` | **PASS Fail-Closed (Live Docker — Test 28)** |
| Java Plain `javac` & Gradle (zero external deps) | `JavaAdapter` | `0ms` offline | `javac` / `gradle assemble` | `gradle test` | Java HTTP server (`200`) | **PASS (Live Docker — Tests 7, 12, 25)** |
| Maven Central Library Fetch (host SHA-1 SSRF-pinned) | `dependencyResolver` | Downloads POM + JAR + `.sha1` to `.m2` | Offline `mvn` requires plugin cache | — | Checked `.m2` artifact write | **PARTIAL (`resolveMavenDependencies` verified live; offline `mvn` plugins still require `.m2` pre-warm)** |
| Go (`go.mod` + unit test + HTTP server) | `GoAdapter` | Skip / `go mod download` | `go build -o .hh_go_bin` | `go test -v ./...` | `./.hh_go_bin` (`200`) | **PASS (Live Docker — Test 27A)** |
| Rust (`Cargo.toml` zero-dep + unit test + TcpListener) | `RustAdapter` | `--locked`/`--offline` | `cargo build --offline` | `cargo test --offline` | `./.hh_cargo_target/debug/hhrust` (`200`) | **PASS (Live Docker — Test 27B)** |
| Ruby (`app.rb` stdlib HTTP server) | `RubyAdapter` | Bundler `.bundle_sandbox` | `ruby -c` | RSpec parser | `ruby app.rb` (`200`) | **PASS (Live Docker — Test 27C)** |
| PHP (`index.php` built-in server) | `PhpAdapter` | Composer `--no-scripts --no-plugins` | `php -l` | PHPUnit parser | `php -S 127.0.0.1:$PORT` (`200`) | **PASS (Live Docker — Test 27D)** |
| Multi-Service Node/Python/Go Polyglot & Preview Proxy | `MultiServiceAdapter` | Dependency-ordered install | Parallel-safe sequential | Aggregated | `/`, `/api/*`, `/graphql` routing (`200`) | **PASS (Live Docker — Tests 13, 21, 24, 30)** |
| Public GitHub Clone (`octocat/Spoon-Knife` / `Hello-World`) | `sourceAcquisition` | Shallow clone pinned SHA | N/A | N/A | Static live preview (`200`) / `UNSUPPORTED_STACK` | **PASS (Live Docker — Matrix Rows 5–6)** |
| Unsupported Stack (`Elixir mix.exs` / `Zig build.zig`) | `repoIntelligence` | Skipped | Skipped | Skipped | `UNSUPPORTED_STACK` + `structuredError` | **PASS (Live Docker — Test 25; Unit — Universal #7)** |

---

## 5. Security, Resource & Caching Benchmarks

- **Cold vs Warm Content-Addressed `npm ci` Lockfile Cache (Test 28/29)**:
  - Cold `npm ci` inside ephemeral SSRF proxy container: **432 ms** (`cacheHit: false`)
  - Warm hydrated `npm ci --prefer-offline` (hash-verified copy into isolated job `/var/cache/hh-job/npm`): **275 ms** (`cacheHit: true`, **~36% faster** with zero shared writable container mounts)
- **Sandbox Container Hardening Preserved**:
  - `uid=10001(hackhub) gid=10001(hackhub)`, `--read-only`, `--network=none` at runtime, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, `noexec /tmp` (`TMP_NOEXEC_OK`), `noexec /home/hackhub`, zero worker secrets inside sandbox environment (`HOST_SECRET_ABSENT=true`).
  - `docker ps -a --filter name=hh_` after `npm run test:docker`: **empty (`0` leaked containers)**.
- **Known Scope / Protocol Boundaries**:
  - **WebSockets:** `previewSessionManager` buffers HTTP requests/responses over per-request `docker exec` stdio; raw WebSocket `Upgrade` handshakes are explicitly marked unsupported (`websocketSupported: false`).
  - **CUDA GPU ML Stacks:** Intentionally blocked cleanly upfront via `RESOURCE_LIMIT_EXCEEDED` when estimated unpacked footprint exceeds worker disk/RAM ceilings.
  - **Offline Maven Plugin Resolution:** While `resolveMavenDependencies` fetches declared Maven Central dependencies with SHA-1 verification into `.m2/repository`, full offline `mvn package` of POM projects requiring external Maven plugins remains limited unless core Maven plugins are pre-cached or vendored.
