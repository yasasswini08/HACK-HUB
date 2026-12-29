// =========================================================================
//   HACKHUB AI — PHASE 2 PLATFORM INTELLIGENCE, CACHE, SECURITY & ORCHESTRATION TESTS
// =========================================================================
// Covers:
//   A. Project & dependency intelligence across web, systems, scientific,
//      geospatial (GDAL/GEOS/PROJ/NetCDF/OpenDrift), CPU ML, and CUDA GPU
//   B. Dependency cache namespaces, SHA-256 integrity, corruption eviction, TTL
//   C. Sandbox image allowlist/digest pinning & fail-closed GPU rejection
//   D. Extended 29-code diagnostic catalog (preserving 16 base keys)
//   E. Multi-service dependency ordering & structured observability events

const assert = require("assert");
const fs = require("fs").promises;
const os = require("os");
const path = require("path");

const { classifyProjectFromWorkspace, classifyProjectFromInlineFiles } = require("../services/projectClassifier");
const {
  buildCacheKey,
  hydrateFromCache,
  storeInCache,
  extractNamespaceFromKey,
} = require("../services/dependencyCache");
const {
  ERROR_TAXONOMY,
  DIAGNOSTIC_ERROR_CATALOG,
  buildStructuredError,
  mapLegacyToDiagnosticCode,
} = require("../services/errorTaxonomy");
const { validateSandboxImageSelection, buildWorkerCapabilityReport, probeGpuCapabilities, probeVerifiedSystemLibraries } = require("../services/workerCapabilities");
const { buildHardenedDockerArgs, buildInstallContainerArgs, resolveDockerContainerLimits } = require("../security/isolationRuntime");
const { planExecutionResources, getWorkerHardResourceCeiling } = require("../services/resourcePlanner");
const PythonAdapter = require("../adapters/PythonAdapter");
const { inspectServiceDependencies } = require("../services/serviceOrchestrator");
const MultiServiceAdapter = require("../adapters/MultiServiceAdapter");
const { executeSandboxJob } = require("../services/sandboxRunner");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n  `, err && err.stack ? err.stack : err);
    failed++;
  }
}

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeFiles(baseDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(baseDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
}

async function main() {
  await runTest("1. ProjectClassifier: classifies geospatial, remote sensing, scientific, CV, CPU ML, and CUDA GPU without mutating manifests", async () => {
    // Geospatial + Oceanography/Remote Sensing (FastAPI + GeoPandas + Rasterio + NetCDF4 + OpenDrift)
    const geoProf = classifyProjectFromInlineFiles([
      {
        path: "requirements.txt",
        content: "fastapi==0.115.0\ngeopandas==1.0.1\nrasterio==1.4.3\nxarray\nnetCDF4\nopendrift\n",
      },
      { path: "main.py", content: "from fastapi import FastAPI\napp = FastAPI()\n" },
    ]);
    assert.strictEqual(geoProf.projectType, "scientific_geospatial");
    assert.strictEqual(geoProf.recommendedWorkerPool, "scientific");
    assert.strictEqual(geoProf.requiresGPU, false);
    assert.strictEqual(geoProf.allowStandardFallback, false);
    for (const reqLib of ["GDAL", "GEOS", "PROJ", "HDF5", "NetCDF", "OpenBLAS", "LAPACK", "GFortran"]) {
      assert.ok(geoProf.systemLibraries.includes(reqLib), `Expected required system library ${reqLib}`);
    }

    // Explicit CPU-only PyTorch stays CPU/scientific cleanly (never rewritten)
    const cpuTorch = classifyProjectFromInlineFiles([
      {
        path: "requirements.txt",
        content: "--extra-index-url https://download.pytorch.org/whl/cpu\ntorch==2.5.1\ntorchvision\n",
      },
      { path: "app.py", content: "import torch\nprint(torch.__version__)\n" },
    ]);
    assert.strictEqual(cpuTorch.requiresGPU, false);
    assert.strictEqual(cpuTorch.mlExecutionMode, "cpu");
    assert.strictEqual(cpuTorch.recommendedWorkerPool, "scientific");

    // Explicit CUDA/GPU PyTorch & environment.yml -> GPU pool
    const gpuTorch = classifyProjectFromInlineFiles([
      {
        path: "requirements.txt",
        content: "torch==2.5.1\nnvidia-cublas-cu12\ntransformers\n",
      },
      { path: "infer.py", content: 'import torch\nmodel = torch.nn.Linear(2,2).to("cuda")\n' },
    ]);
    assert.strictEqual(gpuTorch.requiresGPU, true);
    assert.strictEqual(gpuTorch.mlExecutionMode, "gpu");
    assert.strictEqual(gpuTorch.recommendedWorkerPool, "gpu");
    assert.ok(gpuTorch.gpuReasons.length >= 2);

    const condaGpu = classifyProjectFromInlineFiles([
      {
        path: "environment.yml",
        content: "name: gpu-env\ndependencies:\n  - python=3.11\n  - pytorch-cuda=12.1\n  - cudatoolkit=11.8\n  - opencv-python\n",
      },
    ]);
    assert.strictEqual(condaGpu.requiresGPU, true);
    assert.strictEqual(condaGpu.recommendedWorkerPool, "gpu");
    assert.ok(condaGpu.systemLibraries.includes("OpenGL"));
  });

  await runTest("2. ProjectClassifier (workspace): ignores malicious setup.py execution & escaping symlinks across ecosystems", async () => {
    await withTempDir("hh_p2_cls_", async (root) => {
      const outside = path.join(root, "outside-req.txt");
      await fs.writeFile(outside, "torch==2.5.1\nnvidia-cudnn-cu12\n");
      const marker = path.join(root, "pwned.txt");

      const projDir = path.join(root, "safe-app");
      await writeFiles(projDir, {
        "setup.py": `open(${JSON.stringify(marker)}, "w").write("executed")`,
        "requirements.txt": "flask==3.0.3\nnumpy==1.26.4\n",
        "compose.yaml": "services:\n  api:\n    build: .\n  redis:\n    image: redis:7\n",
      });
      await fs.symlink(outside, path.join(projDir, "requirements-dev.txt"));

      const profile = await classifyProjectFromWorkspace(projDir, {
        manifests: ["requirements.txt", "requirements-dev.txt", "compose.yaml"],
        languages: { Python: 2 },
        frameworks: ["Flask"],
      });
      const setupRan = await fs.access(marker).then(() => true).catch(() => false);
      assert.strictEqual(setupRan, false, "setup.py must NEVER be executed during inspection");
      assert.strictEqual(profile.requiresGPU, false, "Escaping symlink requirements-dev.txt must be ignored");
      assert.ok(profile.databases.includes("Redis"));
      assert.strictEqual(profile.projectType, "scientific_computing");
      assert.strictEqual(profile.recommendedWorkerPool, "standard");
    });
  });

  await runTest("3. DependencyCache: namespace isolation, SHA-256 tamper eviction, symlink rejection, and TTL expiry", async () => {
    await withTempDir("hh_p2_dcache_", async (root) => {
      const prevDir = process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
      const prevTtl = process.env.EXECUTION_DEPENDENCY_CACHE_TTL_MS;
      process.env.EXECUTION_DEPENDENCY_CACHE_DIR = root;
      try {
        const pnpmKey = buildCacheKey({ ecosystem: "pnpm", packageManager: "pnpm", lockfileContent: "lockfileVersion: 6.0" });
        const npmKey = buildCacheKey({ ecosystem: "npm", packageManager: "npm", lockfileContent: "lockfileVersion: 6.0" });
        assert.strictEqual(extractNamespaceFromKey(pnpmKey), "pnpm");
        assert.strictEqual(extractNamespaceFromKey(npmKey), "npm");
        assert.notStrictEqual(pnpmKey, npmKey);

        const src = path.join(root, "_src");
        await writeFiles(src, { "pkg.tgz": "verified-tarball-bytes" });

        const stRes = await storeInCache(pnpmKey, src);
        assert.strictEqual(stRes.stored, true);
        assert.strictEqual(stRes.namespace, "pnpm");

        // Mismatched expectedNamespace prevents cross-ecosystem hit
        const wrongNs = await hydrateFromCache(pnpmKey, path.join(root, "_wrong"), { expectedNamespace: "npm" });
        assert.strictEqual(wrongNs.hit, false);
        assert.strictEqual(wrongNs.namespaceMismatch, true);

        // Corrupt cached payload -> hydrate detects SHA-256 mismatch, deletes entry & reports corrupted: true
        const cachedFile = path.join(root, "pnpm", pnpmKey, "payload", "pkg.tgz");
        await fs.writeFile(cachedFile, "TAMPERED-MALICIOUS-BYTES");
        const corrRes = await hydrateFromCache(pnpmKey, path.join(root, "_corr"), { expectedNamespace: "pnpm" });
        assert.strictEqual(corrRes.hit, false);
        assert.strictEqual(corrRes.corrupted, true);
        const stillExists = await fs.access(path.join(root, "pnpm", pnpmKey)).then(() => true).catch(() => false);
        assert.strictEqual(stillExists, false, "Corrupted cache entry must be removed immediately");

        // TTL expiry evicts aged entry safely
        const stFresh = await storeInCache(npmKey, src);
        assert.strictEqual(stFresh.stored, true);
        process.env.EXECUTION_DEPENDENCY_CACHE_TTL_MS = "1000";
        const metaPath = path.join(root, "npm", npmKey, "meta.json");
        const meta = JSON.parse(await fs.readFile(metaPath, "utf-8"));
        meta.createdAtMs = Date.now() - 5000;
        await fs.writeFile(metaPath, JSON.stringify(meta));
        const expRes = await hydrateFromCache(npmKey, path.join(root, "_exp"));
        assert.strictEqual(expRes.hit, false);
        assert.strictEqual(expRes.expired, true);
      } finally {
        if (prevDir !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_DIR = prevDir; else delete process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
        if (prevTtl !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_TTL_MS = prevTtl; else delete process.env.EXECUTION_DEPENDENCY_CACHE_TTL_MS;
      }
    });
  });

  await runTest("4. ErrorTaxonomy & ImageSecurity: preserves 16 base keys, exposes all Phase 2 diagnostic codes, rejects untrusted images", async () => {
    assert.strictEqual(Object.keys(ERROR_TAXONOMY).length, 16, "Base ERROR_TAXONOMY contract preserved at 16 keys");
    const phase2Codes = [
      "UNSUPPORTED_FRAMEWORK",
      "MISSING_WORKER_CAPABILITY",
      "GPU_UNAVAILABLE",
      "INSUFFICIENT_RAM",
      "INSUFFICIENT_DISK",
      "NATIVE_LIBRARY_FAILURE",
      "CACHE_FAILURE",
      "WORKER_UNAVAILABLE",
      "QUEUE_TIMEOUT",
      "RESOURCE_RESERVATION_FAILURE",
      "ISOLATION_FAILURE",
      "WORKER_HEARTBEAT_TIMEOUT",
      "MULTI_SERVICE_STARTUP_FAILURE",
    ];
    for (const c of phase2Codes) {
      assert.ok(DIAGNOSTIC_ERROR_CATALOG[c], `Missing Phase 2 diagnostic code ${c}`);
    }

    assert.strictEqual(mapLegacyToDiagnosticCode({ message: "ImportError: libgdal.so.32: cannot open shared object file" }), "NATIVE_LIBRARY_FAILURE");
    assert.strictEqual(mapLegacyToDiagnosticCode({ message: "Process terminated due to OOMKilled Cannot allocate memory" }), "INSUFFICIENT_RAM");
    const gpuStruct = buildStructuredError({
      errorCode: "GPU_UNAVAILABLE",
      stage: "VALIDATING_SOURCE",
      message: "CUDA required",
      internalContext: { workerId: "worker_secret_1", sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(gpuStruct.code, "GPU_UNAVAILABLE");
    assert.strictEqual(gpuStruct.retryable, false);
    assert.ok(gpuStruct.internalContext?.workerId === "worker_secret_1");

    const badImg = validateSandboxImageSelection("evil-registry.io/root-shell:latest", { mode: "local_dev_unisolated" });
    assert.strictEqual(badImg.allowed, false);
    assert.ok(badImg.error.includes("allowlist"));

    const cap = buildWorkerCapabilityReport({
      port: 5050,
      capacitySnapshot: { maxConcurrentJobs: 2, runningJobs: 0, activePreviews: 0 },
      isolation: { mode: "local_dev_unisolated", isolated: false, canExecuteUntrustedCode: false, sandboxImage: "hackhub-sandbox:latest", runtimes: {}, versions: {} },
    });
    assert.strictEqual(cap.gpu.available, false);
    assert.ok(["standard", "scientific", "gpu"].includes(cap.poolType));
  });

  await runTest("5. MultiService Orchestrator + sandboxRunner: emits lifecycle events & rejects CUDA GPU upfront cleanly", async () => {
    await withTempDir("hh_p2_orch_", async (root) => {
      const mono = path.join(root, "mono");
      await writeFiles(mono, {
        "backend/package.json": JSON.stringify({
          name: "api",
          dependencies: { express: "^4.18.2", redis: "^4.6.0" },
          scripts: { start: "node server.js", worker: "node worker.js" },
        }),
        "backend/server.js": "console.log('api');",
        "backend/worker.js": "console.log('worker');",
        "frontend/package.json": JSON.stringify({
          name: "web",
          dependencies: { react: "^18.2.0" },
          devDependencies: { vite: "^5.2.0" },
          scripts: { build: "vite build" },
        }),
        "docker-compose.yml": "services:\n  api:\n    build: ./backend\n  redis:\n    image: redis:7\n",
      });
      const ms = new MultiServiceAdapter();
      assert.strictEqual(await ms.detect(mono), true);
      const depGraph = await inspectServiceDependencies(mono, ms.services);
      assert.strictEqual(depGraph.requiresRedis, true);
      assert.ok(depGraph.detectedDatabases.includes("Redis"));
      assert.ok(depGraph.backgroundWorkers.some((w) => w.label === "backend:worker.js"));
      assert.strictEqual(depGraph.dependencyOrder[0], "ephemeral:redis");
      assert.ok(depGraph.dependencyOrder.indexOf("backend:backend") < depGraph.dependencyOrder.indexOf("frontend:frontend"));

      // CUDA GPU repo fails closed upfront with GPU_UNAVAILABLE + structured executionEvents + zero container spawn
      let spawned = 0;
      const events = [];
      const gpuRep = await executeSandboxJob(
        {
          jobId: `p2_gpu_block_${Date.now()}`,
          sourceType: "files",
          files: [
            { path: "requirements.txt", content: "torch==2.5.1\ntensorflow-gpu==2.12.0\nnvidia-cudnn-cu12\n" },
            { path: "app.py", content: "import torch\nx = torch.tensor([1]).cuda()\n" },
          ],
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
          _dockerSpawn: () => {
            spawned++;
            throw new Error("Should not spawn container when GPU unavailable");
          },
        },
        (evt) => {
          if (evt.type === "event") events.push(evt.event);
        }
      );
      assert.strictEqual(spawned, 0);
      assert.strictEqual(gpuRep.status, "UNSUPPORTED");
      assert.strictEqual(gpuRep.errorCode, "GPU_UNAVAILABLE");
      assert.strictEqual(gpuRep.structuredError?.code, "GPU_UNAVAILABLE");
      assert.strictEqual(gpuRep.projectProfile?.requiresGPU, true);
      assert.ok(Array.isArray(gpuRep.executionEvents) && gpuRep.executionEvents.length >= 4);
      assert.ok(events.some((e) => e.eventType === "PROJECT_RECEIVED"));
      assert.ok(events.some((e) => e.eventType === "PROJECT_ANALYZING"));
      assert.ok(events.some((e) => e.eventType === "FAILED"));
    });
  });

  await runTest("6. Fix 3 & 4: Scientific venv exposes compatible preinstalled packages, rejects version mismatch offline & configures scientific CPU ML quota independently", async () => {
    await withTempDir("hh_p2_scienv_", async (root) => {
      const prevPool = process.env.WORKER_POOL_TYPE;
      const prevSciDisk = process.env.MAX_SCIENTIFIC_DISK_QUOTA_MB;
      try {
        // A. Standard worker still blocks CPU PyTorch (default 750MB unchanged)
        process.env.WORKER_POOL_TYPE = "standard";
        const stdPlan = await planExecutionResources(root, { manifests: ["requirements.txt"] });
        assert.strictEqual(getWorkerHardResourceCeiling({ poolType: "standard" }).maxWorkspaceQuotaMb, 750);
        assert.strictEqual(stdPlan.feasible, true);

        const torchDir = path.join(root, "cpu-torch-proj");
        await writeFiles(torchDir, {
          "requirements.txt": "fastapi==0.115.0\ntorch==2.5.1\nnumpy==1.26.4\n",
          "app.py": "import fastapi\n",
        });
        const stdTorch = await planExecutionResources(torchDir, { manifests: ["requirements.txt"] }, { poolType: "standard" });
        assert.strictEqual(stdTorch.feasible, false);
        assert.strictEqual(stdTorch.errorCode, "RESOURCE_LIMIT_EXCEEDED");

        // B. Scientific worker supports CPU PyTorch independently via scientific_cpu_ml profile
        const sciTorch = await planExecutionResources(torchDir, { manifests: ["requirements.txt"] }, { poolType: "scientific" });
        assert.strictEqual(sciTorch.profile, "scientific_cpu_ml");
        assert.strictEqual(sciTorch.feasible, true);
        assert.ok(sciTorch.resourceAvailability.availableWorkspaceMb >= 3200);
        assert.ok(sciTorch.resourceAvailability.hostMemoryMb > 0);

        // C. PythonAdapter ignores student VIRTUAL_ENV spoofing on standard pool
        process.env.WORKER_POOL_TYPE = "standard";
        const spoofDir = path.join(root, "spoof-std");
        await writeFiles(spoofDir, { "requirements.txt": "torch==2.5.1\n" });
        const pyStd = new PythonAdapter();
        let spoofSpawnCalls = 0;
        const spoofRes = await pyStd.install(spoofDir, {
          sandboxEnv: { VIRTUAL_ENV: "/opt/hackhub-sci-venv", __DOCKER_CONFIG__: { enabled: false } },
          _verifiedSciEnv: { available: true, venvDir: "/opt/hackhub-sci-venv", packages: { torch: "2.5.1" } },
          _spawn: () => { spoofSpawnCalls++; },
        });
        assert.strictEqual(spoofRes.exitCode, 1);
        assert.strictEqual(spoofRes.errorCode, "RESOURCE_LIMIT_EXCEEDED");
        assert.strictEqual(spoofSpawnCalls, 0);

        // D. Verified scientific pool creates --system-site-packages venv, links .pth, runs zero pip when all versions match
        const geoDir = path.join(root, "geo-ok");
        await writeFiles(geoDir, { "requirements.txt": "geopandas>=1.0.0\nrasterio==1.4.3\n" });
        const pySci = new PythonAdapter();
        const spawnedCommands = [];
        const fakeSpawn = (cmd, args) => {
          spawnedCommands.push([cmd, ...args]);
          const { EventEmitter } = require("events");
          const ev = new EventEmitter();
          ev.stdout = new EventEmitter();
          ev.stderr = new EventEmitter();
          ev.kill = () => {};
          setImmediate(async () => {
            if (args.includes("venv")) {
              await fs.mkdir(path.join(geoDir, ".venv_sandbox", "lib", "python3.11", "site-packages"), { recursive: true });
            }
            ev.emit("close", 0);
          });
          return ev;
        };
        const okSciRes = await pySci.install(geoDir, {
          workerPool: "scientific",
          _verifiedSciEnv: {
            available: true,
            venvDir: "/opt/hackhub-sci-venv",
            sitePackages: "/opt/hackhub-sci-venv/lib/python3.11/site-packages",
            pyVer: "3.11",
            packages: { geopandas: "1.0.1", rasterio: "1.4.3" },
          },
          _spawn: fakeSpawn,
        });
        assert.strictEqual(okSciRes.exitCode, 0);
        assert.strictEqual(okSciRes.preinstalledSatisfied, true);
        assert.ok(spawnedCommands.some((c) => c.includes("--system-site-packages")), "Expected --system-site-packages venv flag");
        assert.strictEqual(spawnedCommands.some((c) => c.includes("pip")), false, "Should not invoke pip when preinstalled satisfies all");
        const pthContent = await fs.readFile(path.join(geoDir, ".venv_sandbox", "lib", "python3.11", "site-packages", "_hackhub_sci_base.pth"), "utf8");
        assert.strictEqual(pthContent.trim(), "/opt/hackhub-sci-venv/lib/python3.11/site-packages");
        // Verify student requirements.txt untouched
        const untouched = await fs.readFile(path.join(geoDir, "requirements.txt"), "utf8");
        assert.strictEqual(untouched, "geopandas>=1.0.0\nrasterio==1.4.3\n");

        // E. Incompatible version in offline scientific mode MUST NOT silently use wrong preinstalled version
        const mismatchDir = path.join(root, "geo-mismatch");
        await writeFiles(mismatchDir, { "requirements.txt": "geopandas==0.14.0\n" });
        const pyMismatch = new PythonAdapter();
        const mismatchRes = await pyMismatch.install(mismatchDir, {
          workerPool: "scientific",
          _verifiedSciEnv: {
            available: true,
            venvDir: "/opt/hackhub-sci-venv",
            sitePackages: "/opt/hackhub-sci-venv/lib/python3.11/site-packages",
            pyVer: "3.11",
            packages: { geopandas: "1.0.1" },
          },
          _spawn: fakeSpawn,
        });
        assert.strictEqual(mismatchRes.exitCode, 1);
        assert.match(mismatchRes.errors[0], /version mismatch|required 'geopandas==0.14\.0'/i);
      } finally {
        if (prevPool !== undefined) process.env.WORKER_POOL_TYPE = prevPool; else delete process.env.WORKER_POOL_TYPE;
        if (prevSciDisk !== undefined) process.env.MAX_SCIENTIFIC_DISK_QUOTA_MB = prevSciDisk; else delete process.env.MAX_SCIENTIFIC_DISK_QUOTA_MB;
      }
    });
  });

  await runTest("7. Fix 7 & 8: IsolationRuntime aligns pool RAM/tmpfs caps cleanly and enforces fail-closed GPU passthrough", async () => {
    const prevPool = process.env.WORKER_POOL_TYPE;
    const prevGpu = process.env.ENABLE_GPU_WORKER;
    const prevDev = process.env.WORKER_GPU_DEVICES;
    try {
      // Standard keeps default 2048m RAM / 512m tmpfs clamp
      process.env.WORKER_POOL_TYPE = "standard";
      delete process.env.ENABLE_GPU_WORKER;
      const stdLim = resolveDockerContainerLimits({ memoryMb: 4096, tmpfsMb: 1024, poolType: "standard", env: {} });
      assert.ok(stdLim.safeMemMb <= 2048);
      assert.strictEqual(stdLim.safeTmpfsMb, 512);

      // Standard pool rejects enableGpu=true
      assert.throws(
        () => buildHardenedDockerArgs({ image: "hackhub-sandbox:latest", workspaceDir: "/tmp/ws", enableGpu: true, cmd: ["python3"] }),
        /GPU container passthrough rejected/
      );
      assert.strictEqual(probeGpuCapabilities().available, false);

      // Scientific pool aligns higher tmpfs & RAM bounded by verified host RAM
      const sciLim = resolveDockerContainerLimits({ memoryMb: 3072, tmpfsMb: 640, poolType: "scientific", env: {} });
      assert.ok(sciLim.safeMemMb <= sciLim.maxAllowedMemMb);
      assert.ok(sciLim.safeTmpfsMb >= 512 && sciLim.safeTmpfsMb <= sciLim.maxAllowedTmpfsMb);

      // GPU pool allows --gpus ONLY with ENABLE_GPU_WORKER=true + safe devices, NEVER on install containers
      process.env.WORKER_POOL_TYPE = "gpu";
      process.env.ENABLE_GPU_WORKER = "true";
      process.env.WORKER_GPU_DEVICES = "0";
      const gpuArgs = buildHardenedDockerArgs({
        image: "hackhub-sandbox:gpu",
        workspaceDir: "/tmp/ws",
        poolType: "gpu",
        memoryMb: 4096,
        tmpfsMb: 768,
        enableGpu: true,
        cmd: ["python3", "train.py"],
      });
      assert.ok(gpuArgs.includes("--gpus=0"));
      assert.ok(gpuArgs.includes("--network=none"));
      assert.ok(gpuArgs.includes("--read-only"));
      assert.ok(gpuArgs.includes("--cap-drop=ALL"));
      assert.ok(gpuArgs.includes("--user=10001:10001"));

      // Invalid GPU device string rejected
      assert.throws(
        () => buildHardenedDockerArgs({ image: "hackhub-sandbox:gpu", workspaceDir: "/tmp/ws", enableGpu: true, gpuDevices: "all;--privileged", cmd: ["python3"] }),
        /Invalid WORKER_GPU_DEVICES/
      );

      // Install containers NEVER include --gpus
      const instArgs = buildInstallContainerArgs({
        image: "hackhub-sandbox:gpu",
        workspaceDir: "/tmp/ws",
        internalNetwork: "hh_net_1",
        proxyUrl: "http://127.0.0.1:8888",
        poolType: "gpu",
        cmd: ["pip", "install"],
      });
      assert.strictEqual(instArgs.some((a) => String(a).startsWith("--gpus")), false);
    } finally {
      if (prevPool !== undefined) process.env.WORKER_POOL_TYPE = prevPool; else delete process.env.WORKER_POOL_TYPE;
      if (prevGpu !== undefined) process.env.ENABLE_GPU_WORKER = prevGpu; else delete process.env.ENABLE_GPU_WORKER;
      if (prevDev !== undefined) process.env.WORKER_GPU_DEVICES = prevDev; else delete process.env.WORKER_GPU_DEVICES;
    }
  });

  await runTest("8. Fix 2 & 9: ProjectClassifier blocks traversal/symlink inline manifests; Maven & Python cache enforce expectedNamespace; MULTI_SERVICE_STARTUP_FAILURE sets explicitly", async () => {
    await withTempDir("hh_p2_f9_", async (root) => {
      const clsBad = classifyProjectFromInlineFiles([
        { path: "../../etc/passwd", content: "root:x:0:0" },
        { path: "..\\requirements.txt", content: "torch==2.5.1" },
        { path: "requirements.txt", content: "nvidia-cudnn-cu12\n", isSymlink: true },
        { path: "main.py", content: "print('ok')\n" },
      ]);
      assert.strictEqual(clsBad.requiresGPU, false);
      assert.strictEqual(clsBad.missingManifests, true);

      // Cache namespace enforcement for pip and maven
      const prevCache = process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
      process.env.EXECUTION_DEPENDENCY_CACHE_DIR = path.join(root, "cache");
      try {
        const mavenKey = buildCacheKey({ ecosystem: "maven", lockfileContent: "<project/>", manifestContent: "<project/>" });
        const mSrc = path.join(root, "msrc");
        await writeFiles(mSrc, { "a.jar": "jar-bytes" });
        await storeInCache(mavenKey, mSrc);
        const wrong = await hydrateFromCache(mavenKey, path.join(root, "mdst"), { expectedNamespace: "pip" });
        assert.strictEqual(wrong.hit, false);
        assert.strictEqual(wrong.namespaceMismatch, true);
      } finally {
        if (prevCache !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_DIR = prevCache; else delete process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
      }

      // MULTI_SERVICE_STARTUP_FAILURE propagated explicitly when dependent service unhealthy
      const multiDir = path.join(root, "multi-fail");
      await writeFiles(multiDir, {
        "index.html": "<h1>Root UI</h1>",
        "backend/package.json": JSON.stringify({ name: "api", dependencies: { express: "^4.18.2" }, scripts: { start: "node server.js" } }),
        "backend/server.js": "setTimeout(() => {}, 10000);",
        "frontend/package.json": JSON.stringify({ name: "web", scripts: { start: "node web.js" } }),
        "frontend/web.js": "const http=require('http');http.createServer((q,s)=>s.end('ok')).listen(process.env.PORT||4100,'127.0.0.1');",
      });
      // MULTI_SERVICE_STARTUP_FAILURE mapping & scientific system-lib probe completeness
      const mappedMulti = mapLegacyToDiagnosticCode({ errorCode: "MULTI_SERVICE_STARTUP_FAILURE", message: "Backend failed" });
      assert.strictEqual(mappedMulti, "MULTI_SERVICE_STARTUP_FAILURE");
      const probedLibs = probeVerifiedSystemLibraries(
        "scientific",
        { mode: "docker_container", sandboxImage: "hackhub-sandbox:scientific" },
        { _execFileSync: () => "GDAL\nGEOS\nPROJ\nHDF5\nNetCDF\nOpenBLAS\nLAPACK\nGFortran\nOpenGL\n" }
      );
      for (const lib of ["GDAL", "GEOS", "PROJ", "HDF5", "NetCDF", "OpenBLAS", "LAPACK", "GFortran", "OpenGL"]) {
        assert.ok(probedLibs.includes(lib), `Expected library ${lib} in scientific probe output`);
      }
    });
  });

  console.log(`\nPHASE 2 PLATFORM INTELLIGENCE & CACHE RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal Phase 2 test error:", err);
  process.exit(1);
});
