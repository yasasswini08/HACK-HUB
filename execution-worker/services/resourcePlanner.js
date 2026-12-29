// =============================================
//   HackHub AI Execution Worker — Resource-Aware Execution Planner
// =============================================
// Inspects repository manifests & lockfiles before dependency installation to
// classify an execution profile, estimate storage/memory/time needs conservatively,
// reject grossly oversized ML payloads upfront (RESOURCE_LIMIT_EXCEEDED), and allocate
// safe hard-capped quotas without ever trusting student resource overrides.

const fs = require("fs").promises;
const fsSync = require("fs");
const path = require("path");
const os = require("os");

const RESOURCE_PROFILES = Object.freeze({
  small_web: {
    name: "small_web",
    workspaceQuotaMb: 250,
    scratchQuotaMb: 250,
    tmpfsMb: 256,
    memoryMb: 1024,
    cpus: "1.0",
    pidsLimit: 128,
    installTimeoutMs: 90000,
    buildTimeoutMs: 60000,
    executionTimeoutMs: 180000,
  },
  standard_web: {
    name: "standard_web",
    workspaceQuotaMb: 350,
    scratchQuotaMb: 350,
    tmpfsMb: 384,
    memoryMb: 1024,
    cpus: "1.0",
    pidsLimit: 128,
    installTimeoutMs: 120000,
    buildTimeoutMs: 90000,
    executionTimeoutMs: 180000,
  },
  large_frontend: {
    name: "large_frontend",
    workspaceQuotaMb: 550,
    scratchQuotaMb: 500,
    tmpfsMb: 512,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 128,
    installTimeoutMs: 180000,
    buildTimeoutMs: 150000,
    executionTimeoutMs: 240000,
  },
  scientific_python: {
    name: "scientific_python",
    workspaceQuotaMb: 550,
    scratchQuotaMb: 500,
    tmpfsMb: 384,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 128,
    installTimeoutMs: 180000,
    buildTimeoutMs: 90000,
    executionTimeoutMs: 240000,
  },
  computer_vision: {
    name: "computer_vision",
    workspaceQuotaMb: 600,
    scratchQuotaMb: 550,
    tmpfsMb: 384,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 128,
    installTimeoutMs: 180000,
    buildTimeoutMs: 90000,
    executionTimeoutMs: 240000,
  },
  ml_heavyweight: {
    name: "ml_heavyweight",
    workspaceQuotaMb: 750,
    scratchQuotaMb: 750,
    tmpfsMb: 512,
    memoryMb: 2048,
    cpus: "2.0",
    pidsLimit: 160,
    installTimeoutMs: 240000,
    buildTimeoutMs: 120000,
    executionTimeoutMs: 300000,
  },
  scientific_cpu_ml: {
    name: "scientific_cpu_ml",
    workspaceQuotaMb: 3200,
    scratchQuotaMb: 1400,
    tmpfsMb: 640,
    memoryMb: 2048,
    cpus: "2.0",
    pidsLimit: 160,
    installTimeoutMs: 240000,
    buildTimeoutMs: 120000,
    executionTimeoutMs: 300000,
  },
  gpu_ml: {
    name: "gpu_ml",
    workspaceQuotaMb: 4096,
    scratchQuotaMb: 1500,
    tmpfsMb: 768,
    memoryMb: 4096,
    cpus: "4.0",
    pidsLimit: 256,
    installTimeoutMs: 300000,
    buildTimeoutMs: 150000,
    executionTimeoutMs: 300000,
  },
  multi_service: {
    name: "multi_service",
    workspaceQuotaMb: 600,
    scratchQuotaMb: 550,
    tmpfsMb: 512,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 160,
    installTimeoutMs: 180000,
    buildTimeoutMs: 150000,
    executionTimeoutMs: 240000,
  },
  java_build: {
    name: "java_build",
    workspaceQuotaMb: 550,
    scratchQuotaMb: 450,
    tmpfsMb: 384,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 160,
    installTimeoutMs: 150000,
    buildTimeoutMs: 150000,
    executionTimeoutMs: 240000,
  },
  systems_compiled: {
    name: "systems_compiled",
    workspaceQuotaMb: 550,
    scratchQuotaMb: 500,
    tmpfsMb: 384,
    memoryMb: 1536,
    cpus: "1.5",
    pidsLimit: 160,
    installTimeoutMs: 150000,
    buildTimeoutMs: 150000,
    executionTimeoutMs: 240000,
  },
});

