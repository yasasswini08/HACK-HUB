// =============================================
//   HackHub AI Backend — Pre-Dispatch Project Intelligence Classifier
// =============================================
// Read-only, deterministic manifest & snippet classifier executed on the backend
// BEFORE worker scheduling so GitHub repositories route accurately to `standard`,
// `scientific`, or `gpu` worker pools without executing any untrusted code.
// Strictly rejects path traversal, symlinks, malformed manifests, and bounds sizes.

const path = require("path");

const SCIENTIFIC_PACKAGES = new Set([
  "numpy", "scipy", "pandas", "sympy", "scikit-learn", "statsmodels", "numba", "llvmlite",
]);

const CV_PACKAGES = new Set([
  "opencv-python", "opencv-python-headless", "opencv-contrib-python", "opencv-contrib-python-headless",
  "pillow", "scikit-image", "imageio",
]);

const ML_PACKAGES = new Set([
  "torch", "torchvision", "torchaudio", "tensorflow", "tensorflow-cpu", "tensorflow-gpu",
  "keras", "jax", "jaxlib", "transformers", "diffusers", "xgboost", "lightgbm", "catboost",
  "spacy", "ultralytics", "bitsandbytes", "vllm", "onnxruntime", "onnxruntime-gpu", "triton",
]);

const GEOSPATIAL_PACKAGES = new Set([
  "geopandas", "shapely", "rasterio", "rioxarray", "pyproj", "fiona", "pyogrio",
  "cartopy", "folium", "geopy", "earthengine-api", "gdal", "geoalchemy2",
]);

const DATA_FORMAT_PACKAGES = new Set([
  "xarray", "netcdf4", "h5py", "h5netcdf", "zarr", "pygrib", "cfgrib",
]);

const REMOTE_SENSING_PACKAGES = new Set([
  "opendrift", "cdsapi", "copernicusmarine",
]);

const BACKEND_ORCHESTRATION_PACKAGES = new Set([
  "fastapi", "uvicorn", "flask", "django", "sqlalchemy", "geoalchemy2", "celery", "redis",
]);

const EXPLICIT_GPU_ONLY_PACKAGES = new Set([
  "tensorflow-gpu", "nvidia-cublas-cu12", "nvidia-cudnn-cu12", "nvidia-cuda-nvrtc-cu12",
  "nvidia-nccl-cu12", "triton", "bitsandbytes", "vllm", "onnxruntime-gpu", "cupy",
  "cupy-cuda11x", "cupy-cuda12x", "tensorrt",
]);

const HEAVY_SCIENTIFIC_PACKAGES = new Set([
  ...GEOSPATIAL_PACKAGES,
  ...DATA_FORMAT_PACKAGES,
  ...REMOTE_SENSING_PACKAGES,
  "torch", "torchvision", "torchaudio", "tensorflow", "tensorflow-cpu", "tensorflow-gpu",
  "keras", "jax", "jaxlib", "transformers", "diffusers", "ultralytics", "bitsandbytes", "vllm",
  "numba", "llvmlite", "scikit-image",
]);

const SYSTEM_LIBRARY_MAP = [
  { pkg: /^(?:geopandas|rasterio|rioxarray|fiona|pyogrio|gdal|cartopy|opendrift)$/i, libs: ["GDAL", "GEOS", "PROJ"] },
  { pkg: /^(?:shapely|pyproj)$/i, libs: ["GEOS", "PROJ"] },
  { pkg: /^(?:netcdf4|h5py|h5netcdf|xarray|opendrift|zarr)$/i, libs: ["HDF5", "NetCDF"] },
  { pkg: /^(?:scipy|scikit-learn|statsmodels|numba|opendrift)$/i, libs: ["OpenBLAS", "LAPACK", "GFortran"] },
  { pkg: /^opencv-python(?:-contrib)?$/i, libs: ["OpenGL"] },
];

const PYTHON_MANIFEST_NAMES = new Set([
  "requirements.txt", "requirements-dev.txt", "pyproject.toml", "poetry.lock",
  "pipfile", "environment.yml", "environment.yaml",
]);

