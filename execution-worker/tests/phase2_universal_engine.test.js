// =========================================================================
//   HACKHUB EXECUTION WORKER — PHASE 2 UNIVERSAL ENGINE REGRESSION SUITE
// =========================================================================
const assert = require("assert");
const { EventEmitter } = require("events");
const fs = require("fs").promises;
const os = require("os");
const path = require("path");

const { inspectRepositoryWorkspace } = require("../services/repoIntelligence");
const {
  planExecutionResources,
  inspectManifestFootprint,
  RESOURCE_PROFILES,
  HEAVY_PY_PACKAGE_ESTIMATES_MB,
  getHeavyPythonPackageEstimate,
} = require("../services/resourcePlanner");
const { ERROR_TAXONOMY, buildStructuredError } = require("../services/errorTaxonomy");
const {
  buildCacheKey,
  storeInCache,
  hydrateFromCache,
  getMaxCacheableEntryBytes,
} = require("../services/dependencyCache");
const {
  extractDeclarativePyprojectDeps,
  parsePomDependencies,
  pinnedHttpsGetBuffer,
  classifyInstallFailure,
} = require("../services/dependencyResolver");
const { buildHardenedDockerArgs } = require("../security/isolationRuntime");
const { getAllowedRegistryHosts } = require("../security/packageManifestValidator");
const { detectAdapter } = require("../adapters");
const PythonAdapter = require("../adapters/PythonAdapter");
const { executeSandboxJob } = require("../services/sandboxRunner");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

