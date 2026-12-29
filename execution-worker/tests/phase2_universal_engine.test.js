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
  readRequirementFileText,
  discoverShallowManifests,
  resolveSafeManifestPath,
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
const { DockerContainerProvider } = require("../security/isolationProvider");
const { getAllowedRegistryHosts, validatePythonConfigs } = require("../security/packageManifestValidator");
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
      const heavyDir = path.join(tmp, "heavy-xgboost");
      await fs.mkdir(heavyDir, { recursive: true });
      await fs.writeFile(path.join(heavyDir, "requirements.txt"), "xgboost==2.1.3\n");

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

    let pipExecCalls = 0;
    let npmExecCalls = 0;
    const mockDockerSpawn = (cmd, args = []) => {
      const ev = new EventEmitter();
      ev.pid = 79000;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      const joined = args.join(" ");
      if (cmd === "docker" && args[0] === "exec" && joined.includes("pip install")) {
        pipExecCalls += 1;
      } else if (cmd === "docker" && args[0] === "exec" && /\bnpm\b/.test(joined)) {
        npmExecCalls += 1;
      }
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
      assert.strictEqual(pipExecCalls, 1);
      assert.strictEqual(npmExecCalls, 0, "Runtime ENOSPC on backend must skip frontend npm install");
      assert.strictEqual(report.installResult.services?.length, 1);
      assert.ok(/Errno 28|No space left on device/i.test(report.failureReason), `Expected preserved disk error detail, got: ${report.failureReason}`);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
    }
  });

  await runTest("12. ResourcePlanner: depth <= 2 discovery skips symlinks/excluded/depth-3, blocks manifest escape & checks scratch without tmpfs inflation", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-shallow-"));
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    const prevScratchCap = process.env.MAX_WORKER_SCRATCH_MB;
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    delete process.env.MAX_WORKER_DISK_QUOTA_MB;
    delete process.env.MAX_WORKER_SCRATCH_MB;
    delete process.env.SANDBOX_DISK_QUOTA_MB;

    try {
      const repoDir = path.join(tmp, "repo");
      await fs.mkdir(path.join(repoDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(repoDir, "frontend"), { recursive: true });
      await fs.writeFile(path.join(repoDir, "backend", "requirements.txt"), "fastapi==0.115.0\ntorch==2.5.1\n");
      await fs.writeFile(
        path.join(repoDir, "frontend", "package.json"),
        JSON.stringify({ name: "web", dependencies: { react: "^18.0.0", vite: "^5.0.0" } })
      );

      // Simulate repoIntel having stopped at 1,500 files with only frontend/package.json recorded
      const truncatedIntel = { manifests: ["frontend/package.json"], backendDirs: ["backend"], frontendDirs: ["frontend"] };
      const footprint = await inspectManifestFootprint(repoDir, truncatedIntel);
      assert.ok(footprint.detectedPyPkgs.includes("torch"), "Shallow discovery must supplement truncated repoIntel.manifests");

      const plan = await planExecutionResources(repoDir, truncatedIntel);
      assert.strictEqual(plan.feasible, false);
      assert.strictEqual(plan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // Depth-2 subpackage requirements-ml.txt is also discovered cleanly
      const depth2Dir = path.join(tmp, "depth2");
      await fs.mkdir(path.join(depth2Dir, "apps", "ml"), { recursive: true });
      await fs.writeFile(path.join(depth2Dir, "apps", "ml", "requirements-ml.txt"), "nvidia-cublas-cu12\n");
      const depth2Plan = await planExecutionResources(depth2Dir, { manifests: ["package.json"] });
      assert.strictEqual(depth2Plan.feasible, false);
      assert.strictEqual(depth2Plan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // Scratch feasibility must NOT add allocatedTmpfsMb (512 MB) to disk-backed scratch cap (800 MB)
      process.env.MAX_WORKER_DISK_QUOTA_MB = "3200";
      const scratchGatePlan = await planExecutionResources(repoDir, truncatedIntel);
      assert.strictEqual(scratchGatePlan.feasible, false, "1298+ MB scratch archive download must exceed 800 MB scratch limit without +512 tmpfs inflation");
      assert.strictEqual(scratchGatePlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // Symlink, excluded dirs (node_modules, .venv), depth-3, and caller-supplied escape manifests must all be skipped/rejected
      delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      const outsideDir = path.join(tmp, "outside");
      await fs.mkdir(outsideDir, { recursive: true });
      await fs.writeFile(path.join(outsideDir, "requirements.txt"), "torch==2.5.1\n");

      const safeProj = path.join(tmp, "safe-containment");
      await fs.mkdir(path.join(safeProj, "node_modules", "evil"), { recursive: true });
      await fs.mkdir(path.join(safeProj, ".venv", "lib"), { recursive: true });
      await fs.mkdir(path.join(safeProj, "d1", "d2", "d3"), { recursive: true });
      await fs.writeFile(path.join(safeProj, "requirements.txt"), "flask==3.0.3\n");
      await fs.writeFile(path.join(safeProj, "node_modules", "evil", "requirements.txt"), "torch==2.5.1\n");
      await fs.writeFile(path.join(safeProj, ".venv", "lib", "requirements.txt"), "torch==2.5.1\n");
      await fs.writeFile(path.join(safeProj, "d1", "d2", "d3", "requirements.txt"), "torch==2.5.1\n");
      await fs.symlink(outsideDir, path.join(safeProj, "sym_dir")).catch(() => {});
      await fs.symlink(path.join(outsideDir, "requirements.txt"), path.join(safeProj, "requirements-sym.txt")).catch(() => {});

      const discovered = await discoverShallowManifests(safeProj, 2);
      assert.deepStrictEqual(discovered, ["requirements.txt"]);

      for (const badPath of [
        "/etc/passwd",
        path.join(outsideDir, "requirements.txt"),
        "../outside/requirements.txt",
        "backend/../../outside/requirements.txt",
        "sym_dir/requirements.txt",
        "requirements-sym.txt",
      ]) {
        const resolved = await resolveSafeManifestPath(safeProj, badPath);
        assert.strictEqual(resolved, null, `Unsafe manifest path must be rejected: ${badPath}`);
      }

      const containedFp = await inspectManifestFootprint(safeProj, {
        manifests: [
          "requirements.txt",
          "../outside/requirements.txt",
          "/etc/passwd",
          "sym_dir/requirements.txt",
          "requirements-sym.txt",
        ],
      });
      assert.deepStrictEqual(containedFp.detectedPyPkgs, ["flask"]);
      const containedPlan = await planExecutionResources(safeProj, {
        manifests: ["../outside/requirements.txt", "sym_dir/requirements.txt", "requirements-sym.txt"],
      });
      assert.strictEqual(containedPlan.feasible, true);
    } finally {
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      if (prevScratchCap !== undefined) process.env.MAX_WORKER_SCRATCH_MB = prevScratchCap; else delete process.env.MAX_WORKER_SCRATCH_MB;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("13. ResourcePlanner & Validator: decodes UTF-16LE/UTF-16BE/UTF-8-BOM requirements.txt and pyproject.toml consistently", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-utf16-"));
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "250";

    const encodeUtf16Be = (str) => {
      const le = Buffer.from(str, "utf16le");
      const be = Buffer.allocUnsafe(le.length);
      for (let i = 0; i + 1 < le.length; i += 2) {
        be[i] = le[i + 1];
        be[i + 1] = le[i];
      }
      return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
    };

    try {
      const content = "fastapi==0.115.0\ntorch==2.5.1\n";

      // UTF-16LE with BOM
      const leBomDir = path.join(tmp, "utf16le-bom");
      await fs.mkdir(leBomDir, { recursive: true });
      await fs.writeFile(path.join(leBomDir, "requirements.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, "utf16le")]));
      const decodedLeBom = await readRequirementFileText(path.join(leBomDir, "requirements.txt"));
      assert.ok(!decodedLeBom.includes("\u0000") && decodedLeBom.includes("torch==2.5.1"));
      const leBomPlan = await planExecutionResources(leBomDir);
      assert.strictEqual(leBomPlan.feasible, false);
      assert.strictEqual(leBomPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // BOM-less UTF-16LE
      const leNoBomDir = path.join(tmp, "utf16le-nobom");
      await fs.mkdir(leNoBomDir, { recursive: true });
      await fs.writeFile(path.join(leNoBomDir, "requirements.txt"), Buffer.from(content, "utf16le"));
      const leNoBomPlan = await planExecutionResources(leNoBomDir);
      assert.strictEqual(leNoBomPlan.feasible, false);
      assert.strictEqual(leNoBomPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // UTF-16BE with BOM
      const beBomDir = path.join(tmp, "utf16be-bom");
      await fs.mkdir(beBomDir, { recursive: true });
      await fs.writeFile(path.join(beBomDir, "requirements.txt"), encodeUtf16Be(content));
      const decodedBe = await readRequirementFileText(path.join(beBomDir, "requirements.txt"));
      assert.ok(!decodedBe.includes("\u0000") && decodedBe.includes("torch==2.5.1"));
      const beBomPlan = await planExecutionResources(beBomDir);
      assert.strictEqual(beBomPlan.feasible, false);
      assert.strictEqual(beBomPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // UTF-8 with BOM requirements.txt
      const utf8BomDir = path.join(tmp, "utf8-bom");
      await fs.mkdir(utf8BomDir, { recursive: true });
      await fs.writeFile(path.join(utf8BomDir, "requirements.txt"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(content, "utf8")]));
      const utf8BomPlan = await planExecutionResources(utf8BomDir);
      assert.strictEqual(utf8BomPlan.feasible, false);
      assert.strictEqual(utf8BomPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // Encoding-aware security validation catches unsafe UTF-16BE URL entries
      const unsafeUtf16Dir = path.join(tmp, "utf16-unsafe");
      await fs.mkdir(unsafeUtf16Dir, { recursive: true });
      await fs.writeFile(path.join(unsafeUtf16Dir, "requirements.txt"), encodeUtf16Be("--extra-index-url http://127.0.0.1/simple\ntorch==2.5.1\n"));
      const unsafeCfg = await validatePythonConfigs(unsafeUtf16Dir);
      assert.strictEqual(unsafeCfg.valid, false);

      // PEP 621 pyproject.toml (UTF-8 BOM & UTF-16LE) parses normal FastAPI cleanly & blocks torch
      const okTomlDir = path.join(tmp, "toml-ok");
      await fs.mkdir(okTomlDir, { recursive: true });
      const okToml = '[project]\nname = "api"\ndependencies = ["fastapi==0.115.6", "uvicorn>=0.30"]\n';
      await fs.writeFile(path.join(okTomlDir, "pyproject.toml"), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(okToml, "utf8")]));
      const okTomlRaw = await readRequirementFileText(path.join(okTomlDir, "pyproject.toml"));
      const okTomlParsed = extractDeclarativePyprojectDeps(okTomlRaw);
      assert.strictEqual(okTomlParsed.ok, true);
      assert.deepStrictEqual(okTomlParsed.deps, ["fastapi==0.115.6", "uvicorn>=0.30"]);
      const okTomlPlan = await planExecutionResources(okTomlDir);
      assert.strictEqual(okTomlPlan.feasible, true);

      const mlTomlDir = path.join(tmp, "toml-torch");
      await fs.mkdir(mlTomlDir, { recursive: true });
      const mlToml = '[project]\nname = "ml"\ndependencies = ["fastapi==0.115.6", "torch==2.5.1"]\n';
      await fs.writeFile(path.join(mlTomlDir, "pyproject.toml"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(mlToml, "utf16le")]));
      const mlTomlPlan = await planExecutionResources(mlTomlDir);
      assert.strictEqual(mlTomlPlan.feasible, false);
      assert.strictEqual(mlTomlPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("14. PythonAdapter: defense-in-depth rejects UTF-8/UTF-16LE/UTF-16BE torch==2.5.1 before venv creation or ANY pip process", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-pypreflight-"));
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "250";
    let spawnCalls = 0;
    let execFileCalls = 0;
    const trapSpawn = () => {
      spawnCalls += 1;
      throw new Error("Neither venv nor pip should spawn when PythonAdapter preflight blocks torch");
    };
    const trapExecFile = () => {
      execFileCalls += 1;
      throw new Error("execFile must not invoke when torch is rejected");
    };

    const encodeUtf16Be = (str) => {
      const le = Buffer.from(str, "utf16le");
      const be = Buffer.allocUnsafe(le.length);
      for (let i = 0; i + 1 < le.length; i += 2) {
        be[i] = le[i + 1];
        be[i + 1] = le[i];
      }
      return Buffer.concat([Buffer.from([0xfe, 0xff]), be]);
    };

    try {
      const variants = [
        ["utf8", Buffer.from("fastapi==0.115.0\ntorch==2.5.1\n", "utf8")],
        ["utf16le", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("fastapi==0.115.0\ntorch==2.5.1\n", "utf16le")])],
        ["utf16be", encodeUtf16Be("fastapi==0.115.0\ntorch==2.5.1\n")],
      ];

      for (const [label, buf] of variants) {
        const subDir = path.join(tmp, label);
        await fs.mkdir(subDir, { recursive: true });
        await fs.writeFile(path.join(subDir, "requirements.txt"), buf);
        const logs = [];
        const res = await new PythonAdapter().install(subDir, {
          sandboxEnv: { __DOCKER_CONFIG__: { enabled: false, installNetwork: true, scratchTmpDir: tmp } },
          _spawn: trapSpawn,
          _execFile: trapExecFile,
          onLog: (l) => logs.push(l.message),
        });
        assert.strictEqual(spawnCalls, 0, `${label}: Expected zero venv/pip spawns when torch is rejected`);
        assert.strictEqual(execFileCalls, 0, `${label}: Expected zero execFile calls when torch is rejected`);
        assert.strictEqual(res.exitCode, 1);
        assert.strictEqual(res.failureClassification, "resource_limit_exceeded");
        assert.strictEqual(res.errorCode, "RESOURCE_LIMIT_EXCEEDED");
        assert.strictEqual(res.resourcePlan?.feasible, false);
        assert.strictEqual(res.resourcePlan?.errorCode, "RESOURCE_LIMIT_EXCEEDED");
        assert.ok(logs.some((m) => m.includes("torch")), `${label}: Expected diagnostic log naming blocked package`);
        const venvExists = await fs.lstat(path.join(subDir, ".venv_sandbox")).then(() => true).catch(() => false);
        assert.strictEqual(venvExists, false, `${label}: .venv_sandbox must not be created when preflight rejects`);
      }

      // Encoding-aware pyproject.toml declarative install respects normal UTF-8 BOM FastAPI without blocking
      const pyprojDir = path.join(tmp, "pyproj-ok");
      await fs.mkdir(pyprojDir, { recursive: true });
      await fs.writeFile(
        path.join(pyprojDir, "pyproject.toml"),
        Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('[project]\nname = "api"\ndependencies = ["fastapi==0.115.6"]\n', "utf8")])
      );
      const okCalls = [];
      const mockOkSpawn = (cmd, args = []) => {
        okCalls.push({ cmd, args: [...args] });
        if (args.includes("venv")) {
          const venvTarget = args[args.length - 1];
          if (venvTarget) require("fs").mkdirSync(venvTarget, { recursive: true });
        }
        const ev = new EventEmitter();
        ev.pid = 74000 + okCalls.length;
        ev.stdout = new EventEmitter();
        ev.stderr = new EventEmitter();
        ev.kill = () => true;
        setImmediate(() => ev.emit("close", 0));
        return ev;
      };
      const okRes = await new PythonAdapter().install(pyprojDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: false, installNetwork: true, scratchTmpDir: tmp } },
        _spawn: mockOkSpawn,
      });
      assert.strictEqual(okRes.exitCode, 0);
      assert.ok(okCalls.some((c) => c.args.includes("pip") && c.args.includes("install")));
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("15. MultiServiceAdapter: fails fast on backend resource_limit_exceeded & skips frontend, while Flask/FastAPI+React still succeed", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-msff-"));
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "250";

    const spawnCalls = [];
    const mockSpawn = (cmd, args = []) => {
      spawnCalls.push({ cmd, args: [...args] });
      const ev = new EventEmitter();
      ev.pid = 77000 + spawnCalls.length;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      setImmediate(() => ev.emit("close", 0));
      return ev;
    };

    try {
      // A. Heavyweight backend stops MultiServiceAdapter before frontend install runs
      const blockedDir = path.join(tmp, "blocked-multi");
      await fs.mkdir(path.join(blockedDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(blockedDir, "frontend"), { recursive: true });
      await fs.writeFile(path.join(blockedDir, "backend", "requirements.txt"), "fastapi==0.115.0\ntorch==2.5.1\n");
      await fs.writeFile(path.join(blockedDir, "backend", "main.py"), "from fastapi import FastAPI\napp = FastAPI()\n");
      await fs.writeFile(
        path.join(blockedDir, "frontend", "package.json"),
        JSON.stringify({ name: "web", dependencies: { react: "^18.0.0", vite: "^5.0.0" } })
      );
      const blockedAdapter = await detectAdapter(blockedDir);
      assert.strictEqual(blockedAdapter.name, "MultiServiceAdapter");
      const blockedRes = await blockedAdapter.install(blockedDir, { _spawn: mockSpawn });
      assert.strictEqual(blockedRes.exitCode, 1);
      assert.strictEqual(blockedRes.failureClassification, "resource_limit_exceeded");
      assert.strictEqual(blockedRes.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(blockedRes.resourcePlan?.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(blockedRes.services.length, 1, "Must fail fast and skip frontend after backend resource failure");
      assert.strictEqual(blockedRes.services[0].name, "backend");
      assert.strictEqual(spawnCalls.length, 0, "Neither Python pip nor frontend npm should spawn");

      // B. Normal lightweight Flask & FastAPI + React/Vite install both services cleanly
      for (const [subName, reqs, pyFile, pyBody] of [
        ["ok-flask-multi", "flask==3.0.3\n", "app.py", "from flask import Flask\napp = Flask(__name__)\n"],
        ["ok-fastapi-multi", "fastapi==0.115.6\nuvicorn==0.34.0\n", "main.py", "from fastapi import FastAPI\napp = FastAPI()\n"],
      ]) {
        const okDir = path.join(tmp, subName);
        await fs.mkdir(path.join(okDir, "backend"), { recursive: true });
        await fs.mkdir(path.join(okDir, "frontend"), { recursive: true });
        await fs.writeFile(path.join(okDir, "backend", "requirements.txt"), reqs);
        await fs.writeFile(path.join(okDir, "backend", pyFile), pyBody);
        await fs.writeFile(
          path.join(okDir, "frontend", "package.json"),
          JSON.stringify({ name: "web", dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" }, devDependencies: { vite: "^5.4.0" } })
        );
        const okAdapter = await detectAdapter(okDir);
        assert.strictEqual(okAdapter.name, "MultiServiceAdapter");
        const okPlan = await planExecutionResources(okDir);
        assert.strictEqual(okPlan.feasible, true);
        const okRes = await okAdapter.install(okDir, { _spawn: mockSpawn });
        assert.strictEqual(okRes.exitCode, 0);
        assert.strictEqual(okRes.services.length, 2);
        assert.strictEqual(okRes.services[0].status, "passed");
        assert.strictEqual(okRes.services[1].status, "passed");
      }
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("16. IsolationProvider & SandboxRunner: Docker & host cleanup failures are observable without blocking cleanup or masking job errors", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-teardown-"));
    const provider = new DockerContainerProvider({
      mode: "docker_container",
      isolated: true,
      canExecuteUntrustedCode: true,
      sandboxImage: "hackhub-sandbox:latest",
    });

    // A. Docker cleanup failure is observable via return object & onWarning (with secret/path redaction), AND host jobRoot still deletes
    const prepA = await provider.prepareJob({ jobRoot: tmpRoot });
    await fs.writeFile(path.join(prepA.sandboxDir, "partial.whl"), "bytes");
    await fs.writeFile(path.join(prepA.sandboxTmp, "temp.tmp"), "bytes");

    const dockerWarnings = [];
    let dockerCleanupAttempted = false;
    const tdDockerFail = await provider.teardownJob({
      jobRoot: tmpRoot,
      envFilePath: prepA.envFilePath,
      sandboxDir: prepA.sandboxDir,
      scratchTmpDir: prepA.sandboxTmp,
      _execFile: (_cmd, _args, _opts, cb) => {
        dockerCleanupAttempted = true;
        cb(new Error(`Docker daemon error cleaning ${tmpRoot} with EXEC_TOKEN=supersecretvalue999`));
      },
      onWarning: (w) => dockerWarnings.push(w),
    });

    assert.strictEqual(dockerCleanupAttempted, true);
    assert.strictEqual(tdDockerFail.ok, false);
    assert.ok(tdDockerFail.dockerCleanupError.includes("Docker container cleanup failed"));
    assert.strictEqual(tdDockerFail.hostCleanupErrors.length, 0);
    assert.ok(!tdDockerFail.dockerCleanupError.includes(tmpRoot), "Cleanup warning must scrub host paths");
    assert.ok(!tdDockerFail.dockerCleanupError.includes("supersecretvalue999"), "Cleanup warning must redact tokens/secrets");
    assert.strictEqual(dockerWarnings.length, 1);
    const jobRootStillExists = await fs.lstat(tmpRoot).then(() => true).catch(() => false);
    assert.strictEqual(jobRootStillExists, false, "Host jobRoot and envFilePath must still be removed when Docker cleanup fails");

    // B. Host filesystem cleanup failure is also observable & does not throw
    const hostFailRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p2-hostfail-"));
    try {
      const prepB = await provider.prepareJob({ jobRoot: hostFailRoot });
      const hostWarnings = [];
      const tdHostFail = await provider.teardownJob({
        jobRoot: hostFailRoot,
        envFilePath: prepB.envFilePath,
        sandboxDir: prepB.sandboxDir,
        scratchTmpDir: prepB.sandboxTmp,
        _execFile: (_cmd, _args, _opts, cb) => cb(null, "", ""),
        _fsRm: async () => {
          throw new Error(`EACCES removing ${hostFailRoot} API_KEY=sk-testsecretkey1234567890`);
        },
        onWarning: (w) => hostWarnings.push(w),
      });
      assert.strictEqual(tdHostFail.ok, false);
      assert.strictEqual(tdHostFail.dockerCleanupError, "");
      assert.strictEqual(tdHostFail.hostCleanupErrors.length, 2);
      assert.strictEqual(hostWarnings.length, 2);
      assert.ok(hostWarnings.every((w) => !w.includes(hostFailRoot) && !w.includes("sk-testsecretkey1234567890")));
    } finally {
      await fs.rm(hostFailRoot, { recursive: true, force: true }).catch(() => {});
    }

    // C. End-to-end executeSandboxJob surfaces cleanupWarnings without masking the original execution failure
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "false";
    const jobReport = await executeSandboxJob({
      jobId: `p2_cleanobs_${Date.now()}`,
      sourceType: "files",
      files: [
        { path: "requirements.txt", content: "flask==3.0.3\n" },
        { path: "app.py", content: "print('ok')\n" },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      _dockerSpawn: (cmd, args = []) => {
        const ev = new EventEmitter();
        ev.pid = 79500;
        ev.stdout = new EventEmitter();
        ev.stderr = new EventEmitter();
        ev.kill = () => true;
        setImmediate(() => {
          if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
            ev.stdout.emit("data", Buffer.from("cid_cleanobs_1\n"));
            ev.emit("close", 0);
          } else if (cmd === "docker" && args[0] === "exec" && args.join(" ").includes("pip install")) {
            ev.stderr.emit("data", Buffer.from("ERROR: Could not install packages due to an OSError: [Errno 28] No space left on device\n"));
            ev.emit("close", 1);
          } else {
            ev.emit("close", 0);
          }
        });
        return ev;
      },
      _dockerExecFile: (cmd, args = [], opts, cb) => {
        const callback = typeof opts === "function" ? opts : cb;
        if (args.includes("/cleanup") || args.join(" ").includes("/cleanup")) {
          return callback(new Error("Simulated cleanup container daemon error"));
        }
        return callback(null, "", "");
      },
    });
    if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;

    assert.strictEqual(jobReport.status, "FAILED", "Original job failure status must be preserved");
    assert.strictEqual(jobReport.errorCode, "RESOURCE_LIMIT_EXCEEDED", "Cleanup failure must not mask original errorCode");
    assert.ok(Array.isArray(jobReport.cleanupWarnings) && jobReport.cleanupWarnings.length === 1);
    assert.ok(jobReport.cleanupWarnings[0].includes("Docker container cleanup failed"));
    assert.ok(jobReport.logs.some((l) => l.level === "warn" && l.message.includes("Docker container cleanup failed")));
  });

  await runTest("17. Phase A Step 1: pyproject.toml comments/descriptions ignored, mixed-quote PEP 508 markers & Poetry extracted, custom indexes rejected", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pa-step1-"));
    try {
      // A. Comment & description mentioning torch must NOT false-trigger RESOURCE_LIMIT_EXCEEDED; mixed-quote PEP 508 marker works
      const commentSafeDir = path.join(tmp, "comment-safe");
      await fs.mkdir(commentSafeDir, { recursive: true });
      const pep621MarkerToml = `\uFEFF[project]
name = "geo-web"
description = """Does not install torch or tensorflow."""
dependencies = [
  "fastapi==0.115.6", # built cleanly
  "numpy>=1.26; sys_platform != 'win32'",
  'uvicorn>=0.30; python_version >= "3.10"',
]
[project.optional-dependencies]
dev = ["pytest>=8.0", "torch==2.5.1"]
`;
      await fs.writeFile(path.join(commentSafeDir, "pyproject.toml"), pep621MarkerToml);
      const parsedPep = extractDeclarativePyprojectDeps(pep621MarkerToml);
      assert.strictEqual(parsedPep.ok, true, `Expected valid PEP 621 extraction, got: ${parsedPep.error}`);
      assert.deepStrictEqual(parsedPep.deps, [
        "fastapi==0.115.6",
        "numpy>=1.26; sys_platform != 'win32'",
        'uvicorn>=0.30; python_version >= "3.10"',
      ]);
      const commentSafePlan = await planExecutionResources(commentSafeDir);
      assert.strictEqual(commentSafePlan.feasible, true, "Comments, description prose, and optional dev deps mentioning torch must not trigger block");
      assert.strictEqual(commentSafePlan.profile, "scientific_python");
      assert.strictEqual(commentSafePlan.estimates.dependencyCount, 3);

      // B. Shell injection after semicolon still rejected fail-closed
      const semiInject = extractDeclarativePyprojectDeps('[project]\ndependencies = ["flask==3.0.3; rm -rf /"]\n');
      assert.strictEqual(semiInject.ok, false);

      // C. Poetry [tool.poetry.dependencies] converts ^/~ and inline tables to PEP 440, skips python, blocks torch upfront
      const poetryOkToml = `
[tool.poetry]
name = "poetry-api"
[tool.poetry.dependencies]
python = "^3.11"
pydantic = "^2.10.0"
fastapi = "^0.115.0"
uvicorn = { extras = ["standard"], version = "~0.30.0", markers = "python_version >= '3.10'" }
`;
      const poetryOkRes = extractDeclarativePyprojectDeps(poetryOkToml);
      assert.strictEqual(poetryOkRes.ok, true, `Expected Poetry extraction, got: ${poetryOkRes.error}`);
      assert.strictEqual(poetryOkRes.deps.some((d) => /^python\b/i.test(d)), false);
      assert.ok(poetryOkRes.deps.includes("pydantic>=2.10.0,<3.0.0"));
      assert.ok(poetryOkRes.deps.includes("fastapi>=0.115.0,<0.116.0"));
      assert.ok(poetryOkRes.deps.includes("uvicorn[standard]>=0.30.0,<0.31.0; python_version >= '3.10'"));

      const poetryTorchDir = path.join(tmp, "poetry-torch");
      await fs.mkdir(poetryTorchDir, { recursive: true });
      await fs.writeFile(
        path.join(poetryTorchDir, "pyproject.toml"),
        '[tool.poetry.dependencies]\npython = "^3.11"\nfastapi = "^0.115.0"\ntorch = "^2.5.1"\n'
      );
      const poetryTorchPlan = await planExecutionResources(poetryTorchDir);
      assert.strictEqual(poetryTorchPlan.profile, "ml_heavyweight");
      assert.strictEqual(poetryTorchPlan.feasible, false);
      assert.strictEqual(poetryTorchPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // D. Custom index / Poetry source rejected fail-closed by BOTH validator and extractor
      const customIdxDir = path.join(tmp, "custom-idx");
      await fs.mkdir(customIdxDir, { recursive: true });
      const customIdxToml = `
[project]
dependencies = ["flask==3.0.3"]
[[tool.poetry.source]]
name = "evil"
url = "https://attacker.example/simple"
`;
      await fs.writeFile(path.join(customIdxDir, "pyproject.toml"), customIdxToml);
      const customRes = extractDeclarativePyprojectDeps(customIdxToml);
      assert.strictEqual(customRes.ok, false);
      const cfgCheck = await validatePythonConfigs(customIdxDir);
      assert.strictEqual(cfgCheck.valid, false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("18. Phase A Step 2: scientific & geospatial packages resolve realistic estimates & scientific_python profile while keeping ultralytics blocked", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pa-step2-"));
    try {
      const geoDir = path.join(tmp, "geo-netcdf");
      await fs.mkdir(geoDir, { recursive: true });
      await fs.writeFile(
        path.join(geoDir, "requirements.txt"),
        "xarray==2024.10.0\nnetcdf4==1.7.2\nh5py==3.12.1\nrioxarray==0.18.1\nnumba==0.60.0\n"
      );
      const geoPlan = await planExecutionResources(geoDir);
      assert.strictEqual(geoPlan.profile, "scientific_python");
      assert.strictEqual(geoPlan.feasible, true);
      assert.ok(geoPlan.estimates.estimatedUnpackedMb >= 180, `Expected realistic unpacked >= 180 MB (previously 35 MB), got ${geoPlan.estimates.estimatedUnpackedMb}`);
      assert.ok(geoPlan.estimates.estimatedRamMb >= 768);
      assert.strictEqual(geoPlan.limits.memoryMb, 1536);

      // Transitive PyTorch package ultralytics stays blocked fail-closed upfront
      const yoloDir = path.join(tmp, "yolo");
      await fs.mkdir(yoloDir, { recursive: true });
      await fs.writeFile(path.join(yoloDir, "requirements.txt"), "ultralytics==8.3.0\n");
      const yoloPlan = await planExecutionResources(yoloDir);
      assert.strictEqual(yoloPlan.profile, "ml_heavyweight");
      assert.strictEqual(yoloPlan.feasible, false);
      assert.strictEqual(yoloPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("19. Phase A Step 3: cumulative workspace > effectiveWorkspaceCapMb blocked preflight without single blocker & feasible >550MB geo stack allocates <=750MB", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-pa-step3-"));
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    delete process.env.MAX_WORKER_DISK_QUOTA_MB;
    delete process.env.SANDBOX_DISK_QUOTA_MB;
    try {
      // A. Cumulative stack without a single ML blocker exceeding default 750 MB workspace cap -> blocked preflight!
      const cumDir = path.join(tmp, "cumulative-over");
      await fs.mkdir(path.join(cumDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(cumDir, "frontend"), { recursive: true });
      await fs.writeFile(
        path.join(cumDir, "backend", "requirements.txt"),
        "geopandas\nrasterio\nscipy\nfiona\npyogrio\nopencv-python\nxgboost\ncatboost\n"
      );
      await fs.writeFile(
        path.join(cumDir, "frontend", "package.json"),
        JSON.stringify({ name: "web", dependencies: { next: "14.0.0" } })
      );
      const overPlan = await planExecutionResources(cumDir);
      assert.strictEqual(overPlan.feasible, false);
      assert.strictEqual(overPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.ok(/cumulative workspace storage/i.test(overPlan.reason), `Expected cumulative workspace message, got: ${overPlan.reason}`);

      // B. Medium scientific stack (~600 MB <= 750 MB) stays feasible & allocates coordinated quota within 750 MB ceiling
      const fitDir = path.join(tmp, "fit-geo");
      await fs.mkdir(fitDir, { recursive: true });
      await fs.writeFile(
        path.join(fitDir, "requirements.txt"),
        "geopandas\nrasterio\nscipy\nfiona\nh5py\n"
      );
      const fitPlan = await planExecutionResources(fitDir);
      assert.strictEqual(fitPlan.feasible, true, `Expected feasible <= 750 MB stack, got: ${fitPlan.reason}`);
      assert.ok(fitPlan.estimates.estimatedTotalWorkspaceMb > 550 && fitPlan.estimates.estimatedTotalWorkspaceMb <= 750);
      assert.ok(
        fitPlan.limits.workspaceQuotaMb >= fitPlan.estimates.estimatedTotalWorkspaceMb &&
          fitPlan.limits.workspaceQuotaMb <= 750,
        `Coordinated workspaceQuotaMb (${fitPlan.limits.workspaceQuotaMb}) must cover estimate (${fitPlan.estimates.estimatedTotalWorkspaceMb}) within 750 MB ceiling`
      );

      // C. Explicit SANDBOX_DISK_QUOTA_MB=250 rejects non-blocker medium Next.js frontend (> 250 MB), while micro-quota <1MB stays deferred to runtime
      process.env.SANDBOX_DISK_QUOTA_MB = "250";
      const nextDir = path.join(tmp, "next-app");
      await fs.mkdir(nextDir, { recursive: true });
      await fs.writeFile(path.join(nextDir, "package.json"), JSON.stringify({ dependencies: { next: "14.0.0" } }));
      const nextPlan = await planExecutionResources(nextDir);
      assert.strictEqual(nextPlan.feasible, false);
      assert.strictEqual(nextPlan.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      process.env.SANDBOX_DISK_QUOTA_MB = "0.002";
      const microPlan = await planExecutionResources(nextDir);
      assert.strictEqual(microPlan.feasible, true, "Synthetic micro-quota (<1 MB) must still pass preflight so runtime DISK_QUOTA_EXCEEDED tests trigger");
    } finally {
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("20. Phase A Step 4: sandboxRunner enforces workspace and scratch quotas independently without pooling", async () => {
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const mockCleanupExecFile = (_cmd, _args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (callback) callback(null, "", "");
    };
    try {
      // A. Coordinated non-pooled limits (never workspaceQuotaMb + scratchQuotaMb) on normal web job
      delete process.env.SANDBOX_DISK_QUOTA_MB;
      const normalReport = await executeSandboxJob({
        jobId: `pa_quota_limits_${Date.now()}`,
        sourceType: "files",
        files: [{ path: "index.html", content: "<!doctype html><h1>ok</h1>" }],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: (cmd, args = []) => {
          const ev = new EventEmitter();
          ev.pid = 79700;
          ev.stdout = new EventEmitter();
          ev.stderr = new EventEmitter();
          ev.kill = () => true;
          setImmediate(() => {
            if (cmd === "docker" && args[0] === "run" && args.includes("-d")) ev.stdout.emit("data", Buffer.from("cid_q1\n"));
            ev.emit("close", 0);
          });
          return ev;
        },
        _dockerExecFile: mockCleanupExecFile,
      });
      assert.strictEqual(normalReport.isolation.limits.diskQuotaMb, 250);
      assert.strictEqual(normalReport.isolation.limits.workspaceQuotaMb, 250);
      assert.strictEqual(normalReport.isolation.limits.scratchQuotaMb, 250);

      // B. Scratch overrun trips DISK_QUOTA_EXCEEDED even when workspace stays under budget
      process.env.SANDBOX_DISK_QUOTA_MB = "0.01"; // ~10 KB each independently
      let capturedScratchDir = "";
      const scratchOverReport = await executeSandboxJob({
        jobId: `pa_scratch_over_${Date.now()}`,
        sourceType: "files",
        files: [{ path: "index.html", content: "<!doctype html><h1>tiny</h1>" }],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: (cmd, args = []) => {
          const ev = new EventEmitter();
          ev.pid = 79701;
          ev.stdout = new EventEmitter();
          ev.stderr = new EventEmitter();
          ev.kill = () => true;
          setImmediate(async () => {
            if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
              const mountScratch = args.find((a) => typeof a === "string" && a.endsWith(":/var/cache/hh-job:rw"));
              if (mountScratch) capturedScratchDir = mountScratch.slice(0, mountScratch.indexOf(":/var/cache/hh-job:rw"));
              ev.stdout.emit("data", Buffer.from("cid_q2\n"));
              ev.emit("close", 0);
              return;
            }
            if (capturedScratchDir) {
              await fs.writeFile(path.join(capturedScratchDir, "bloat.tmp"), Buffer.alloc(32768, 65)).catch(() => {});
              await new Promise((r) => setTimeout(r, 650));
            }
            ev.emit("close", 0);
          });
          return ev;
        },
        _dockerExecFile: mockCleanupExecFile,
      });
      assert.strictEqual(scratchOverReport.status, "FAILED");
      assert.strictEqual(scratchOverReport.errorCode, "DISK_QUOTA_EXCEEDED");
      assert.ok(/scratch disk quota exceeded/i.test(scratchOverReport.failureReason), `Expected scratch quota message, got: ${scratchOverReport.failureReason}`);
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  await runTest("21. Audit Fix 1: SANDBOX_DISK_QUOTA_MB=500 matches between resourcePlanner and sandboxRunner while preserving downward-only small_web limits", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-fix1-quota-"));
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const mockCleanupExecFile = (_cmd, _args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (callback) callback(null, "", "");
    };
    const mockDockerSpawn = (cmd, args = []) => {
      const ev = new EventEmitter();
      ev.pid = 79850;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      setImmediate(() => {
        if (cmd === "docker" && args[0] === "run" && args.includes("-d")) ev.stdout.emit("data", Buffer.from("cid_f1\n"));
        ev.emit("close", 0);
      });
      return ev;
    };

    try {
      // A. SANDBOX_DISK_QUOTA_MB=500 on scientific_python (550 base -> capped down to 500 in BOTH planner & runner)
      process.env.SANDBOX_DISK_QUOTA_MB = "500";
      const sciDir = path.join(tmp, "sci-500");
      await fs.mkdir(sciDir, { recursive: true });
      await fs.writeFile(path.join(sciDir, "requirements.txt"), "numpy\npandas\nscipy\ngeopandas\n");
      const sciPlan = await planExecutionResources(sciDir);
      assert.strictEqual(sciPlan.profile, "scientific_python");
      assert.strictEqual(sciPlan.feasible, true);
      assert.strictEqual(sciPlan.limits.workspaceQuotaMb, 500);
      assert.strictEqual(sciPlan.limits.scratchQuotaMb, 500);

      const sciReport = await executeSandboxJob({
        jobId: `pa_fix1_sci500_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "index.html", content: "<h1>ok</h1>" },
          { path: "requirements.txt", content: "numpy\npandas\nscipy\ngeopandas\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: mockDockerSpawn,
        _dockerExecFile: mockCleanupExecFile,
      });
      assert.strictEqual(sciReport.isolation.limits.workspaceQuotaMb, 500);
      assert.strictEqual(sciReport.isolation.limits.diskQuotaMb, 500);
      assert.strictEqual(sciReport.isolation.limits.scratchQuotaMb, 500);

      // B. SANDBOX_DISK_QUOTA_MB=500 on small_web (250 base) preserves downward-only cap (250, never inflated to 500)
      const smallDir = path.join(tmp, "small-500");
      await fs.mkdir(smallDir, { recursive: true });
      await fs.writeFile(path.join(smallDir, "index.html"), "<h1>hi</h1>");
      const smallPlan = await planExecutionResources(smallDir);
      assert.strictEqual(smallPlan.limits.workspaceQuotaMb, 250);
      assert.strictEqual(smallPlan.limits.scratchQuotaMb, 250);

      const smallReport = await executeSandboxJob({
        jobId: `pa_fix1_small500_${Date.now()}`,
        sourceType: "files",
        files: [{ path: "index.html", content: "<h1>hi</h1>" }],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        _dockerSpawn: mockDockerSpawn,
        _dockerExecFile: mockCleanupExecFile,
      });
      assert.strictEqual(smallReport.isolation.limits.workspaceQuotaMb, 250);
      assert.strictEqual(smallReport.isolation.limits.scratchQuotaMb, 250);
    } finally {
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await runTest("22. Audit Fix 2: pyproject security rejects unsafe flags with unsafe:true, Poetry arrays/subtables & [tool.uv.sources]", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-fix2-pyproj-"));
    try {
      // A. PEP 621 entry rejected by validatePythonRequirementsContent returns unsafe: true and fails PythonAdapter as malformed_manifest
      const unsafeFlagToml = '[project]\ndependencies = ["flask==3.0.3", "--extra-index-url https://evil.example/simple"]\n';
      const flagRes = extractDeclarativePyprojectDeps(unsafeFlagToml);
      assert.strictEqual(flagRes.ok, false);
      assert.strictEqual(flagRes.unsafe, true);

      const flagDir = path.join(tmp, "flag-app");
      await fs.mkdir(flagDir, { recursive: true });
      await fs.writeFile(path.join(flagDir, "pyproject.toml"), unsafeFlagToml);
      await fs.writeFile(path.join(flagDir, "main.py"), "print('hi')\n");
      const flagInstall = await new PythonAdapter().install(flagDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: false, installNetwork: false } },
      });
      assert.strictEqual(flagInstall.exitCode, 1);
      assert.strictEqual(flagInstall.failureClassification, "malformed_manifest");

      // B. Unsafe Poetry array-of-tables & dotted subtable rejected fail-closed even when fastapi is valid
      const poetryArrayToml = `
[tool.poetry.dependencies]
python = "^3.11"
fastapi = "^0.115.0"
evil = [
  { version = "^1.0", git = "https://evil.example/repo.git" },
]
`;
      const poetryArrRes = extractDeclarativePyprojectDeps(poetryArrayToml);
      assert.strictEqual(poetryArrRes.ok, false);
      assert.strictEqual(poetryArrRes.unsafe, true);

      const poetrySubToml = `
[tool.poetry.dependencies]
python = "^3.11"
fastapi = "^0.115.0"

[tool.poetry.dependencies.evilpkg]
url = "https://evil.example/pkg.whl"
`;
      const poetrySubRes = extractDeclarativePyprojectDeps(poetrySubToml);
      assert.strictEqual(poetrySubRes.ok, false);
      assert.strictEqual(poetrySubRes.unsafe, true);

      // Valid Poetry multi-marker array preserves compatibility
      const validPoetryArr = `
[tool.poetry.dependencies]
python = "^3.11"
uvicorn = [
  { version = ">=0.30.0", markers = "python_version >= '3.10'" },
]
`;
      const validArrRes = extractDeclarativePyprojectDeps(validPoetryArr);
      assert.strictEqual(validArrRes.ok, true, `Valid Poetry array must pass, got: ${validArrRes.error}`);
      assert.ok(validArrRes.deps.includes("uvicorn>=0.30.0; python_version >= '3.10'"));

      // C. [tool.uv.sources] custom index / git / path declarations rejected by BOTH extractor & validatePythonConfigs
      const uvSourcesToml = `
[project]
dependencies = ["flask==3.0.3"]

[tool.uv.sources]
flask = { index = "evil-index" }
`;
      const uvRes = extractDeclarativePyprojectDeps(uvSourcesToml);
      assert.strictEqual(uvRes.ok, false);
      assert.strictEqual(uvRes.unsafe, true);

      const uvDir = path.join(tmp, "uv-app");
      await fs.mkdir(uvDir, { recursive: true });
      await fs.writeFile(path.join(uvDir, "pyproject.toml"), uvSourcesToml);
      const uvCfg = await validatePythonConfigs(uvDir);
      assert.strictEqual(uvCfg.valid, false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  console.log(`\nPHASE 2 UNIVERSAL ENGINE RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

main();