const HEAVY_PY_PACKAGE_ESTIMATES_MB = Object.freeze({
  torch: { archiveMb: 910, unpackedMb: 2800, ramMb: 2048 },
  torchvision: { archiveMb: 12, unpackedMb: 45, ramMb: 512 },
  torchaudio: { archiveMb: 10, unpackedMb: 38, ramMb: 512 },
  triton: { archiveMb: 250, unpackedMb: 750, ramMb: 1536 },
  "nvidia-cublas-cu12": { archiveMb: 390, unpackedMb: 1150, ramMb: 1536 },
  "nvidia-cudnn-cu12": { archiveMb: 680, unpackedMb: 2000, ramMb: 1536 },
  "nvidia-cuda-nvrtc-cu12": { archiveMb: 85, unpackedMb: 260, ramMb: 1024 },
  "nvidia-nccl-cu12": { archiveMb: 195, unpackedMb: 580, ramMb: 1536 },
  tensorflow: { archiveMb: 290, unpackedMb: 920, ramMb: 1800 },
  "tensorflow-gpu": { archiveMb: 450, unpackedMb: 1400, ramMb: 2048 },
  "tensorflow-cpu": { archiveMb: 240, unpackedMb: 750, ramMb: 1500 },
  jaxlib: { archiveMb: 180, unpackedMb: 550, ramMb: 1500 },
  "opencv-python": { archiveMb: 45, unpackedMb: 130, ramMb: 768 },
  "opencv-python-headless": { archiveMb: 35, unpackedMb: 110, ramMb: 640 },
  scipy: { archiveMb: 33, unpackedMb: 115, ramMb: 768 },
  pandas: { archiveMb: 12, unpackedMb: 55, ramMb: 512 },
  numpy: { archiveMb: 15, unpackedMb: 55, ramMb: 512 },
  "scikit-learn": { archiveMb: 10, unpackedMb: 45, ramMb: 640 },
  geopandas: { archiveMb: 45, unpackedMb: 175, ramMb: 1024 },
  rasterio: { archiveMb: 35, unpackedMb: 130, ramMb: 1024 },
  xarray: { archiveMb: 3, unpackedMb: 12, ramMb: 512 },
  netcdf4: { archiveMb: 20, unpackedMb: 65, ramMb: 768 },
  h5py: { archiveMb: 24, unpackedMb: 75, ramMb: 768 },
  opendrift: { archiveMb: 65, unpackedMb: 260, ramMb: 1280 },
  ultralytics: { archiveMb: 915, unpackedMb: 2820, ramMb: 2048 },
});

function isSafeRepoRelativePath(relPath, maxDepth = 4) {
  const raw = String(relPath || "").trim();
  if (!raw || raw.length > 260 || raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) {
    return false;
  }
  const parts = raw.split("/").filter(Boolean);
  if (parts.length === 0 || parts.length > maxDepth + 1) return false;
  for (const seg of parts) {
    if (seg === "." || seg === "..") return false;
  }
  const normalized = path.posix.normalize(raw).replace(/^\/+/, "");
  if (normalized.startsWith("..") || normalized.includes("/../")) return false;
  return true;
}

function decodeManifestBuffer(buf) {
  if (!buf) return "";
  if (typeof buf === "string") return buf.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!Buffer.isBuffer(buf) || buf.length === 0) return "";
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

function normalizePyPkgName(spec) {
  const clean = String(spec || "").trim().replace(/^["']|["']$/g, "");
  if (!clean || clean.startsWith("#") || clean.startsWith("-")) return "";
  const noComment = clean.split(/\s+#/)[0].trim();
  const base = noComment.split(/[;=<>\[\]!~@\s]/)[0].trim().toLowerCase().replace(/_/g, "-");
  return /^[a-z0-9][a-z0-9._-]*$/.test(base) ? base : "";
}

function stripTomlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < line.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "#") return line.slice(0, i);
    }
  }
  return line;
}