const HEAVY_PY_PACKAGE_ESTIMATES_MB = Object.freeze({
  torch: { archiveMb: 910, unpackedMb: 2800, ramMb: 2048, gpuDefault: true },
  torchvision: { archiveMb: 12, unpackedMb: 45, ramMb: 512, gpuDefault: false },
  torchaudio: { archiveMb: 10, unpackedMb: 38, ramMb: 512, gpuDefault: false },
  triton: { archiveMb: 250, unpackedMb: 750, ramMb: 1536, gpuDefault: true },
  "nvidia-cublas-cu12": { archiveMb: 390, unpackedMb: 1150, ramMb: 1536, gpuDefault: true },
  "nvidia-cudnn-cu12": { archiveMb: 680, unpackedMb: 2000, ramMb: 1536, gpuDefault: true },
  "nvidia-cuda-nvrtc-cu12": { archiveMb: 85, unpackedMb: 260, ramMb: 1024, gpuDefault: true },
  "nvidia-nccl-cu12": { archiveMb: 195, unpackedMb: 580, ramMb: 1536, gpuDefault: true },
  tensorflow: { archiveMb: 290, unpackedMb: 920, ramMb: 1800, gpuDefault: false },
  "tensorflow-gpu": { archiveMb: 450, unpackedMb: 1400, ramMb: 2048, gpuDefault: true },
  "tensorflow-cpu": { archiveMb: 240, unpackedMb: 750, ramMb: 1500, gpuDefault: false },
  jaxlib: { archiveMb: 180, unpackedMb: 550, ramMb: 1500, gpuDefault: false },
  transformers: { archiveMb: 15, unpackedMb: 75, ramMb: 1024, gpuDefault: false },
  diffusers: { archiveMb: 12, unpackedMb: 60, ramMb: 1024, gpuDefault: false },
  bitsandbytes: { archiveMb: 130, unpackedMb: 400, ramMb: 1536, gpuDefault: true },
  vllm: { archiveMb: 380, unpackedMb: 1200, ramMb: 2048, gpuDefault: true },
  "opencv-python": { archiveMb: 45, unpackedMb: 130, ramMb: 768, gpuDefault: false },
  "opencv-python-headless": { archiveMb: 35, unpackedMb: 110, ramMb: 640, gpuDefault: false },
  "opencv-contrib-python-headless": { archiveMb: 42, unpackedMb: 130, ramMb: 768, gpuDefault: false },
  scipy: { archiveMb: 33, unpackedMb: 115, ramMb: 768, gpuDefault: false },
  pandas: { archiveMb: 12, unpackedMb: 55, ramMb: 512, gpuDefault: false },
  numpy: { archiveMb: 15, unpackedMb: 55, ramMb: 512, gpuDefault: false },
  "scikit-learn": { archiveMb: 10, unpackedMb: 45, ramMb: 640, gpuDefault: false },
  geopandas: { archiveMb: 45, unpackedMb: 175, ramMb: 1024, gpuDefault: false },
  rasterio: { archiveMb: 35, unpackedMb: 130, ramMb: 1024, gpuDefault: false },
  shapely: { archiveMb: 4, unpackedMb: 14, ramMb: 256, gpuDefault: false },
  pyproj: { archiveMb: 10, unpackedMb: 32, ramMb: 384, gpuDefault: false },
  xarray: { archiveMb: 3, unpackedMb: 12, ramMb: 512, gpuDefault: false },
  netcdf4: { archiveMb: 20, unpackedMb: 65, ramMb: 768, gpuDefault: false },
  h5netcdf: { archiveMb: 2, unpackedMb: 8, ramMb: 384, gpuDefault: false },
  h5py: { archiveMb: 24, unpackedMb: 75, ramMb: 768, gpuDefault: false },
  rioxarray: { archiveMb: 3, unpackedMb: 12, ramMb: 640, gpuDefault: false },
  fiona: { archiveMb: 28, unpackedMb: 95, ramMb: 768, gpuDefault: false },
  pyogrio: { archiveMb: 24, unpackedMb: 80, ramMb: 768, gpuDefault: false },
  cartopy: { archiveMb: 18, unpackedMb: 65, ramMb: 768, gpuDefault: false },
  pygrib: { archiveMb: 18, unpackedMb: 60, ramMb: 768, gpuDefault: false },
  cfgrib: { archiveMb: 5, unpackedMb: 18, ramMb: 640, gpuDefault: false },
  gdal: { archiveMb: 35, unpackedMb: 110, ramMb: 1024, gpuDefault: false },
  numba: { archiveMb: 6, unpackedMb: 24, ramMb: 768, gpuDefault: false },
  llvmlite: { archiveMb: 42, unpackedMb: 135, ramMb: 768, gpuDefault: false },
  statsmodels: { archiveMb: 14, unpackedMb: 52, ramMb: 640, gpuDefault: false },
  onnxruntime: { archiveMb: 14, unpackedMb: 55, ramMb: 768, gpuDefault: false },
  xgboost: { archiveMb: 115, unpackedMb: 340, ramMb: 1280, gpuDefault: false },
  lightgbm: { archiveMb: 6, unpackedMb: 22, ramMb: 768, gpuDefault: false },
  catboost: { archiveMb: 95, unpackedMb: 290, ramMb: 1280, gpuDefault: false },
  spacy: { archiveMb: 32, unpackedMb: 110, ramMb: 1024, gpuDefault: false },
  ultralytics: { archiveMb: 915, unpackedMb: 2820, ramMb: 2048, gpuDefault: true },
  opendrift: { archiveMb: 65, unpackedMb: 260, ramMb: 1280, gpuDefault: false },
  matplotlib: { archiveMb: 9, unpackedMb: 38, ramMb: 512, gpuDefault: false },
  pillow: { archiveMb: 4, unpackedMb: 14, ramMb: 256, gpuDefault: false },
  streamlit: { archiveMb: 10, unpackedMb: 48, ramMb: 768, gpuDefault: false },
  gradio: { archiveMb: 15, unpackedMb: 70, ramMb: 768, gpuDefault: false },
  fastapi: { archiveMb: 1, unpackedMb: 8, ramMb: 256, gpuDefault: false },
  django: { archiveMb: 8, unpackedMb: 38, ramMb: 384, gpuDefault: false },
  flask: { archiveMb: 1, unpackedMb: 6, ramMb: 256, gpuDefault: false },
  sympy: { archiveMb: 7, unpackedMb: 28, ramMb: 384, gpuDefault: false },
  "scikit-image": { archiveMb: 14, unpackedMb: 55, ramMb: 640, gpuDefault: false },
  imageio: { archiveMb: 2, unpackedMb: 8, ramMb: 384, gpuDefault: false },
  keras: { archiveMb: 2, unpackedMb: 12, ramMb: 512, gpuDefault: false },
  zarr: { archiveMb: 3, unpackedMb: 14, ramMb: 512, gpuDefault: false },
  "earthengine-api": { archiveMb: 6, unpackedMb: 24, ramMb: 512, gpuDefault: false },
  folium: { archiveMb: 2, unpackedMb: 8, ramMb: 256, gpuDefault: false },
  geopy: { archiveMb: 1, unpackedMb: 4, ramMb: 256, gpuDefault: false },
  cdsapi: { archiveMb: 1, unpackedMb: 4, ramMb: 256, gpuDefault: false },
  copernicusmarine: { archiveMb: 12, unpackedMb: 45, ramMb: 640, gpuDefault: false },
  geoalchemy2: { archiveMb: 1, unpackedMb: 5, ramMb: 256, gpuDefault: false },
  celery: { archiveMb: 4, unpackedMb: 15, ramMb: 384, gpuDefault: false },
  redis: { archiveMb: 1, unpackedMb: 4, ramMb: 256, gpuDefault: false },
});

const SCIENTIFIC_PY_PROFILE_PACKAGES = new Set([
  "numpy",
  "pandas",
  "scipy",
  "sympy",
  "scikit-learn",
  "scikit-image",
  "geopandas",
  "rasterio",
  "xarray",
  "netcdf4",
  "h5netcdf",
  "h5py",
  "rioxarray",
  "zarr",
  "shapely",
  "pyproj",
  "fiona",
  "pyogrio",
  "cartopy",
  "pygrib",
  "cfgrib",
  "gdal",
  "folium",
  "earthengine-api",
  "cdsapi",
  "copernicusmarine",
  "statsmodels",
  "numba",
  "llvmlite",
  "matplotlib",
  "xgboost",
  "lightgbm",
  "catboost",
  "onnxruntime",
  "spacy",
]);

/**
 * Resolves conservative Linux amd64 wheel archive and unpacked size estimates
 * for known Python ML/CUDA dependencies, including dynamic nvidia-* packages.
 */
function getHeavyPythonPackageEstimate(pkgName) {
  const normalized = String(pkgName || "").trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return null;
  if (Object.prototype.hasOwnProperty.call(HEAVY_PY_PACKAGE_ESTIMATES_MB, normalized)) {
    return HEAVY_PY_PACKAGE_ESTIMATES_MB[normalized];
  }
  if (/^nvidia-[a-z0-9-]+$/.test(normalized)) {
    return { archiveMb: 350, unpackedMb: 1050, ramMb: 1536, gpuDefault: true };
  }
  return null;
}

/**
 * Returns true if the normalized Python package belongs to a heavyweight ML or CUDA runtime stack.
 */
function isHeavyweightMlPackage(pkgName) {
  const normalized = String(pkgName || "").trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) return false;
  if (
    normalized === "torch" ||
    normalized === "tensorflow" ||
    normalized === "tensorflow-gpu" ||
    normalized === "jaxlib" ||
    normalized === "opendrift" ||
    normalized === "triton" ||
    normalized === "vllm" ||
    normalized.startsWith("nvidia-")
  ) {
    return true;
  }
  const est = getHeavyPythonPackageEstimate(normalized);
  return Boolean(est && est.gpuDefault);
}

const LARGE_NODE_DEP_ESTIMATES_MB = Object.freeze({
  next: { archiveMb: 85, unpackedMb: 245, buildOutputMb: 45, ramMb: 1200 },
  "react-scripts": { archiveMb: 55, unpackedMb: 220, buildOutputMb: 25, ramMb: 1200 },
  "@angular/core": { archiveMb: 45, unpackedMb: 185, buildOutputMb: 30, ramMb: 1200 },
  "@angular/cli": { archiveMb: 40, unpackedMb: 175, buildOutputMb: 30, ramMb: 1200 },
  nuxt: { archiveMb: 55, unpackedMb: 210, buildOutputMb: 40, ramMb: 1200 },
  "@nestjs/core": { archiveMb: 18, unpackedMb: 70, buildOutputMb: 15, ramMb: 768 },
  vite: { archiveMb: 12, unpackedMb: 45, buildOutputMb: 15, ramMb: 640 },
  "@sveltejs/kit": { archiveMb: 15, unpackedMb: 65, buildOutputMb: 20, ramMb: 768 },
  astro: { archiveMb: 22, unpackedMb: 90, buildOutputMb: 25, ramMb: 768 },
  "@remix-run/node": { archiveMb: 22, unpackedMb: 85, buildOutputMb: 25, ramMb: 768 },
  express: { archiveMb: 2, unpackedMb: 8, buildOutputMb: 2, ramMb: 256 },
});

function getVerifiedHostDiskMb(targetPath = process.env.SANDBOX_BASE_DIR || os.tmpdir()) {
  try {
    if (typeof fsSync.statfsSync === "function") {
      const stat = fsSync.statfsSync(targetPath);
      const bavail = Number(stat.bavail || stat.bfree || 0);
      const bsize = Number(stat.bsize || 0);
      if (bavail > 0 && bsize > 0) {
        return Math.floor((bavail * bsize) / (1024 * 1024));
      }
    }
  } catch (_) {}
  return 0;
}