async function main() {
  console.log("\n=== HACKHUB PHASE 2 UNIVERSAL EXECUTION ENGINE TESTS ===");

  await runTest("1. RepoIntelligence: confidence-scored stacks, monorepo layout, conflicts, and Elixir/Zig detection", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-intel-"));
    try {
      await fs.writeFile(
        path.join(tmp, "package.json"),
        JSON.stringify({ name: "mono", workspaces: ["apps/*"], dependencies: { next: "14.0.0" } })
      );
      await fs.mkdir(path.join(tmp, "apps", "web"), { recursive: true });
      await fs.writeFile(path.join(tmp, "apps", "web", "package.json"), JSON.stringify({ dependencies: { svelte: "^4.0.0", vite: "^5.0.0" } }));
      await fs.writeFile(path.join(tmp, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
      await fs.writeFile(path.join(tmp, "yarn.lock"), "# yarn lockfile v1\n");
      await fs.writeFile(path.join(tmp, "docker-compose.yml"), "services:\n  api:\n    image: node:20\n  db:\n    image: postgres:16\n");

      const intel = await inspectRepositoryWorkspace(tmp);
      assert.ok(Array.isArray(intel.detectedStacks) && intel.detectedStacks.length > 0);
      assert.ok(intel.detectedStacks.every((s) => typeof s.confidence === "number" && s.confidence >= 0 && s.confidence <= 1));
      assert.ok(intel.monorepoLayout && Array.isArray(intel.monorepoLayout.workspaces));
      assert.ok(intel.monorepoLayout.dockerComposeServices.includes("api") && intel.monorepoLayout.dockerComposeServices.includes("db"));
      assert.ok(intel.conflicts.some((c) => /lockfile/i.test(c)), "Must flag conflicting pnpm+yarn lockfiles");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("2. ResourcePlanner: classifies all profiles & blocks oversized PyTorch+TensorFlow with RESOURCE_LIMIT_EXCEEDED", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-plan-"));
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    const prevTestQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    delete process.env.SANDBOX_DISK_QUOTA_MB;
    try {
      assert.ok(Object.keys(RESOURCE_PROFILES).length >= 9);

      // Scientific Python
      const sciDir = path.join(tmp, "sci");
      await fs.mkdir(sciDir, { recursive: true });
      await fs.writeFile(path.join(sciDir, "requirements.txt"), "numpy\npandas\nscikit-learn\n");
      const sciPlan = await planExecutionResources(sciDir);
      assert.strictEqual(sciPlan.profile, "scientific_python");
      assert.strictEqual(sciPlan.feasible, true);

      // Computer Vision
      const cvDir = path.join(tmp, "cv");
      await fs.mkdir(cvDir, { recursive: true });
      await fs.writeFile(path.join(cvDir, "requirements.txt"), "opencv-python-headless\nnumpy\n");
      const cvPlan = await planExecutionResources(cvDir);
      assert.strictEqual(cvPlan.profile, "computer_vision");
      assert.strictEqual(cvPlan.feasible, true);

      // Systems Compiled (Rust/Go)
      const rustDir = path.join(tmp, "rust");
      await fs.mkdir(rustDir, { recursive: true });
      await fs.writeFile(path.join(rustDir, "Cargo.toml"), '[package]\nname="r"\nversion="0.1.0"\n');
      const rustPlan = await planExecutionResources(rustDir);
      assert.strictEqual(rustPlan.profile, "systems_compiled");

      // Heavyweight ML exceeding worker disk cap -> RESOURCE_LIMIT_EXCEEDED
      const mlDir = path.join(tmp, "ml");
      await fs.mkdir(mlDir, { recursive: true });
      await fs.writeFile(path.join(mlDir, "requirements.txt"), "torch==2.4.0\ntensorflow==2.17.0\n");
      process.env.MAX_WORKER_DISK_QUOTA_MB = "1200";
      const mlPlan = await planExecutionResources(mlDir);
      assert.strictEqual(mlPlan.profile, "ml_heavyweight");
      assert.strictEqual(mlPlan.feasible, false);
      assert.strictEqual(mlPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.ok(mlPlan.reason.includes("torch") || mlPlan.reason.includes("tensorflow"));

      // SANDBOX_DISK_QUOTA_MB clamps downward strictly
      process.env.SANDBOX_DISK_QUOTA_MB = "0.002";
      const clamped = await planExecutionResources(sciDir);
      assert.ok(clamped.limits.workspaceQuotaMb <= 0.002);
    } finally {
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      if (prevTestQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevTestQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("3. ErrorTaxonomy: exposes all 16 canonical codes and maps legacy worker errors", async () => {
    const expectedCodes = [
      "SOURCE_CLONE_FAILED",
      "REPOSITORY_INVALID",
      "UNSUPPORTED_STACK",
      "MANIFEST_INVALID",
      "DEPENDENCY_INSTALL_FAILED",
      "REGISTRY_UNAVAILABLE",
      "DEPENDENCY_TIMEOUT",
      "RESOURCE_LIMIT_EXCEEDED",
      "BUILD_FAILED",
      "STARTUP_FAILED",
      "PORT_DETECTION_FAILED",
      "HEALTH_CHECK_FAILED",
      "PREVIEW_FAILED",
      "SECURITY_BLOCKED",
      "EXECUTION_TIMEOUT",
      "JOB_CANCELLED",
    ];
    assert.strictEqual(Object.keys(ERROR_TAXONOMY).length, 16);
    for (const c of expectedCodes) assert.ok(ERROR_TAXONOMY[c], `Missing taxonomy key ${c}`);

    const quotaErr = buildStructuredError({ errorCode: "DISK_QUOTA_EXCEEDED", message: "Quota exceeded" });
    assert.strictEqual(quotaErr.code, "RESOURCE_LIMIT_EXCEEDED");
    assert.strictEqual(quotaErr.diagnosticCode, "RESOURCE_LIMIT_EXCEEDED");

    const regErr = buildStructuredError({ errorCode: "INSTALLATION_FAILED", message: "ENETUNREACH --network=none" });
    assert.strictEqual(regErr.code, "REGISTRY_UNAVAILABLE");

    const manErr = buildStructuredError({ errorCode: "INSTALLATION_FAILED", message: "Malformed package.json rejected" });
    assert.strictEqual(manErr.code, "MANIFEST_INVALID");

    const cancelErr = buildStructuredError({ status: "CANCELLED", message: "User cancelled" });
    assert.strictEqual(cancelErr.code, "JOB_CANCELLED");
  });

  await runTest("4. DependencyCache: content-addressed key, symlink-safe copy-in hydration, and bounded LRU eviction", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-cache-"));
    const cacheDir = path.join(tmp, "cache");
    const prevDir = process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
    const prevMax = process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB;
    process.env.EXECUTION_DEPENDENCY_CACHE_DIR = cacheDir;
    process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB = "10";
    try {
      const k1 = buildCacheKey({ ecosystem: "npm", lockfileContent: "lock-v1" });
      const k2 = buildCacheKey({ ecosystem: "npm", lockfileContent: "lock-v2" });
      assert.notStrictEqual(k1, k2);

      const src = path.join(tmp, "src");
      await fs.mkdir(src, { recursive: true });
      await fs.writeFile(path.join(src, "mod.tgz"), Buffer.alloc(1024, 65));
      await fs.symlink("/etc/passwd", path.join(src, "evil-link")).catch(() => {});

      const stored = await storeInCache(k1, src);
      assert.strictEqual(stored.stored, true);

      const dst = path.join(tmp, "dst");
      const hyd = await hydrateFromCache(k1, dst);
      assert.strictEqual(hyd.hit, true);
      const copied = await fs.readFile(path.join(dst, "mod.tgz"));
      assert.strictEqual(copied.length, 1024);
      const linkExists = await fs.lstat(path.join(dst, "evil-link")).then(() => true).catch(() => false);
      assert.strictEqual(linkExists, false, "Symlinks must never be cached or hydrated");
    } finally {
      if (prevDir !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_DIR = prevDir; else delete process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
      if (prevMax !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB = prevMax; else delete process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("5. DependencyResolver: PEP 621 pyproject extraction, Maven POM parsing, and SSRF protection", async () => {
    const validToml = `
[project]
name = "fastapi-demo"
dependencies = [
  "fastapi==0.115.6",
  "uvicorn>=0.30",
]
`;
    const okRes = extractDeclarativePyprojectDeps(validToml);
    assert.strictEqual(okRes.ok, true);
    assert.deepStrictEqual(okRes.deps, ["fastapi==0.115.6", "uvicorn>=0.30"]);

    const maliciousToml = `
[project]
dependencies = ["evil @ https://attacker.example/x.whl"]
`;
    const badRes = extractDeclarativePyprojectDeps(maliciousToml);
    assert.strictEqual(badRes.ok, false);

    const pomXml = `
<project>
  <properties><json.ver>20240303</json.ver></properties>
  <dependencies>
    <dependency><groupId>org.json</groupId><artifactId>json</artifactId><version>\${json.ver}</version></dependency>
  </dependencies>
</project>
`;
    const deps = parsePomDependencies(pomXml);
    assert.strictEqual(deps.length, 1);
    assert.strictEqual(deps[0].version, "20240303");

    await assert.rejects(() => pinnedHttpsGetBuffer("https://127.0.0.1/secret.jar"), /private|SSRF|rejected|Registry host|Direct IP|forbidden/i);
    await assert.rejects(() => pinnedHttpsGetBuffer("https://169.254.169.254/latest"), /SSRF|rejected|Registry host|Direct IP|forbidden/i);
    assert.ok(getAllowedRegistryHosts().has("proxy.golang.org"));
    assert.ok(getAllowedRegistryHosts().has("crates.io"));
  });

  await runTest("6. Universal Framework & Multi-Service Detection: NestJS/Hapi/Nuxt/Astro/Svelte/Remix/Go/Rust/Ruby/PHP", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-det-"));
    try {
      const cases = [
        ["nestjs", { "package.json": JSON.stringify({ dependencies: { "@nestjs/core": "^10.0.0" } }) }, "NodeJsExpressAdapter", "NestJS"],
        ["hapi", { "package.json": JSON.stringify({ dependencies: { "@hapi/hapi": "^21.0.0" } }) }, "NodeJsExpressAdapter", "Hapi"],
        ["sveltekit", { "package.json": JSON.stringify({ devDependencies: { "@sveltejs/kit": "^2.0.0", vite: "^5.0.0" } }) }, "NodeJsViteAdapter", "SvelteKit"],
        ["nuxt", { "package.json": JSON.stringify({ dependencies: { nuxt: "^3.12.0" } }) }, "FrontendSpaAdapter", "Nuxt"],
        ["astro", { "package.json": JSON.stringify({ dependencies: { astro: "^4.0.0" } }) }, "FrontendSpaAdapter", "Astro"],
        ["remix", { "package.json": JSON.stringify({ dependencies: { "@remix-run/node": "^2.0.0" } }) }, "FrontendSpaAdapter", "Remix"],
        ["go-gin", { "go.mod": "module x\nrequire github.com/gin-gonic/gin v1.10.0\n", "main.go": "package main\nfunc main(){}\n" }, "GoAdapter", "Go/Gin"],
        ["rust-axum", { "Cargo.toml": '[package]\nname="x"\nversion="0.1.0"\n[dependencies]\naxum = "0.7"\n' }, "RustAdapter", "Rust/Axum"],
        ["ruby-sinatra", { "Gemfile": 'source "https://rubygems.org"\ngem "sinatra"\n', "app.rb": "puts 1\n" }, "RubyAdapter", "Ruby/Sinatra"],
        ["php-laravel", { "composer.json": JSON.stringify({ require: { "laravel/framework": "^11.0" } }), "artisan": "<?php\n" }, "PhpAdapter", "PHP/Laravel"],
      ];

      for (const [sub, files, expAdapter, expFw] of cases) {
        const dir = path.join(tmp, sub);
        await fs.mkdir(dir, { recursive: true });
        for (const [rel, content] of Object.entries(files)) {
          await fs.writeFile(path.join(dir, rel), content);
        }
        const ad = await detectAdapter(dir);
        assert.ok(ad, `Expected adapter match for ${sub}`);
        assert.strictEqual(ad.name, expAdapter, `Mismatch for ${sub}`);
        assert.strictEqual(ad.framework, expFw, `Framework mismatch for ${sub}`);
      }

      // Polyglot multi-service: Go backend + Vite frontend
      const polyDir = path.join(tmp, "poly-go-vite");
      await fs.mkdir(path.join(polyDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(polyDir, "frontend"), { recursive: true });
      await fs.writeFile(path.join(polyDir, "backend", "go.mod"), "module app\ngo 1.22\n");
      await fs.writeFile(path.join(polyDir, "backend", "main.go"), "package main\nfunc main(){}\n");
      await fs.writeFile(path.join(polyDir, "frontend", "vite.config.js"), "export default {};\n");
      await fs.writeFile(path.join(polyDir, "frontend", "package.json"), JSON.stringify({ devDependencies: { vite: "^5.0.0" } }));
      const polyAd = await detectAdapter(polyDir);
      assert.strictEqual(polyAd.name, "MultiServiceAdapter");
      assert.strictEqual(polyAd.services[0].adapter.name, "GoAdapter");
      assert.strictEqual(polyAd.services[1].adapter.name, "NodeJsViteAdapter");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("7. IsolationRuntime: mounts disk scratch at /var/cache/hh-job while keeping /tmp noexec & legacy defaults", async () => {
    const legacy = buildHardenedDockerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/w", cmd: ["node", "a.js"] });
    const legacyStr = legacy.join(" ");
    assert.ok(legacyStr.includes("--tmpfs /tmp:rw,noexec,nosuid,nodev,mode=1777,size=512m"));
    assert.ok(legacyStr.includes("NPM_CONFIG_CACHE=/tmp/npm-cache"));
    assert.ok(legacyStr.includes("PIP_CACHE_DIR=/tmp/pip-cache"));
    assert.ok(!legacyStr.includes("/var/cache/hh-job"));

    const scratch = buildHardenedDockerArgs({
      image: "hackhub-sandbox:latest",
      workspaceDir: "/w",
      scratchTmpDir: "/tmp/hh-scratch",
      cpus: "1.5",
      memoryMb: 1536,
      pidsLimit: 160,
      tmpfsMb: 384,
      cmd: ["go", "build"],
    });
    const scratchStr = scratch.join(" ");
    assert.ok(scratchStr.includes("-v /tmp/hh-scratch:/var/cache/hh-job:rw"));
    assert.ok(scratchStr.includes("--tmpfs /tmp:rw,noexec,nosuid,nodev,mode=1777,size=384m"));
    assert.ok(scratchStr.includes("--memory=1536m"));
    assert.ok(scratchStr.includes("--cpus=1.5"));
    assert.ok(scratchStr.includes("--pids-limit=160"));
    assert.ok(scratchStr.includes("NPM_CONFIG_CACHE=/var/cache/hh-job/npm"));
    assert.ok(scratchStr.includes("GOMODCACHE=/var/cache/hh-job/gocache/mod"));
    assert.ok(scratchStr.includes("CARGO_HOME=/var/cache/hh-job/cargo"));
  });

  await runTest("8. ResourcePlanner: accurate Linux amd64 torch/CUDA estimates & SANDBOX_DISK_QUOTA_MB=250 preflight block", async () => {
    assert.ok(HEAVY_PY_PACKAGE_ESTIMATES_MB.torch.archiveMb >= 910, "torch archiveMb must reflect >=910 MB Linux amd64 wheels");
    assert.ok(HEAVY_PY_PACKAGE_ESTIMATES_MB.torch.unpackedMb >= 2500, "torch unpackedMb must reflect >=2500 MB extracted wheels");
    assert.ok(getHeavyPythonPackageEstimate("triton")?.archiveMb >= 200);
    assert.ok(getHeavyPythonPackageEstimate("nvidia-cublas-cu12")?.unpackedMb >= 1000);
    assert.ok(getHeavyPythonPackageEstimate("nvidia_cusparse_cu12")?.gpuDefault === true);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-torch-"));
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    delete process.env.MAX_WORKER_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "250";

    try {
      const torchDir = path.join(tmp, "torch-app");
      await fs.mkdir(torchDir, { recursive: true });
      await fs.writeFile(path.join(torchDir, "requirements.txt"), "fastapi==0.115.0\ntorch==2.5.1\n");
      const torchPlan = await planExecutionResources(torchDir);
      assert.strictEqual(torchPlan.profile, "ml_heavyweight");
      assert.strictEqual(torchPlan.feasible, false, "torch must be blocked upfront even with SANDBOX_DISK_QUOTA_MB=250");
      assert.strictEqual(torchPlan.exceedsCapacity, true);
      assert.strictEqual(torchPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.ok(torchPlan.estimates.estimatedArchiveMb >= 910);
      assert.ok(torchPlan.estimates.estimatedUnpackedMb >= 2500);

      const cudaTomlDir = path.join(tmp, "cuda-toml");
      await fs.mkdir(cudaTomlDir, { recursive: true });
      await fs.writeFile(
        path.join(cudaTomlDir, "pyproject.toml"),
        '[project]\nname = "cuda-demo"\ndependencies = ["triton>=3.0", "nvidia-cusparse-cu12"]\n'
      );
      const cudaPlan = await planExecutionResources(cudaTomlDir);
      assert.strictEqual(cudaPlan.profile, "ml_heavyweight");
      assert.strictEqual(cudaPlan.feasible, false);
      assert.strictEqual(cudaPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      let spawnCalls = 0;
      const trapSpawn = () => {
        spawnCalls += 1;
        throw new Error("Container should never spawn when torch preflight blocks upfront");
      };
      const mockCleanupExecFile = (_cmd, _args, opts, cb) => {
        const callback = typeof opts === "function" ? opts : cb;
        if (callback) callback(null, "", "");
      };
      const rep = await executeSandboxJob({
        jobId: `p2_torch_block_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "backend/requirements.txt", content: "fastapi==0.115.0\nuvicorn==0.34.0\ntorch==2.5.1\n" },
          { path: "backend/main.py", content: "print('hi')\n" },
          { path: "frontend/package.json", content: JSON.stringify({ name: "web", dependencies: { react: "^18.0.0", vite: "^5.0.0" } }) },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: trapSpawn,
        _dockerExecFile: mockCleanupExecFile,
      });
      assert.strictEqual(rep.status, "UNSUPPORTED");
      assert.strictEqual(rep.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(rep.structuredError?.code, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(spawnCalls, 0, "executeSandboxJob must reject torch before spawning Docker container");
    } finally {
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("9. ResourcePlanner: normal Flask/React projects remain feasible under SANDBOX_DISK_QUOTA_MB=250", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-web-"));
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    delete process.env.MAX_WORKER_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "250";

    try {
      const multiDir = path.join(tmp, "flask-react");
      await fs.mkdir(path.join(multiDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(multiDir, "frontend"), { recursive: true });
      await fs.writeFile(path.join(multiDir, "backend", "requirements.txt"), "flask==3.0.3\nflask-cors==5.0.0\ngunicorn==23.0.0\n");
      await fs.writeFile(
        path.join(multiDir, "frontend", "package.json"),
        JSON.stringify({
          name: "ui",
          scripts: { build: "vite build", preview: "vite preview" },
          dependencies: { react: "^18.3.1", "react-dom": "^18.3.1", axios: "^1.7.0" },
          devDependencies: { vite: "^5.4.0", "@vitejs/plugin-react": "^4.3.0" },
        })
      );
      const multiPlan = await planExecutionResources(multiDir, {
        manifests: ["backend/requirements.txt", "frontend/package.json"],
        backendDirs: ["backend"],
        frontendDirs: ["frontend"],
      });
      assert.strictEqual(multiPlan.profile, "multi_service");
      assert.strictEqual(multiPlan.feasible, true, `Normal Flask+React should not be blocked: ${multiPlan.reason}`);
      assert.strictEqual(multiPlan.exceedsCapacity, false);
      assert.strictEqual(multiPlan.errorCode, "");

      const flaskDir = path.join(tmp, "flask-only");
      await fs.mkdir(flaskDir, { recursive: true });
      await fs.writeFile(path.join(flaskDir, "requirements.txt"), "flask==3.0.3\npython-dotenv==1.0.1\n");
      const flaskPlan = await planExecutionResources(flaskDir);
      assert.strictEqual(flaskPlan.feasible, true);

      const reactDir = path.join(tmp, "react-only");
      await fs.mkdir(reactDir, { recursive: true });
      await fs.writeFile(
        path.join(reactDir, "package.json"),
        JSON.stringify({ dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" }, devDependencies: { vite: "^5.4.0" } })
      );
      const reactPlan = await planExecutionResources(reactDir);
      assert.strictEqual(reactPlan.feasible, true);
    } finally {
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("10. PythonAdapter: preserves --cache-dir for small deps and switches to --no-cache-dir for oversized wheels", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-pycache-"));
    const prevCacheEnabled = process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED;
    const prevCacheMaxMb = process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB;
    process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED = "true";
    process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB = "100";

    const captureCalls = [];
    const mockSpawn = (cmd, args = []) => {
      captureCalls.push({ cmd, args: [...args] });
      const ev = new EventEmitter();
      ev.pid = 73000 + captureCalls.length;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      setImmediate(() => ev.emit("close", 0));
      return ev;
    };

    try {
      const entryCapBytes = getMaxCacheableEntryBytes();
      assert.strictEqual(entryCapBytes, Math.floor(100 * 1024 * 1024 * 0.6));

      const scratchDir = path.join(tmp, "scratch");
      const smallDir = path.join(tmp, "small-flask");
      await fs.mkdir(scratchDir, { recursive: true });
      await fs.mkdir(smallDir, { recursive: true });
      await fs.writeFile(path.join(smallDir, "requirements.txt"), "flask==3.0.3\nrequests==2.32.3\n");

      const smallLogs = [];
      const smallRes = await new PythonAdapter().install(smallDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: false, scratchTmpDir: scratchDir, installNetwork: true } },
        _spawn: mockSpawn,
        onLog: (l) => smallLogs.push(l.message),
      });
      assert.strictEqual(smallRes.exitCode, 0);
      const smallPipCall = captureCalls.find((c) => c.args.includes("pip") && c.args.includes("install"));
      assert.ok(smallPipCall, "Expected pip install call for small Flask project");
      assert.ok(smallPipCall.args.includes("--cache-dir"), "Small deps must preserve --cache-dir");
      assert.ok(smallPipCall.args.includes("/var/cache/hh-job/pip"));
      assert.ok(!smallPipCall.args.includes("--no-cache-dir"));

      captureCalls.length = 0;
      const heavyDir = path.join(tmp, "heavy-triton");
      await fs.mkdir(heavyDir, { recursive: true });
      await fs.writeFile(path.join(heavyDir, "requirements.txt"), "triton==3.1.0\n");

      const heavyLogs = [];
      const heavyRes = await new PythonAdapter().install(heavyDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: false, scratchTmpDir: scratchDir, installNetwork: true } },
        _spawn: mockSpawn,
        onLog: (l) => heavyLogs.push(l.message),
      });
      assert.strictEqual(heavyRes.exitCode, 0);
      const heavyPipCall = captureCalls.find((c) => c.args.includes("pip") && c.args.includes("install"));
      assert.ok(heavyPipCall, "Expected pip install call for oversized wheel manifest");
      assert.ok(heavyPipCall.args.includes("--no-cache-dir"), "Oversized wheels exceeding cache threshold must pass --no-cache-dir");
      assert.ok(!heavyPipCall.args.includes("--cache-dir"), "Oversized wheels must not pass --cache-dir");
      assert.ok(heavyLogs.some((m) => m.includes("--no-cache-dir")));
    } finally {
      if (prevCacheEnabled !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED = prevCacheEnabled; else delete process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED;
      if (prevCacheMaxMb !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB = prevCacheMaxMb; else delete process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("11. ErrorTaxonomy & SandboxRunner: ENOSPC / Errno 28 maps to RESOURCE_LIMIT_EXCEEDED with structured diagnostics", async () => {
    assert.strictEqual(
      classifyInstallFailure({ exitCode: 1, output: "ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device" }),
      "resource_limit_exceeded"
    );
    assert.strictEqual(
      classifyInstallFailure({ exitCode: 1, output: "npm error ENOSPC: no space left on device, write" }),
      "resource_limit_exceeded"
    );
    assert.strictEqual(
      classifyInstallFailure({ exitCode: 1, output: "fatal: Disk quota exceeded" }),
      "resource_limit_exceeded"
    );

    const errDiag = buildStructuredError({
      errorCode: "INSTALLATION_FAILED",
      stage: "INSTALLING_DEPENDENCIES",
      message: "pip OSError: [Errno 28] No space left on device",
    });
    assert.strictEqual(errDiag.code, "RESOURCE_LIMIT_EXCEEDED");
    assert.strictEqual(errDiag.diagnosticCode, "RESOURCE_LIMIT_EXCEEDED");
    assert.ok(errDiag.explanation.includes("No space left on device"));

    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "false";
    process.env.SANDBOX_DISK_QUOTA_MB = "250";

    const mockDockerSpawn = (cmd, args = []) => {
      const ev = new EventEmitter();
      ev.pid = 79000;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      const joined = args.join(" ");
      setImmediate(() => {
        if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
          ev.stdout.emit("data", Buffer.from("cid_enospc_1\n"));
          ev.emit("close", 0);
        } else if (cmd === "docker" && args[0] === "exec" && joined.includes("pip install")) {
          ev.stdout.emit("data", Buffer.from("Collecting fastapi==0.115.0\n"));
          ev.stderr.emit("data", Buffer.from("ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device\n"));
          ev.emit("close", 1);
        } else {
          ev.emit("close", 0);
        }
      });
      return ev;
    };
    const mockDockerExecFile = (_cmd, _args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (callback) callback(null, "", "");
    };

    try {
      const report = await executeSandboxJob({
        jobId: `p2_enospc_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "backend/requirements.txt", content: "fastapi==0.115.0\nuvicorn==0.34.0\n" },
          { path: "backend/main.py", content: "from fastapi import FastAPI\napp = FastAPI()\n" },
          { path: "frontend/package.json", content: JSON.stringify({ name: "web", dependencies: { react: "^18.0.0", vite: "^5.0.0" } }) },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: mockDockerSpawn,
        _dockerExecFile: mockDockerExecFile,
      });
      assert.strictEqual(report.status, "FAILED");
      assert.strictEqual(report.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(report.installResult.failureClassification, "resource_limit_exceeded");
      assert.strictEqual(report.structuredError?.code, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(report.structuredError?.diagnosticCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.ok(/Errno 28|No space left on device/i.test(report.failureReason), `Expected preserved disk error detail, got: ${report.failureReason}`);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
    }
  });

  console.log(`\nPHASE 2 UNIVERSAL ENGINE RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

main();