function parsePyprojectManifest(rawToml = "") {
  const projectDeps = [];
  const poetryDeps = [];
  let section = "";
  let inDepsArray = false;

  for (const rawLine of String(rawToml || "").split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;
    const secMatch = line.match(/^\[+([^\]]+)\]+$/);
    if (secMatch) {
      section = secMatch[1].trim().toLowerCase();
      inDepsArray = false;
      continue;
    }
    if (section === "project") {
      if (!inDepsArray && /^dependencies\s*=\s*\[/.test(line)) {
        inDepsArray = true;
      }
      if (inDepsArray) {
        for (const m of line.matchAll(/"([^"]+)"|'([^']+)'/g)) {
          const val = (m[1] || m[2] || "").trim();
          if (val) projectDeps.push(val);
        }
        if (/\]/.test(line)) inDepsArray = false;
      }
    } else if (section === "tool.poetry.dependencies") {
      const m = line.match(/^([A-Za-z0-9._-]+)\s*=\s*(.+)$/);
      if (m && m[1].toLowerCase() !== "python") {
        poetryDeps.push(m[1]);
      }
    }
  }
  return { projectDeps, poetryDeps };
}

function parseInlineRequirementsLines(rawText = "") {
  const names = [];
  const rawSpecs = [];
  const cudaIndexHits = [];
  const cpuIndexHits = [];
  for (const line of String(rawText || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (/^(?:--index-url|--extra-index-url|-i)\s+/i.test(trimmed)) {
      if (/\/whl\/cu\d+/i.test(trimmed)) cudaIndexHits.push(trimmed);
      if (/\/whl\/cpu\b/i.test(trimmed)) cpuIndexHits.push(trimmed);
      continue;
    }
    const nm = normalizePyPkgName(trimmed);
    if (nm) {
      names.push(nm);
      rawSpecs.push(trimmed);
    }
  }
  return { names, rawSpecs, cudaIndexHits, cpuIndexHits };
}

/**
 * Pure static manifest & snippet classifier matching execution-worker's projectClassifier contract.
 * Never executes student scripts or downloads dependencies.
 */
function classifyProjectFromInlineFiles(files = []) {
  const validFiles = [];
  const rejectedPaths = [];
  const malformedManifests = [];
  const pythonTexts = [];
  const packageJsonObjects = [];
  const javaTexts = [];
  const goModTexts = [];
  const cargoTexts = [];
  const composeTexts = [];
  const codeSnippets = [];
  const languages = {};
  const frameworks = [];
  const buildSystems = new Set();
  const serviceDirs = new Set();

  for (const f of Array.isArray(files) ? files : []) {
    const rawPath = String(f?.path || f?.name || "").trim();
    if (!rawPath) continue;
    if (f?.isSymlink === true || !isSafeRepoRelativePath(rawPath, 3)) {
      rejectedPaths.push(rawPath);
      continue;
    }
    const p = rawPath.replace(/^\/+/, "");
    const content = Buffer.isBuffer(f?.content) ? decodeManifestBuffer(f.content) : String(f?.content || "");
    validFiles.push(p);

    const base = path.posix.basename(p).toLowerCase();
    const dir = path.posix.dirname(p);
    if (dir && dir !== ".") serviceDirs.add(dir.split("/")[0].toLowerCase());
    const ext = path.posix.extname(p).toLowerCase();

    if (ext === ".py") languages.Python = (languages.Python || 0) + 1;
    else if ([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"].includes(ext)) languages.JavaScript = (languages.JavaScript || 0) + 1;
    else if (ext === ".java") languages.Java = (languages.Java || 0) + 1;
    else if (ext === ".go") languages.Go = (languages.Go || 0) + 1;
    else if (ext === ".rs") languages.Rust = (languages.Rust || 0) + 1;
    else if (ext === ".html") languages.HTML = (languages.HTML || 0) + 1;

    if (PYTHON_MANIFEST_NAMES.has(base) || /^requirements.*\.txt$/.test(base)) {
      pythonTexts.push({ manifest: p, text: content });
      buildSystems.add(base === "pyproject.toml" ? (/\[tool\.poetry\]/i.test(content) ? "Poetry" : "PEP 621 / pip") : "pip");
      if (/fastapi/i.test(content)) frameworks.push("FastAPI");
      if (/flask/i.test(content)) frameworks.push("Flask");
      if (/django/i.test(content)) frameworks.push("Django");
      if (/streamlit/i.test(content)) frameworks.push("Streamlit");
    } else if (base === "package.json") {
      try {
        const pkg = JSON.parse(content);
        if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("Invalid package.json object");
        packageJsonObjects.push({ manifest: p, pkg });
        buildSystems.add("npm");
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        if (deps.next) frameworks.push("Next.js");
        else if (deps.vite && deps.react) frameworks.push("React/Vite");
        else if (deps.react) frameworks.push("React");
        if (deps["@angular/core"]) frameworks.push("Angular");
        if (deps.vue) frameworks.push("Vue");
        if (deps.express) frameworks.push("Express");
        if (deps["@nestjs/core"]) frameworks.push("NestJS");
      } catch (_) {
        malformedManifests.push(p);
      }
    } else if (base === "pom.xml" || base.startsWith("build.gradle")) {
      javaTexts.push({ manifest: p, text: content });
      buildSystems.add(base === "pom.xml" ? "Maven" : "Gradle");
      if (/spring-boot/i.test(content)) frameworks.push("Spring Boot");
    } else if (base === "go.mod") {
      goModTexts.push({ manifest: p, text: content });
      buildSystems.add("Go Modules");
    } else if (base === "cargo.toml") {
      cargoTexts.push({ manifest: p, text: content });
      buildSystems.add("Cargo");
    } else if (base === "docker-compose.yml" || base === "docker-compose.yaml" || base === "compose.yaml" || base === "compose.yml") {
      composeTexts.push({ manifest: p, text: content });
      buildSystems.add("Docker Compose");
    } else if ([".py", ".js", ".ts"].includes(ext)) {
      codeSnippets.push({ path: p, content: content.slice(0, 6000) });
    }
  }

  const dependencies = [];
  const seenDeps = new Set();
  const addDep = (ecosystem, name, rawSpec = "", sourceManifest = "", category = "runtime") => {
    if (!name) return;
    const key = `${ecosystem}:${name.toLowerCase()}:${sourceManifest}`;
    if (seenDeps.has(key)) return;
    seenDeps.add(key);
    dependencies.push({ ecosystem, name: name.toLowerCase(), rawSpec: String(rawSpec || "").slice(0, 140), sourceManifest, category });
  };

  const scientificSet = new Set();
  const cvSet = new Set();
  const mlSet = new Set();
  const geospatialSet = new Set();
  const dataFormatSet = new Set();
  const remoteSensingSet = new Set();
  const backendOrchSet = new Set();
  const systemLibs = new Set();
  const databases = new Set();
  const backgroundWorkers = new Set();
  const gpuReasons = [];
  let explicitCpuIndex = false;
  let explicitGpuIndex = false;
  let estimatedArchiveMb = 0;
  let estimatedUnpackedMb = 0;
  let estimatedRamMb = 512;

  const classifyPyName = (pkg, rawLine, manifestRel) => {
    const norm = pkg.toLowerCase();
    let category = "python";
    if (REMOTE_SENSING_PACKAGES.has(norm)) { remoteSensingSet.add(norm); category = "remote_sensing"; }
    if (GEOSPATIAL_PACKAGES.has(norm)) { geospatialSet.add(norm); category = "geospatial"; }
    if (DATA_FORMAT_PACKAGES.has(norm)) { dataFormatSet.add(norm); category = "scientific_data"; }
    if (ML_PACKAGES.has(norm)) { mlSet.add(norm); category = "ai_ml"; }
    if (CV_PACKAGES.has(norm)) { cvSet.add(norm); category = "computer_vision"; }
    if (SCIENTIFIC_PACKAGES.has(norm)) { scientificSet.add(norm); category = "scientific"; }
    if (BACKEND_ORCHESTRATION_PACKAGES.has(norm)) { backendOrchSet.add(norm); }
    addDep("python", norm, rawLine, manifestRel, category);

    const est = HEAVY_PY_PACKAGE_ESTIMATES_MB[norm] || (/^nvidia-/i.test(norm) ? { archiveMb: 350, unpackedMb: 1050, ramMb: 1536 } : null);
    if (est) {
      estimatedArchiveMb += est.archiveMb;
      estimatedUnpackedMb += est.unpackedMb;
      estimatedRamMb = Math.max(estimatedRamMb, est.ramMb);
    } else {
      estimatedArchiveMb += 1.5;
      estimatedUnpackedMb += 5;
    }

    for (const rule of SYSTEM_LIBRARY_MAP) {
      if (rule.pkg.test(norm)) {
        for (const lib of rule.libs) systemLibs.add(lib);
      }
    }

    if (EXPLICIT_GPU_ONLY_PACKAGES.has(norm) || /^nvidia-/i.test(norm) || /\[and-cuda\]/i.test(rawLine) || /\+cu\d+/i.test(rawLine)) {
      gpuReasons.push(`GPU-specific Python package declared: ${norm}`);
    }
    if (norm === "tensorflow-cpu" || /\+cpu\b/i.test(rawLine)) {
      explicitCpuIndex = true;
    }
    if (/^(?:psycopg2(?:-binary)?|asyncpg|geoalchemy2)$/i.test(norm)) databases.add(norm === "geoalchemy2" ? "PostGIS" : "PostgreSQL");
    if (/^(?:pymongo|motor|beanie)$/i.test(norm)) databases.add("MongoDB");
    if (/^(?:pymysql|mysqlclient|aiomysql)$/i.test(norm)) databases.add("MySQL");
    if (norm === "redis" || norm === "aioredis") databases.add("Redis");
    if (norm === "celery" || norm === "rq" || norm === "dramatiq") backgroundWorkers.add(norm);
  };

  for (const item of pythonTexts) {
    const raw = String(item?.text || "");
    const manifestRel = String(item?.manifest || "requirements.txt");
    const lowerBase = path.posix.basename(manifestRel).toLowerCase();
    if (lowerBase === "pyproject.toml") {
      const parsed = parsePyprojectManifest(raw);
      for (const spec of [...parsed.projectDeps, ...parsed.poetryDeps]) {
        const nm = normalizePyPkgName(spec);
        if (nm) classifyPyName(nm, spec, manifestRel);
      }
    } else if (lowerBase === "environment.yml" || lowerBase === "environment.yaml") {
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (/^-\s*cudatoolkit\b/i.test(trimmed) || /^-\s*pytorch-cuda\b/i.test(trimmed)) {
          gpuReasons.push(`CUDA toolkit dependency declared in ${manifestRel}: ${trimmed.replace(/^-\s*/, "")}`);
        }
        const m = /^\s*-\s*(?:[a-z0-9_-]+::)?([A-Za-z0-9._-]+(?:[=<>!~][^\s#]*)?)/.exec(line);
        if (m && !trimmed.startsWith("dependencies:") && !trimmed.startsWith("channels:") && !trimmed.startsWith("pip:")) {
          const nm = normalizePyPkgName(m[1]);
          if (nm && nm !== "python" && nm !== "pip") classifyPyName(nm, m[1], manifestRel);
        }
      }
    } else if (lowerBase === "pipfile") {
      for (const line of raw.split(/\r?\n/)) {
        const m = /^\s*([A-Za-z0-9._-]+)\s*=\s*/.exec(line);
        if (m && !["url", "verify_ssl", "name", "python_version", "python_full_version"].includes(m[1])) {
          classifyPyName(m[1], line.trim(), manifestRel);
        }
      }
    } else if (lowerBase === "poetry.lock") {
      for (const m of raw.matchAll(/^\[\[package\]\][\s\S]*?^\s*name\s*=\s*["']([^"']+)["']/gm)) {
        classifyPyName(m[1], m[1], manifestRel);
      }
    } else {
      const parsed = parseInlineRequirementsLines(raw);
      if (parsed.cudaIndexHits.length > 0) {
        explicitGpuIndex = true;
        gpuReasons.push(`CUDA PyTorch index configured in ${manifestRel}`);
      }
      if (parsed.cpuIndexHits.length > 0) explicitCpuIndex = true;
      parsed.names.forEach((nm, idx) => classifyPyName(nm, parsed.rawSpecs[idx], manifestRel));
    }
  }

  for (const pkgItem of packageJsonObjects) {
    const pkg = pkgItem?.pkg || {};
    const manifestRel = String(pkgItem?.manifest || "package.json");
    const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    estimatedUnpackedMb += Math.max(40, Object.keys(allDeps).length * 4);
    if (allDeps.next || allDeps["@angular/core"]) estimatedRamMb = Math.max(estimatedRamMb, 1200);
    for (const [dep, ver] of Object.entries(allDeps)) {
      addDep("node", dep, ver, manifestRel, "node");
      if (/^(?:pg|postgres|prisma|typeorm|sequelize)$/i.test(dep)) databases.add("PostgreSQL");
      if (/^(?:mongoose|mongodb)$/i.test(dep)) databases.add("MongoDB");
      if (/^(?:mysql|mysql2)$/i.test(dep)) databases.add("MySQL");
      if (/^(?:redis|ioredis|bullmq|bull)$/i.test(dep)) databases.add("Redis");
      if (/^(?:bullmq|bull|agenda|bree)$/i.test(dep)) backgroundWorkers.add(dep);
    }
  }

  for (const item of javaTexts) {
    estimatedUnpackedMb += 80;
    estimatedRamMb = Math.max(estimatedRamMb, 1024);
    if (/postgresql/i.test(item.text)) databases.add("PostgreSQL");
    if (/mysql|mariadb/i.test(item.text)) databases.add("MySQL");
    if (/redis/i.test(item.text)) databases.add("Redis");
  }

  for (const item of composeTexts) {
    const raw = String(item?.text || "");
    if (/postgis/i.test(raw)) databases.add("PostGIS");
    else if (/postgres/i.test(raw)) databases.add("PostgreSQL");
    if (/mysql|mariadb/i.test(raw)) databases.add("MySQL");
    if (/\bmongo\b/i.test(raw)) databases.add("MongoDB");
    if (/\bredis\b/i.test(raw)) databases.add("Redis");
    if (/nvidia|gpus:|count:\s*all/i.test(raw)) gpuReasons.push(`GPU configuration declared in ${item.manifest || "docker-compose"}`);
  }

  const hasDeepLearningFramework =
    mlSet.has("torch") || mlSet.has("tensorflow") || mlSet.has("tensorflow-gpu") ||
    mlSet.has("jax") || mlSet.has("transformers") || mlSet.has("diffusers") || mlSet.has("ultralytics");
  for (const snip of codeSnippets) {
    const txt = String(snip?.content || "");
    if (
      hasDeepLearningFramework &&
      /(?:\.to\(\s*["']cuda(?::\d+)?["']\s*\)|\.cuda\s*\(\)|torch\.cuda\.set_device|device\s*=\s*["']cuda(?::\d+)?["']|tf\.device\(\s*["']\/GPU:)/i.test(txt)
    ) {
      gpuReasons.push(`Explicit CUDA device usage detected in ${snip.path || "source"}`);
    }
  }

  const uniqueGpuReasons = Array.from(new Set(gpuReasons));
  const requiresGPU = uniqueGpuReasons.length > 0 || explicitGpuIndex;
  let mlExecutionMode = "none";
  if (requiresGPU) mlExecutionMode = "gpu";
  else if (mlSet.size > 0) mlExecutionMode = explicitCpuIndex ? "cpu" : "cpu_compatible";

  const hasGeospatialOrOcean = geospatialSet.size > 0 || remoteSensingSet.size > 0 || dataFormatSet.size > 0;
  const hasHeavySciOrMl =
    hasGeospatialOrOcean ||
    Array.from(mlSet).some((p) => HEAVY_SCIENTIFIC_PACKAGES.has(p)) ||
    cvSet.has("opencv-python") ||
    cvSet.has("scikit-image") ||
    scientificSet.has("numba") ||
    (scientificSet.has("scipy") && scientificSet.size >= 2);
  const hasLightSci = scientificSet.size > 0 || cvSet.size > 0;

  let recommendedWorkerPool = "standard";
  if (requiresGPU) recommendedWorkerPool = "gpu";
  else if (hasHeavySciOrMl || systemLibs.size > 0) recommendedWorkerPool = "scientific";
  else if (hasLightSci && scientificSet.size + cvSet.size >= 2) recommendedWorkerPool = "scientific";

  const hasMultiServiceStructure =
    composeTexts.length > 0 ||
    serviceDirs.size >= 2 ||
    (pythonTexts.length > 0 && packageJsonObjects.length > 0) ||
    packageJsonObjects.length >= 2 ||
    databases.size > 0 ||
    backgroundWorkers.size > 0;

  let projectType = "web_application";
  if (requiresGPU) projectType = hasGeospatialOrOcean ? "scientific_geospatial_gpu" : "ai_ml_gpu";
  else if (hasGeospatialOrOcean) projectType = "scientific_geospatial";
  else if (mlSet.size > 0) projectType = "ai_ml_cpu";
  else if (hasLightSci) projectType = "scientific_computing";
  else if (hasMultiServiceStructure) projectType = "multi_service";
  else if (languages.HTML && Object.keys(languages).length <= 3 && !frameworks.length) projectType = "static_web";
  else if (languages.Go || languages.Rust) projectType = "systems_service";

  const allowStandardFallback =
    !requiresGPU &&
    systemLibs.size === 0 &&
    !hasGeospatialOrOcean &&
    !mlSet.has("torch") &&
    !mlSet.has("tensorflow") &&
    !mlSet.has("tensorflow-gpu") &&
    !mlSet.has("jaxlib");

  const missingManifests =
    pythonTexts.length === 0 &&
    packageJsonObjects.length === 0 &&
    javaTexts.length === 0 &&
    goModTexts.length === 0 &&
    cargoTexts.length === 0 &&
    composeTexts.length === 0 &&
    !validFiles.some((f) => /^(?:gemfile|composer\.json|index\.html)$/i.test(path.posix.basename(f)));

  const estMem = recommendedWorkerPool === "gpu" ? Math.max(2048, estimatedRamMb) : recommendedWorkerPool === "scientific" ? Math.max(1536, estimatedRamMb) : Math.max(1024, estimatedRamMb);
  const estDisk = recommendedWorkerPool === "gpu" ? Math.max(2500, Math.ceil(estimatedUnpackedMb * 1.15)) : recommendedWorkerPool === "scientific" ? Math.max(600, Math.ceil(estimatedUnpackedMb * 1.15)) : Math.max(250, Math.ceil(estimatedUnpackedMb * 1.15));
  const estScratch = Math.max(250, Math.ceil(estimatedArchiveMb * 1.4 + 24));

  return {
    projectType,
    classificationStatus: malformedManifests.length > 0 ? "malformed_manifest" : missingManifests ? "no_manifests" : "classified",
    missingManifests,
    malformedManifests,
    rejectedPaths,
    languages: Object.keys(languages),
    frameworks: Array.from(new Set(frameworks)),
    buildSystems: Array.from(buildSystems).sort(),
    dependencies,
    scientificPackages: Array.from(scientificSet).sort(),
    cvPackages: Array.from(cvSet).sort(),
    mlPackages: Array.from(mlSet).sort(),
    geospatialPackages: Array.from(geospatialSet).sort(),
    dataFormatPackages: Array.from(dataFormatSet).sort(),
    remoteSensingPackages: Array.from(remoteSensingSet).sort(),
    backendPackages: Array.from(backendOrchSet).sort(),
    systemLibraries: Array.from(systemLibs).sort(),
    databases: Array.from(databases).sort(),
    backgroundWorkers: Array.from(backgroundWorkers).sort(),
    requiresGPU,
    gpuReasons: uniqueGpuReasons,
    mlExecutionMode,
    allowStandardFallback,
    recommendedWorkerPool,
    estimatedResources: {
      profile: recommendedWorkerPool === "gpu" ? "gpu_ml" : recommendedWorkerPool === "scientific" ? "scientific_python" : hasMultiServiceStructure ? "multi_service" : "standard_web",
      memoryMb: estMem,
      workspaceMb: estDisk,
      scratchMb: estScratch,
    },
  };
}

module.exports = {
  isSafeRepoRelativePath,
  decodeManifestBuffer,
  classifyProjectFromInlineFiles,
};