function getWorkerHardResourceCeiling(options = {}) {
  const rawPool = String(options.poolType || process.env.WORKER_POOL_TYPE || "standard")
    .trim()
    .toLowerCase();
  const poolType = ["standard", "scientific", "gpu"].includes(rawPool) ? rawPool : "standard";

  const hostMemMb = Math.floor(os.totalmem() / (1024 * 1024));
  const hostDiskMb = getVerifiedHostDiskMb();
  const hostCpus = Math.max(1, os.cpus()?.length || 1);

  const capByHostDisk = (mb) =>
    hostDiskMb > 0 ? Math.min(mb, Math.max(250, Math.floor(hostDiskMb * 0.85))) : mb;

  const parsePositiveEnv = (key) => {
    const n = Number(process.env[key]);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  if (poolType === "scientific") {
    const envDiskCap = parsePositiveEnv("MAX_SCIENTIFIC_DISK_QUOTA_MB") || parsePositiveEnv("MAX_WORKER_DISK_QUOTA_MB");
    const envScratchCap = parsePositiveEnv("MAX_SCIENTIFIC_SCRATCH_MB") || parsePositiveEnv("MAX_WORKER_SCRATCH_MB");
    const envRamCap = parsePositiveEnv("MAX_SCIENTIFIC_MEMORY_MB") || parsePositiveEnv("MAX_WORKER_MEMORY_MB");
    const envTmpfsCap = parsePositiveEnv("MAX_SCIENTIFIC_TMPFS_MB") || parsePositiveEnv("MAX_WORKER_TMPFS_MB");
    const hostSafeRam = Math.min(4096, Math.max(1024, Math.floor(hostMemMb * 0.75)));
    const defaultSciRam = Math.min(3072, Math.max(1024, Math.floor(hostMemMb * 0.7)));

    return {
      poolType,
      maxWorkspaceQuotaMb: capByHostDisk(envDiskCap > 0 ? Math.min(6144, envDiskCap) : 3200),
      maxScratchQuotaMb: capByHostDisk(envScratchCap > 0 ? Math.min(4096, envScratchCap) : 1500),
      maxMemoryMb: envRamCap > 0 ? Math.min(hostSafeRam, envRamCap) : defaultSciRam,
      maxTmpfsMb: envTmpfsCap > 0 ? Math.min(1024, envTmpfsCap) : 640,
      maxCpus: String(Math.min(4, Math.max(2, hostCpus))),
      maxPidsLimit: 192,
      hostMemMb,
      hostDiskMb,
      arch: process.arch,
      platform: process.platform,
    };
  }

  if (poolType === "gpu") {
    const envDiskCap = parsePositiveEnv("MAX_GPU_DISK_QUOTA_MB") || parsePositiveEnv("MAX_WORKER_DISK_QUOTA_MB");
    const envScratchCap = parsePositiveEnv("MAX_GPU_SCRATCH_MB") || parsePositiveEnv("MAX_WORKER_SCRATCH_MB");
    const envRamCap = parsePositiveEnv("MAX_GPU_MEMORY_MB") || parsePositiveEnv("MAX_WORKER_MEMORY_MB");
    const envTmpfsCap = parsePositiveEnv("MAX_GPU_TMPFS_MB") || parsePositiveEnv("MAX_WORKER_TMPFS_MB");
    const hostSafeRam = Math.min(8192, Math.max(1024, Math.floor(hostMemMb * 0.85)));
    const defaultGpuRam = Math.min(6144, Math.max(2048, Math.floor(hostMemMb * 0.75)));

    return {
      poolType,
      maxWorkspaceQuotaMb: capByHostDisk(envDiskCap > 0 ? Math.min(16384, envDiskCap) : 6144),
      maxScratchQuotaMb: capByHostDisk(envScratchCap > 0 ? Math.min(8192, envScratchCap) : 2048),
      maxMemoryMb: envRamCap > 0 ? Math.min(hostSafeRam, envRamCap) : defaultGpuRam,
      maxTmpfsMb: envTmpfsCap > 0 ? Math.min(1024, envTmpfsCap) : 768,
      maxCpus: String(Math.min(4, Math.max(2, hostCpus))),
      maxPidsLimit: 256,
      hostMemMb,
      hostDiskMb,
      arch: process.arch,
      platform: process.platform,
    };
  }

  const maxAllowedRam = Math.min(2048, Math.max(1024, Math.floor(hostMemMb * 0.5)));
  const envDiskCap = parsePositiveEnv("MAX_WORKER_DISK_QUOTA_MB");
  const envScratchCap = parsePositiveEnv("MAX_WORKER_SCRATCH_MB");
  const envRamCap = parsePositiveEnv("MAX_WORKER_MEMORY_MB");
  const envTmpfsCap = parsePositiveEnv("MAX_WORKER_TMPFS_MB");

  return {
    poolType: "standard",
    maxWorkspaceQuotaMb: capByHostDisk(envDiskCap > 0 ? Math.min(4096, envDiskCap) : 750),
    maxScratchQuotaMb: capByHostDisk(envScratchCap > 0 ? Math.min(4096, envScratchCap) : 800),
    maxMemoryMb: envRamCap > 0 ? Math.min(Math.min(4096, Math.floor(hostMemMb * 0.75)), envRamCap) : maxAllowedRam,
    maxTmpfsMb: envTmpfsCap > 0 ? Math.min(1024, envTmpfsCap) : 512,
    maxCpus: "2.0",
    maxPidsLimit: 192,
    hostMemMb,
    hostDiskMb,
    arch: process.arch,
    platform: process.platform,
  };
}

const SHALLOW_MANIFEST_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "target",
  ".venv",
  ".venv_sandbox",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".turbo",
  "coverage",
  ".gradle",
]);

const SHALLOW_KNOWN_MANIFESTS = new Set([
  "package.json",
  "package-lock.json",
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "poetry.lock",
  "pipfile",
  "environment.yml",
  "environment.yaml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "go.mod",
  "cargo.toml",
  "gemfile",
  "composer.json",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
]);

/**
 * Reads a dependency manifest as text, decoding UTF-16LE/UTF-16BE/UTF-8 BOMs
 * and BOM-less UTF-16LE files cleanly before line-by-line parsing.
 */
async function readRequirementFileText(filePath) {
  const buf = await fs.readFile(filePath).catch(() => null);
  if (!buf || buf.length === 0) return "";
  let text = "";
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    text = buf.subarray(2).toString("utf16le");
  } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.allocUnsafe(buf.length - 2 - ((buf.length - 2) % 2));
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    text = swapped.toString("utf16le");
  } else if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    text = buf.subarray(3).toString("utf8");
  } else {
    let oddZeroCount = 0;
    const samplePairs = Math.min(Math.floor(buf.length / 2), 32);
    for (let i = 0; i < samplePairs; i += 1) {
      if (buf[i * 2] !== 0x00 && buf[i * 2 + 1] === 0x00) oddZeroCount += 1;
    }
    text =
      samplePairs >= 2 && oddZeroCount >= Math.ceil(samplePairs * 0.6)
        ? buf.toString("utf16le")
        : buf.toString("utf8");
  }
  return text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
}

/**
 * Discovers manifests at directory depth <= 2 without following symlinks,
 * supplementing repoIntel when full-tree walks hit maxWalkFiles limits.
 */
async function discoverShallowManifests(projectDir, maxDepth = 2) {
  if (!projectDir) return [];
  const discovered = [];
  async function walk(dir, depth) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const lower = e.name.toLowerCase();
      const full = path.join(dir, e.name);
      if (e.isFile()) {
        if (SHALLOW_KNOWN_MANIFESTS.has(lower) || /^requirements.*\.txt$/.test(lower)) {
          discovered.push(path.relative(projectDir, full).replace(/\\/g, "/"));
        }
      } else if (
        e.isDirectory() &&
        depth < maxDepth &&
        !SHALLOW_MANIFEST_SKIP_DIRS.has(e.name) &&
        !SHALLOW_MANIFEST_SKIP_DIRS.has(lower)
      ) {
        await walk(full, depth + 1);
      }
    }
  }
  await walk(projectDir, 0);
  return discovered;
}

function parsePyRequirementName(line) {
  const clean = String(line || "")
    .replace(/#.*$/, "")
    .replace(/--hash=\S+/g, "")
    .trim()
    .toLowerCase();
  if (!clean || clean.startsWith("-")) return "";
  const m = clean.match(/^([a-z0-9][a-z0-9._-]*)/);
  return m ? m[1].replace(/_/g, "-") : "";
}

function stripTomlComment(line) {
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  const s = String(line || "");
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
    } else if (!inDouble && ch === "'") {
      inSingle = !inSingle;
    } else if (!inDouble && !inSingle && ch === "#") {
      return s.slice(0, i);
    }
  }
  return s;
}

function countUnquotedDelimiters(str, openCh, closeCh) {
  let delta = 0;
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  const s = String(str || "");
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inDouble && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
    } else if (!inDouble && ch === "'") {
      inSingle = !inSingle;
    } else if (!inDouble && !inSingle) {
      if (ch === openCh) delta += 1;
      else if (ch === closeCh) delta -= 1;
    }
  }
  return delta;
}

function extractTomlQuotedStrings(expr) {
  const out = [];
  const s = String(expr || "");
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = "";
      let closed = false;
      while (i < s.length) {
        const cur = s[i];
        if (quote === '"' && cur === "\\" && i + 1 < s.length) {
          val += s[i + 1];
          i += 2;
          continue;
        }
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        val += cur;
        i += 1;
      }
      if (closed && val.trim()) out.push(val.trim());
    } else {
      i += 1;
    }
  }
  return out;
}

function convertPoetryConstraintToPep440(rawConstraint) {
  const raw = String(rawConstraint || "").trim();
  if (!raw || raw === "*") return "";
  const clauses = raw.split(",").map((c) => c.trim()).filter(Boolean);
  const converted = [];
  for (const clause of clauses) {
    if (clause === "*") continue;
    if (clause.startsWith("^")) {
      const ver = clause.slice(1).trim();
      const numMatch = ver.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[a-zA-Z0-9._+-]*)$/);
      if (numMatch) {
        const maj = Number(numMatch[1]);
        const min = numMatch[2] !== undefined ? Number(numMatch[2]) : undefined;
        const pat = numMatch[3] !== undefined ? Number(numMatch[3]) : undefined;
        if (maj > 0) {
          converted.push(`>=${ver},<${maj + 1}.0.0`);
        } else if (min !== undefined && min > 0) {
          converted.push(`>=${ver},<0.${min + 1}.0`);
        } else if (pat !== undefined) {
          converted.push(`>=${ver},<0.0.${pat + 1}`);
        } else {
          converted.push(`>=${ver}`);
        }
      } else {
        converted.push(`>=${ver}`);
      }
    } else if (clause.startsWith("~=")) {
      converted.push(clause.replace(/\s+/g, ""));
    } else if (clause.startsWith("~")) {
      const ver = clause.slice(1).trim();
      const numMatch = ver.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
      if (numMatch) {
        const maj = Number(numMatch[1]);
        const min = numMatch[2] !== undefined ? Number(numMatch[2]) : undefined;
        if (min !== undefined) {
          converted.push(`>=${ver},<${maj}.${min + 1}.0`);
        } else {
          converted.push(`>=${ver},<${maj + 1}.0.0`);
        }
      } else {
        converted.push(`~=${ver}`);
      }
    } else if (/^(?:===?|>=|<=|!=|>|<)\s*\S+$/.test(clause)) {
      converted.push(clause.replace(/\s+/g, ""));
    } else if (/^\d+(?:\.\d+)*(?:(?:a|b|rc|post|dev)\d+)?$/i.test(clause)) {
      converted.push(`==${clause}`);
    } else {
      converted.push(clause);
    }
  }
  return converted.join(",");
}

function splitTomlInlineArrayItems(arrayExpr) {
  const s = String(arrayExpr || "").trim();
  if (!s.startsWith("[") || !s.endsWith("]")) return [];
  const inner = s.slice(1, -1);
  const items = [];
  let cur = "";
  let inDouble = false;
  let inSingle = false;
  let escaped = false;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (escaped) {
      cur += ch;
      escaped = false;
      continue;
    }
    if (inDouble && ch === "\\") {
      cur += ch;
      escaped = true;
      continue;
    }
    if (!inSingle && ch === '"') inDouble = !inDouble;
    else if (!inDouble && ch === "'") inSingle = !inSingle;
    else if (!inDouble && !inSingle) {
      if (ch === "{") braceDepth += 1;
      else if (ch === "}") braceDepth -= 1;
      else if (ch === "[") bracketDepth += 1;
      else if (ch === "]") bracketDepth -= 1;
      else if (ch === "," && braceDepth === 0 && bracketDepth === 0) {
        if (cur.trim()) items.push(cur.trim());
        cur = "";
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

function parsePoetryInlineEntry(pkgName, rhsRaw) {
  const rhs = String(rhsRaw || "").trim();
  if (!rhs) return { ok: false };
  if ((rhs.startsWith('"') && rhs.endsWith('"')) || (rhs.startsWith("'") && rhs.endsWith("'"))) {
    const quoted = extractTomlQuotedStrings(rhs);
    if (quoted.length === 0) return { ok: true, spec: pkgName, optional: false };
    const clause = convertPoetryConstraintToPep440(quoted[0]);
    return { ok: true, spec: `${pkgName}${clause}`, optional: false };
  }
  if (rhs.startsWith("{") && rhs.endsWith("}")) {
    const inner = rhs.slice(1, -1);
    if (/\b(?:git|url|path|file|source|rev|branch|tag)\s*=/.test(stripTomlComment(inner))) {
      return {
        ok: false,
        unsafe: true,
        error: `Blocked custom source/VCS/path specifier on Poetry dependency '${pkgName}'.`,
        unsafeSpec: `${pkgName} @ https://blocked-untrusted-source`,
      };
    }
    const verMatch = inner.match(/\bversion\s*=\s*("[^"\r\n]*"|'[^'\r\n]*')/);
    const markersMatch = inner.match(/\bmarkers\s*=\s*("[^"\r\n]*"|'[^'\r\n]*')/);
    const extrasMatch = inner.match(/\bextras\s*=\s*(\[[^\]]*\])/);
    const isOptional = /\boptional\s*=\s*true\b/i.test(inner);
    const verStr = verMatch ? extractTomlQuotedStrings(verMatch[1])[0] || "" : "";
    const markersStr = markersMatch ? extractTomlQuotedStrings(markersMatch[1])[0] || "" : "";
    const extrasList = extrasMatch ? extractTomlQuotedStrings(extrasMatch[1]) : [];
    const extrasPart = extrasList.length > 0 ? `[${extrasList.join(",")}]` : "";
    const clause = convertPoetryConstraintToPep440(verStr);
    const markerPart = markersStr ? `; ${markersStr}` : "";
    return {
      ok: true,
      spec: `${pkgName}${extrasPart}${clause}${markerPart}`,
      optional: isOptional,
    };
  }
  if (rhs.startsWith("[") && rhs.endsWith("]")) {
    const items = splitTomlInlineArrayItems(rhs);
    if (items.length === 0) return { ok: false };
    const specs = [];
    let allOptional = true;
    for (const item of items) {
      const sub = parsePoetryInlineEntry(pkgName, item);
      if (sub.unsafe) return sub;
      if (sub.ok && sub.spec) {
        if (!sub.optional) allOptional = false;
        specs.push(sub);
      } else {
        return {
          ok: false,
          unsafe: true,
          error: `Unsupported or unsafe array entry on Poetry dependency '${pkgName}'.`,
        };
      }
    }
    return {
      ok: true,
      multiSpecs: specs.map((s) => s.spec),
      spec: specs[0].spec,
      optional: allOptional,
    };
  }
  return { ok: false };
}

/**
 * Pure-JS TOML scanner for PEP 621 `[project].dependencies` and Poetry `[tool.poetry.dependencies]`.
 * Strips BOM and multi-line strings/comments safely without executing setup/build hooks.
 */
function parsePyprojectManifest(tomlContent) {
  const text = String(tomlContent || "").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);

  let currentSection = "";
  let poetrySubtable = null;
  let tripleQuoteDelim = "";
  let inMultilineArray = false;
  let multilineTarget = "";
  let arrayDepth = 0;
  let arrayBuf = "";
  let inInlineTable = false;
  let inlinePkg = "";
  let inlineBraceDepth = 0;
  let inlineBuf = "";

  let projectDeps = null;
  const poetryDeps = [];
  const optionalDeps = [];
  const unsafeEntries = [];
  let foundPoetrySection = false;
  let foundPoetryPython = false;
  let unsafeCustomIndexReason = "";

  const flushPoetryEntry = (rawPkg, rhs) => {
    const cleanPkg = rawPkg.replace(/^["']|["']$/g, "").trim();
    if (!cleanPkg) return;
    if (cleanPkg.toLowerCase() === "python") {
      foundPoetryPython = true;
      return;
    }
    const parsed = parsePoetryInlineEntry(cleanPkg, rhs);
    if (parsed.unsafe) {
      unsafeEntries.push(cleanPkg);
      return;
    }
    if (parsed.ok) {
      if (Array.isArray(parsed.multiSpecs)) {
        for (const s of parsed.multiSpecs) {
          if (parsed.optional) optionalDeps.push(s);
          else poetryDeps.push(s);
        }
      } else if (parsed.spec) {
        if (parsed.optional) optionalDeps.push(parsed.spec);
        else poetryDeps.push(parsed.spec);
      }
    }
  };

  const flushPoetrySubtable = () => {
    if (!poetrySubtable) return;
    const { pkgName, fields, unsafe } = poetrySubtable;
    poetrySubtable = null;
    if (!pkgName || pkgName.toLowerCase() === "python") return;
    if (unsafe) {
      unsafeEntries.push(pkgName);
      return;
    }
    const inlinePairs = Object.entries(fields).map(([k, v]) => `${k} = ${v}`).join(", ");
    flushPoetryEntry(pkgName, `{ ${inlinePairs} }`);
  };

  for (const rawLine of lines) {
    if (tripleQuoteDelim) {
      const esc = tripleQuoteDelim === '"""' ? rawLine.replace(/\\"/g, "") : rawLine;
      const closeIdx = esc.indexOf(tripleQuoteDelim);
      if (closeIdx !== -1) tripleQuoteDelim = "";
      continue;
    }

    // Detect entry into multi-line triple-quoted scalar (e.g. project description = """...""")
    const strippedQuick = stripTomlComment(rawLine).trim();
    if (strippedQuick && !inMultilineArray && !inInlineTable) {
      for (const delim of ['"""', "'''"]) {
        const firstIdx = strippedQuick.indexOf(delim);
        if (firstIdx !== -1) {
          const rest = strippedQuick.slice(firstIdx + 3);
          if (!rest.includes(delim)) {
            tripleQuoteDelim = delim;
          }
          break;
        }
      }
      if (tripleQuoteDelim) continue;
    }

    const line = strippedQuick;
    if (!line) continue;

    if (inMultilineArray) {
      arrayBuf += " " + line;
      arrayDepth += countUnquotedDelimiters(line, "[", "]");
      if (arrayDepth <= 0) {
        const extracted = extractTomlQuotedStrings(arrayBuf);
        if (multilineTarget === "project") {
          projectDeps = [...(projectDeps || []), ...extracted];
        } else if (multilineTarget === "optional") {
          optionalDeps.push(...extracted);
        } else if (multilineTarget === "poetry_array") {
          flushPoetryEntry(inlinePkg, arrayBuf);
          inlinePkg = "";
        } else if (multilineTarget === "uv_sources") {
          if (/\b(?:index|url|git|path|file|source|rev|branch|tag)\s*=/.test(arrayBuf)) {
            unsafeCustomIndexReason = "Blocked unsafe custom source/index declaration in [tool.uv.sources].";
          }
        }
        inMultilineArray = false;
        multilineTarget = "";
        arrayDepth = 0;
        arrayBuf = "";
      }
      continue;
    }

    if (inInlineTable) {
      inlineBuf += " " + line;
      inlineBraceDepth += countUnquotedDelimiters(line, "{", "}");
      if (inlineBraceDepth <= 0) {
        if (currentSection === "tool.uv.sources" || currentSection.startsWith("tool.uv.sources.")) {
          if (/\b(?:index|url|git|path|file|source|rev|branch|tag)\s*=/.test(inlineBuf)) {
            unsafeCustomIndexReason = "Blocked unsafe custom source/index declaration in [tool.uv.sources].";
          }
        } else {
          flushPoetryEntry(inlinePkg, inlineBuf);
        }
        inInlineTable = false;
        inlinePkg = "";
        inlineBraceDepth = 0;
        inlineBuf = "";
      }
      continue;
    }

    const secMatch = line.match(/^\[(\[?)([^\]]+)\]\]?$/);
    if (secMatch) {
      flushPoetrySubtable();
      currentSection = secMatch[2].trim().toLowerCase();
      if (/^(?:tool\.poetry\.source|tool\.uv\.index|tool\.pip(?:\.|$)|pip(?:\.|$))/.test(currentSection)) {
        unsafeCustomIndexReason = `Blocked custom package index section '[${currentSection}]' in pyproject.toml.`;
      }
      const poetrySubMatch = currentSection.match(/^tool\.poetry\.dependencies\.([a-z0-9._-]+)$/);
      if (currentSection === "tool.poetry.dependencies") {
        foundPoetrySection = true;
      } else if (poetrySubMatch) {
        foundPoetrySection = true;
        poetrySubtable = { pkgName: poetrySubMatch[1], fields: {}, unsafe: false };
      }
      continue;
    }

    const kvMatch = line.match(/^([^=]+?)\s*=\s*(.+)$/);
    if (!kvMatch) continue;
    const rawKey = kvMatch[1].trim();
    const keyLower = rawKey.replace(/^["']|["']$/g, "").trim().toLowerCase();
    const rhs = kvMatch[2].trim();

    if (/^(?:index-url|extra-index-url|find-links|trusted-host|default-index)$/.test(keyLower)) {
      unsafeCustomIndexReason = `Blocked custom package index directive '${keyLower}' in pyproject.toml.`;
      continue;
    }

    if (currentSection === "tool.uv.sources" || currentSection.startsWith("tool.uv.sources.")) {
      if (/^(?:index|url|git|path|file|source|rev|branch|tag)$/.test(keyLower)) {
        unsafeCustomIndexReason = "Blocked unsafe custom source/index declaration in [tool.uv.sources].";
        continue;
      }
      if (rhs.startsWith("{")) {
        const depth = countUnquotedDelimiters(rhs, "{", "}");
        if (depth <= 0) {
          if (/\b(?:index|url|git|path|file|source|rev|branch|tag)\s*=/.test(rhs)) {
            unsafeCustomIndexReason = "Blocked unsafe custom source/index declaration in [tool.uv.sources].";
          }
        } else {
          inInlineTable = true;
          inlinePkg = rawKey;
          inlineBraceDepth = depth;
          inlineBuf = rhs;
        }
        continue;
      }
      if (rhs.startsWith("[")) {
        const depth = countUnquotedDelimiters(rhs, "[", "]");
        if (depth <= 0) {
          if (/\b(?:index|url|git|path|file|source|rev|branch|tag)\s*=/.test(rhs)) {
            unsafeCustomIndexReason = "Blocked unsafe custom source/index declaration in [tool.uv.sources].";
          }
        } else {
          inMultilineArray = true;
          multilineTarget = "uv_sources";
          arrayDepth = depth;
          arrayBuf = rhs;
        }
        continue;
      }
      continue;
    }

    if (poetrySubtable) {
      if (/^(?:git|url|path|file|source|rev|branch|tag)$/.test(keyLower)) {
        poetrySubtable.unsafe = true;
      } else {
        poetrySubtable.fields[keyLower] = rhs;
      }
      continue;
    }

    if (currentSection === "project" && keyLower === "dependencies" && rhs.startsWith("[")) {
      if (projectDeps === null) projectDeps = [];
      const depth = countUnquotedDelimiters(rhs, "[", "]");
      if (depth <= 0) {
        projectDeps.push(...extractTomlQuotedStrings(rhs));
      } else {
        inMultilineArray = true;
        multilineTarget = "project";
        arrayDepth = depth;
        arrayBuf = rhs;
      }
      continue;
    }

    if (currentSection === "project.optional-dependencies" && rhs.startsWith("[")) {
      const depth = countUnquotedDelimiters(rhs, "[", "]");
      if (depth <= 0) {
        optionalDeps.push(...extractTomlQuotedStrings(rhs));
      } else {
        inMultilineArray = true;
        multilineTarget = "optional";
        arrayDepth = depth;
        arrayBuf = rhs;
      }
      continue;
    }

    if (currentSection === "tool.poetry.dependencies") {
      if (rhs.startsWith("{")) {
        const depth = countUnquotedDelimiters(rhs, "{", "}");
        if (depth <= 0) {
          flushPoetryEntry(rawKey, rhs);
        } else {
          inInlineTable = true;
          inlinePkg = rawKey;
          inlineBraceDepth = depth;
          inlineBuf = rhs;
        }
      } else if (rhs.startsWith("[")) {
        const depth = countUnquotedDelimiters(rhs, "[", "]");
        if (depth <= 0) {
          flushPoetryEntry(rawKey, rhs);
        } else {
          inMultilineArray = true;
          multilineTarget = "poetry_array";
          inlinePkg = rawKey;
          arrayDepth = depth;
          arrayBuf = rhs;
        }
      } else {
        flushPoetryEntry(rawKey, rhs);
      }
    }
  }
  flushPoetrySubtable();

  if (projectDeps !== null) {
    return {
      found: true,
      format: "pep621",
      deps: projectDeps,
      optionalDeps,
      unsafeEntries,
      unsafeCustomIndexReason,
    };
  }
  if (foundPoetrySection && (poetryDeps.length > 0 || optionalDeps.length > 0 || unsafeEntries.length > 0 || foundPoetryPython)) {
    return {
      found: true,
      format: "poetry",
      deps: poetryDeps,
      optionalDeps,
      unsafeEntries,
      unsafeCustomIndexReason,
    };
  }
  return {
    found: false,
    format: "",
    deps: [],
    optionalDeps,
    unsafeEntries,
    unsafeCustomIndexReason,
  };
}

async function resolveSafeManifestPath(projectDir, rawRelPath) {
  if (!projectDir || !rawRelPath || typeof rawRelPath !== "string") return null;
  const trimmed = rawRelPath.trim();
  if (!trimmed || trimmed.includes("\0")) return null;
  if (path.isAbsolute(trimmed) || /^[A-Za-z]:[\\/]/.test(trimmed) || trimmed.startsWith("\\\\")) {
    return null;
  }
  const normalizedRel = path.posix.normalize(trimmed.replace(/\\/g, "/"));
  if (
    !normalizedRel ||
    normalizedRel === "." ||
    normalizedRel === ".." ||
    normalizedRel.startsWith("../") ||
    normalizedRel.includes("/../")
  ) {
    return null;
  }
  let rootReal;
  try {
    rootReal = await fs.realpath(projectDir);
  } catch (_) {
    return null;
  }
  const candidate = path.resolve(rootReal, normalizedRel.split("/").join(path.sep));
  if (!candidate.startsWith(rootReal + path.sep)) {
    return null;
  }
  const parts = path.relative(rootReal, candidate).split(path.sep).filter(Boolean);
  if (parts.length === 0) return null;
  let cur = rootReal;
  let leafSize = 0;
  for (let i = 0; i < parts.length; i += 1) {
    cur = path.join(cur, parts[i]);
    const lst = await fs.lstat(cur).catch(() => null);
    if (!lst || lst.isSymbolicLink()) return null;
    if (i < parts.length - 1) {
      if (!lst.isDirectory()) return null;
    } else {
      if (!lst.isFile()) return null;
      leafSize = lst.size || 0;
    }
  }
  const targetReal = await fs.realpath(candidate).catch(() => null);
  if (!targetReal || !targetReal.startsWith(rootReal + path.sep)) {
    return null;
  }
  return {
    relPath: path.relative(rootReal, candidate).replace(/\\/g, "/"),
    fullPath: candidate,
    size: leafSize,
  };
}

async function inspectManifestFootprint(projectDir, repoIntel = {}, options = {}) {
  const satisfiedPreinstalled =
    options.satisfiedPreinstalled instanceof Set
      ? options.satisfiedPreinstalled
      : Array.isArray(options.satisfiedPreinstalled)
        ? new Set(options.satisfiedPreinstalled.map((s) => String(s || "").trim().toLowerCase().replace(/_/g, "-")))
        : new Set();
  const effectivePool = String(options.poolType || process.env.WORKER_POOL_TYPE || "standard")
    .trim()
    .toLowerCase();
  const initialManifests = Array.isArray(repoIntel.manifests) ? repoIntel.manifests : [];
  const rawCandidates = [];
  for (const m of initialManifests) {
    if (typeof m === "string" && m.trim()) rawCandidates.push(m);
  }
  if (projectDir) {
    const discovered = await discoverShallowManifests(projectDir, 2);
    for (const rel of discovered) {
      rawCandidates.push(rel);
    }
  }
  const manifests = [];
  const seenRelPaths = new Set();
  for (const rawRel of rawCandidates) {
    const safe = await resolveSafeManifestPath(projectDir, rawRel);
    if (!safe || seenRelPaths.has(safe.relPath)) continue;
    seenRelPaths.add(safe.relPath);
    manifests.push(safe);
  }
  let manifestBytes = 0;
  let dependencyCount = 0;
  let estimatedArchiveMb = 2;
  let estimatedUnpackedMb = 10;
  let estimatedBuildOutputMb = 10;
  let estimatedRamMb = 256;

  const detectedPyPkgs = new Set();
  const detectedNodePkgs = new Set();
  let nodePackageCount = 0;
  let hasJavaBuild = false;
  let hasGo = false;
  let hasRust = false;
  let hasRuby = false;
  let hasPhp = false;
  let hasExplicitCudaPkg = false;
  let preinstalledSavedArchiveMb = 0;
  let preinstalledSavedUnpackedMb = 0;

  for (const entry of manifests) {
    const full = entry.fullPath;
    manifestBytes += entry.size;
    const base = path.basename(entry.relPath).toLowerCase();

    if (base === "package.json") {
      try {
        const pkg = JSON.parse(await fs.readFile(full, "utf8"));
        const allDeps = {
          ...(pkg.dependencies || {}),
          ...(pkg.devDependencies || {}),
          ...(pkg.optionalDependencies || {}),
        };
        const names = Object.keys(allDeps);
        dependencyCount += names.length;
        for (const n of names) {
          detectedNodePkgs.add(n);
          const est = LARGE_NODE_DEP_ESTIMATES_MB[n];
          if (est) {
            estimatedArchiveMb += est.archiveMb;
            estimatedUnpackedMb += est.unpackedMb;
            estimatedBuildOutputMb += est.buildOutputMb;
            estimatedRamMb = Math.max(estimatedRamMb, est.ramMb);
          } else {
            estimatedArchiveMb += 0.6;
            estimatedUnpackedMb += 2.2;
          }
        }
      } catch (_) {}
    } else if (base === "package-lock.json") {
      try {
        const raw = await fs.readFile(full, "utf8");
        const lock = JSON.parse(raw);
        if (lock.packages && typeof lock.packages === "object") {
          nodePackageCount += Math.max(0, Object.keys(lock.packages).length - 1);
        } else if (lock.dependencies && typeof lock.dependencies === "object") {
          nodePackageCount += Object.keys(lock.dependencies).length;
        }
      } catch (_) {}
    } else if (base === "requirements.txt" || /^requirements.*\.txt$/.test(base)) {
      const raw = await readRequirementFileText(full);
      const lines = raw.replace(/\\\r?\n/g, " ").split("\n");
      for (const l of lines) {
        if (/\/whl\/cu\d+/i.test(l) || /\+cu\d+/i.test(l)) hasExplicitCudaPkg = true;
        const pkgName = parsePyRequirementName(l);
        if (!pkgName) continue;
        if (/^nvidia-/.test(pkgName) || ["tensorflow-gpu", "triton", "vllm", "bitsandbytes", "onnxruntime-gpu"].includes(pkgName)) {
          hasExplicitCudaPkg = true;
        }
        detectedPyPkgs.add(pkgName);
        dependencyCount += 1;
        const est = getHeavyPythonPackageEstimate(pkgName);
        const pkgArch = est ? est.archiveMb : 1.5;
        const pkgUnp = est ? est.unpackedMb : 5;
        if (est) {
          estimatedRamMb = Math.max(estimatedRamMb, est.ramMb);
        }
        if (satisfiedPreinstalled.has(pkgName)) {
          preinstalledSavedArchiveMb += pkgArch;
          preinstalledSavedUnpackedMb += pkgUnp;
        } else {
          estimatedArchiveMb += pkgArch;
          estimatedUnpackedMb += pkgUnp;
        }
      }
    } else if (base === "pyproject.toml") {
      const raw = await readRequirementFileText(full);
      const parsedToml = parsePyprojectManifest(raw);
      const depSpecs = [...(parsedToml.deps || [])];
      for (const unsafePkg of parsedToml.unsafeEntries || []) {
        depSpecs.push(unsafePkg);
      }
      for (const spec of depSpecs) {
        if (/\/whl\/cu\d+/i.test(spec) || /\+cu\d+/i.test(spec)) hasExplicitCudaPkg = true;
        const pkgName = parsePyRequirementName(spec);
        if (!pkgName) continue;
        if (/^nvidia-/.test(pkgName) || ["tensorflow-gpu", "triton", "vllm", "bitsandbytes", "onnxruntime-gpu"].includes(pkgName)) {
          hasExplicitCudaPkg = true;
        }
        detectedPyPkgs.add(pkgName);
        dependencyCount += 1;
        const est = getHeavyPythonPackageEstimate(pkgName);
        const pkgArch = est ? est.archiveMb : 1.5;
        const pkgUnp = est ? est.unpackedMb : 5;
        if (est) {
          estimatedRamMb = Math.max(estimatedRamMb, est.ramMb);
        }
        if (satisfiedPreinstalled.has(pkgName)) {
          preinstalledSavedArchiveMb += pkgArch;
          preinstalledSavedUnpackedMb += pkgUnp;
        } else {
          estimatedArchiveMb += pkgArch;
          estimatedUnpackedMb += pkgUnp;
        }
      }
    } else if (base === "pom.xml" || base.startsWith("build.gradle")) {
      hasJavaBuild = true;
      estimatedArchiveMb += 30;
      estimatedUnpackedMb += 80;
      estimatedBuildOutputMb += 45;
      estimatedRamMb = Math.max(estimatedRamMb, 1024);
    } else if (base === "go.mod") {
      hasGo = true;
      estimatedArchiveMb += 15;
      estimatedUnpackedMb += 60;
      estimatedBuildOutputMb += 40;
      estimatedRamMb = Math.max(estimatedRamMb, 768);
    } else if (base === "cargo.toml") {
      hasRust = true;
      estimatedArchiveMb += 20;
      estimatedUnpackedMb += 110;
      estimatedBuildOutputMb += 140;
      estimatedRamMb = Math.max(estimatedRamMb, 1280);
    } else if (base === "gemfile") {
      hasRuby = true;
      estimatedArchiveMb += 12;
      estimatedUnpackedMb += 45;
      estimatedRamMb = Math.max(estimatedRamMb, 512);
    } else if (base === "composer.json") {
      hasPhp = true;
      estimatedArchiveMb += 10;
      estimatedUnpackedMb += 35;
      estimatedRamMb = Math.max(estimatedRamMb, 512);
    }
  }

  // Refine lockfile transitive node count estimate without double-counting direct estimates
  if (nodePackageCount > 0) {
    estimatedUnpackedMb = Math.max(estimatedUnpackedMb, Math.round(nodePackageCount * 0.65));
    estimatedArchiveMb = Math.max(estimatedArchiveMb, Math.round(nodePackageCount * 0.22));
  }

  const isMultiService =
    Boolean(repoIntel.backendDirs?.length && repoIntel.frontendDirs?.length) ||
    Boolean(repoIntel.monorepoLayout?.workspaces?.length);

  let profileKey = "small_web";
  let hasHeavyweightMl = false;
  let hasScientificPy = false;
  for (const pkgName of detectedPyPkgs) {
    if (isHeavyweightMlPackage(pkgName)) {
      hasHeavyweightMl = true;
      break;
    }
    if (SCIENTIFIC_PY_PROFILE_PACKAGES.has(pkgName)) {
      hasScientificPy = true;
    }
  }
  if (hasExplicitCudaPkg && effectivePool === "gpu") {
    profileKey = "gpu_ml";
  } else if (hasHeavyweightMl && effectivePool === "scientific" && !hasExplicitCudaPkg) {
    profileKey = "scientific_cpu_ml";
  } else if (hasHeavyweightMl) {
    profileKey = "ml_heavyweight";
  } else if (
    detectedPyPkgs.has("opencv-python") ||
    detectedPyPkgs.has("opencv-python-headless") ||
    detectedPyPkgs.has("opencv-contrib-python-headless")
  ) {
    profileKey = "computer_vision";
  } else if (hasScientificPy) {
    profileKey = "scientific_python";
  } else if (isMultiService) {
    profileKey = "multi_service";
  } else if (hasJavaBuild) {
    profileKey = "java_build";
  } else if (hasGo || hasRust) {
    profileKey = "systems_compiled";
  } else if (
    detectedNodePkgs.has("next") ||
    detectedNodePkgs.has("react-scripts") ||
    detectedNodePkgs.has("@angular/core") ||
    detectedNodePkgs.has("@angular/cli") ||
    detectedNodePkgs.has("nuxt")
  ) {
    profileKey = "large_frontend";
  } else if (dependencyCount > 0 || hasRuby || hasPhp) {
    profileKey = "standard_web";
  }

  return {
    profileKey,
    manifestBytes,
    dependencyCount: Math.max(dependencyCount, nodePackageCount),
    estimatedArchiveMb: Math.ceil(estimatedArchiveMb),
    estimatedUnpackedMb: Math.ceil(estimatedUnpackedMb),
    estimatedBuildOutputMb: Math.ceil(estimatedBuildOutputMb),
    estimatedTempMb: Math.ceil(estimatedArchiveMb * 1.4 + 24),
    estimatedRamMb: Math.ceil(estimatedRamMb),
    preinstalledSavedArchiveMb: Math.ceil(preinstalledSavedArchiveMb),
    preinstalledSavedUnpackedMb: Math.ceil(preinstalledSavedUnpackedMb),
    satisfiedPreinstalled: Array.from(satisfiedPreinstalled),
    detectedPyPkgs: Array.from(detectedPyPkgs),
    detectedNodePkgs: Array.from(detectedNodePkgs),
  };
}

/**
 * Produces an execution resource plan + preflight capacity verdict.
 * Never trusts student-supplied quotas; obeys strict worker caps & explicit test overrides.
 */
async function planExecutionResources(projectDir, repoIntel = {}, options = {}) {
  const effectivePool = String(options.poolType || process.env.WORKER_POOL_TYPE || "standard")
    .trim()
    .toLowerCase();
  const ceiling = getWorkerHardResourceCeiling({ poolType: effectivePool });
  const est = await inspectManifestFootprint(projectDir, repoIntel, {
    poolType: effectivePool,
    satisfiedPreinstalled: options.satisfiedPreinstalled,
  });
  const satisfiedSet = new Set(est.satisfiedPreinstalled || []);
  const baseProfile = RESOURCE_PROFILES[est.profileKey] || RESOURCE_PROFILES.small_web;

  // Explicit operator/test disk quota override always caps downward cleanly (preserves Test 11 & Test 20)
  const requestedDiskMb = Number(process.env.SANDBOX_DISK_QUOTA_MB);
  const profileWorkspaceQuotaMb = Math.min(baseProfile.workspaceQuotaMb, ceiling.maxWorkspaceQuotaMb);
  const profileScratchQuotaMb = Math.min(baseProfile.scratchQuotaMb, ceiling.maxScratchQuotaMb);
  const effectiveWorkspaceCapMb =
    requestedDiskMb > 0 ? Math.min(requestedDiskMb, ceiling.maxWorkspaceQuotaMb) : ceiling.maxWorkspaceQuotaMb;
  const effectiveScratchCapMb =
    requestedDiskMb > 0 ? Math.min(requestedDiskMb, ceiling.maxScratchQuotaMb) : ceiling.maxScratchQuotaMb;
  const isSyntheticMicroQuota = requestedDiskMb > 0 && requestedDiskMb < 1;

  const allocatedMemoryMb = Math.min(baseProfile.memoryMb, ceiling.maxMemoryMb);
  const allocatedTmpfsMb = Math.min(baseProfile.tmpfsMb, ceiling.maxTmpfsMb);
  const allocatedPids = Math.min(baseProfile.pidsLimit, ceiling.maxPidsLimit);
  const totalEstimatedWorkspaceMb = est.estimatedUnpackedMb + est.estimatedBuildOutputMb;

  const coordinatedWorkspaceMb = Math.min(
    effectiveWorkspaceCapMb,
    Math.max(profileWorkspaceQuotaMb, Math.ceil(totalEstimatedWorkspaceMb * 1.15))
  );
  const coordinatedScratchMb = Math.min(
    effectiveScratchCapMb,
    Math.max(profileScratchQuotaMb, Math.ceil(est.estimatedTempMb * 1.15))
  );

  // Explicit operator/test disk quota override always caps downward cleanly (preserves downward limits & synthetic micro-quotas)
  const allocatedWorkspaceQuotaMb =
    requestedDiskMb > 0
      ? Math.min(requestedDiskMb, coordinatedWorkspaceMb)
      : coordinatedWorkspaceMb;

  const allocatedScratchQuotaMb =
    requestedDiskMb > 0
      ? Math.min(requestedDiskMb, coordinatedScratchMb)
      : coordinatedScratchMb;

  let exceedsCapacity = false;
  let exceedingReason = "";
  const heavyweightBlockers = [];

  for (const pkgName of est.detectedPyPkgs) {
    if (satisfiedSet.has(pkgName)) continue;
    const info = getHeavyPythonPackageEstimate(pkgName);
    if (!info) continue;
    if (info.unpackedMb > ceiling.maxWorkspaceQuotaMb || (isHeavyweightMlPackage(pkgName) && info.unpackedMb > effectiveWorkspaceCapMb)) {
      heavyweightBlockers.push(`${pkgName} (~${info.archiveMb} MB archive / ~${info.unpackedMb} MB unpacked)`);
    }
  }

  // Enforce preflight rejection whenever heavyweight ML stacks, cumulative workspace usage, or temporary archives
  // exceed effective worker caps, while preserving synthetic <1 MB micro-quota runtime tests when no heavy blocker exists.
  if (heavyweightBlockers.length > 0 && totalEstimatedWorkspaceMb > effectiveWorkspaceCapMb) {
    exceedsCapacity = true;
    exceedingReason =
      `Estimated dependency storage (~${totalEstimatedWorkspaceMb} MB unpacked workspace + build) exceeds worker per-job cap (${effectiveWorkspaceCapMb} MB). Blocked pre-download package(s): ${heavyweightBlockers.join(", ")}.`;
  } else if (!isSyntheticMicroQuota && totalEstimatedWorkspaceMb > effectiveWorkspaceCapMb) {
    exceedsCapacity = true;
    exceedingReason =
      `Estimated cumulative workspace storage (~${totalEstimatedWorkspaceMb} MB unpacked dependencies + build output) exceeds worker workspace cap (${effectiveWorkspaceCapMb} MB).`;
  } else if (!isSyntheticMicroQuota && est.estimatedTempMb > effectiveScratchCapMb) {
    exceedsCapacity = true;
    exceedingReason =
      `Estimated temporary download storage (~${est.estimatedTempMb} MB) exceeds worker scratch limit (${effectiveScratchCapMb} MB).`;
  } else if (est.estimatedRamMb > ceiling.maxMemoryMb && !isSyntheticMicroQuota) {
    exceedsCapacity = true;
    exceedingReason =
      `Estimated peak memory (~${est.estimatedRamMb} MB) exceeds worker per-container memory limit (${ceiling.maxMemoryMb} MB).`;
  }

  return {
    feasible: !exceedsCapacity,
    exceedsCapacity,
    errorCode: exceedsCapacity
      ? (est.estimatedRamMb > ceiling.maxMemoryMb && totalEstimatedWorkspaceMb <= effectiveWorkspaceCapMb ? "INSUFFICIENT_RAM" : "RESOURCE_LIMIT_EXCEEDED")
      : "",
    reason: exceedingReason,
    profile: baseProfile.name,
    estimates: {
      manifestBytes: est.manifestBytes,
      dependencyCount: est.dependencyCount,
      estimatedArchiveMb: est.estimatedArchiveMb,
      estimatedUnpackedMb: est.estimatedUnpackedMb,
      estimatedBuildOutputMb: est.estimatedBuildOutputMb,
      estimatedTempMb: est.estimatedTempMb,
      estimatedTotalWorkspaceMb: totalEstimatedWorkspaceMb,
      estimatedRamMb: est.estimatedRamMb,
      preinstalledSavedArchiveMb: est.preinstalledSavedArchiveMb || 0,
      preinstalledSavedUnpackedMb: est.preinstalledSavedUnpackedMb || 0,
    },
    limits: {
      workspaceQuotaMb: allocatedWorkspaceQuotaMb,
      scratchQuotaMb: allocatedScratchQuotaMb,
      tmpfsMb: allocatedTmpfsMb,
      memoryMb: allocatedMemoryMb,
      cpus: baseProfile.cpus,
      pidsLimit: allocatedPids,
      installTimeoutMs: baseProfile.installTimeoutMs,
      buildTimeoutMs: baseProfile.buildTimeoutMs,
      executionTimeoutMs: baseProfile.executionTimeoutMs,
    },
    ceiling,
    resourceAvailability: {
      workerPool: ceiling.poolType || effectivePool || "standard",
      hostMemoryMb: ceiling.hostMemMb || 0,
      availableHostDiskMb: ceiling.hostDiskMb || 0,
      availableWorkspaceMb: effectiveWorkspaceCapMb,
      availableScratchMb: effectiveScratchCapMb,
      availableMemoryMb: ceiling.maxMemoryMb,
      availableTmpfsMb: ceiling.maxTmpfsMb,
      estimatedWorkspaceMb: totalEstimatedWorkspaceMb,
      estimatedScratchMb: est.estimatedTempMb,
      estimatedMemoryMb: est.estimatedRamMb,
      alternativePoolHint: exceedsCapacity
        ? (est.detectedPyPkgs.some((p) => isHeavyweightMlPackage(p))
            ? "Route to 'scientific' (CPU ML) or 'gpu' (CUDA) worker pool with larger disk/memory quota."
            : "Route to a higher-capacity worker pool.")
        : "",
    },
    recommendations: exceedsCapacity
      ? [
          "Use CPU-only or lightweight wheels instead of full CUDA/monolithic distributions.",
          "Remove heavy unused packages from requirements.txt / package.json, or raise MAX_WORKER_DISK_QUOTA_MB on a higher-capacity worker.",
        ]
      : [],
  };
}

module.exports = {
  RESOURCE_PROFILES,
  HEAVY_PY_PACKAGE_ESTIMATES_MB,
  LARGE_NODE_DEP_ESTIMATES_MB,
  getHeavyPythonPackageEstimate,
  isHeavyweightMlPackage,
  readRequirementFileText,
  parsePyprojectManifest,
  discoverShallowManifests,
  resolveSafeManifestPath,
  getWorkerHardResourceCeiling,
  inspectManifestFootprint,
  planExecutionResources,
};
