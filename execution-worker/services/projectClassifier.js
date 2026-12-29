// =============================================
//   HackHub AI Execution Worker — Project & Dependency Intelligence Classifier
// =============================================
// Read-only, deterministic, symlink-safe inspector that classifies repository type,
// dependencies, native system library requirements, database/broker/worker services,
// CPU vs GPU ML requirements, estimated footprint, and recommended worker pool.
// NEVER executes setup.py, package scripts, or untrusted project code.

const fs = require("fs").promises;
const path = require("path");
const {
  readRequirementFileText,
  parsePyprojectManifest,
  inspectManifestFootprint,
  discoverShallowManifests,
  resolveSafeManifestPath,
  RESOURCE_PROFILES,
} = require("./resourcePlanner");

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

function isSafeRelativeManifestPath(relPath, maxDepth = 4) {
  const raw = String(relPath || "").trim();
  if (!raw || raw.length > 260 || raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) {
    return false;
  }
  const segs = raw.split("/").filter(Boolean);
  if (segs.length === 0 || segs.length > maxDepth + 1) return false;
  for (const s of segs) {
    if (s === "." || s === "..") return false;
  }
  return true;
}

function normalizePyPkgName(spec) {
  const clean = String(spec || "").trim().replace(/^["']|["']$/g, "");
  if (!clean || clean.startsWith("#") || clean.startsWith("-")) return "";
  const noComment = clean.split(/\s+#/)[0].trim();
  const base = noComment.split(/[;=<>\[\]!~@\s]/)[0].trim().toLowerCase().replace(/_/g, "-");
  return /^[a-z0-9][a-z0-9._-]*$/.test(base) ? base : "";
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

function detectDepsAndGpuFromText({
  pythonTexts = [],
  packageJsonObjects = [],
  javaTexts = [],
  goModTexts = [],
  cargoTexts = [],
  composeTexts = [],
  codeSnippets = [],
  languages = {},
  frameworks = [],
  monorepoLayout = {},
} = {}) {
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

  const classifyPyName = (pkg, rawLine, manifestRel) => {
    const norm = pkg.toLowerCase();
    let category = "python";
    if (REMOTE_SENSING_PACKAGES.has(norm)) {
      remoteSensingSet.add(norm);
      category = "remote_sensing";
    }
    if (GEOSPATIAL_PACKAGES.has(norm)) {
      geospatialSet.add(norm);
      category = "geospatial";
    }
    if (DATA_FORMAT_PACKAGES.has(norm)) {
      dataFormatSet.add(norm);
      category = "scientific_data";
    }
    if (ML_PACKAGES.has(norm)) {
      mlSet.add(norm);
      category = "ai_ml";
    }
    if (CV_PACKAGES.has(norm)) {
      cvSet.add(norm);
      category = "computer_vision";
    }
    if (SCIENTIFIC_PACKAGES.has(norm)) {
      scientificSet.add(norm);
      category = "scientific";
    }
    if (BACKEND_ORCHESTRATION_PACKAGES.has(norm)) {
      backendOrchSet.add(norm);
    }

    addDep("python", norm, rawLine, manifestRel, category);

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
    const lowerBase = path.basename(manifestRel).toLowerCase();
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
    for (const [dep, ver] of Object.entries(allDeps)) {
      addDep("node", dep, ver, manifestRel, "node");
      if (/^(?:pg|postgres|prisma|typeorm|sequelize)$/i.test(dep)) databases.add("PostgreSQL");
      if (/^(?:mongoose|mongodb)$/i.test(dep)) databases.add("MongoDB");
      if (/^(?:mysql|mysql2)$/i.test(dep)) databases.add("MySQL");
      if (/^(?:redis|ioredis|bullmq|bull)$/i.test(dep)) databases.add("Redis");
      if (/^(?:bullmq|bull|agenda|bree)$/i.test(dep)) backgroundWorkers.add(dep);
      if (/amqplib|kafkajs/i.test(dep)) backgroundWorkers.add(dep);
    }
    if (pkg.scripts && pkg.scripts.worker) backgroundWorkers.add("node-worker-script");
  }

  for (const item of javaTexts) {
    const raw = String(item?.text || "");
    const manifestRel = String(item?.manifest || "pom.xml");
    if (/postgresql/i.test(raw)) databases.add("PostgreSQL");
    if (/mysql|mariadb/i.test(raw)) databases.add("MySQL");
    if (/mongodb/i.test(raw)) databases.add("MongoDB");
    if (/redis/i.test(raw)) databases.add("Redis");
    if (/spring-boot-starter-web/i.test(raw)) addDep("java", "spring-boot-starter-web", "", manifestRel, "framework");
  }

  for (const item of goModTexts) {
    const raw = String(item?.text || "");
    const manifestRel = String(item?.manifest || "go.mod");
    for (const m of raw.matchAll(/^\s*(?:require\s+)?([a-zA-Z0-9._/-]+\/[a-zA-Z0-9._-]+)\s+(v[0-9.]+)/gm)) {
      addDep("go", m[1], m[2], manifestRel, "go");
    }
    if (/go-redis|redis/i.test(raw)) databases.add("Redis");
    if (/pgx|lib\/pq/i.test(raw)) databases.add("PostgreSQL");
  }

  for (const item of cargoTexts) {
    const raw = String(item?.text || "");
    const manifestRel = String(item?.manifest || "Cargo.toml");
    if (/sqlx|postgres|tokio-postgres/i.test(raw)) databases.add("PostgreSQL");
    if (/redis/i.test(raw)) databases.add("Redis");
    if (/actix-web|axum|rocket|warp/i.test(raw)) addDep("rust", "rust-web", "", manifestRel, "framework");
  }

  for (const item of composeTexts) {
    const raw = String(item?.text || "");
    if (/postgis/i.test(raw)) databases.add("PostGIS");
    else if (/postgres/i.test(raw)) databases.add("PostgreSQL");
    if (/mysql|mariadb/i.test(raw)) databases.add("MySQL");
    if (/\bmongo\b/i.test(raw)) databases.add("MongoDB");
    if (/\bredis\b/i.test(raw)) databases.add("Redis");
    if (/celery|\bworker:/im.test(raw)) backgroundWorkers.add("compose-worker");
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
  if (requiresGPU) {
    mlExecutionMode = "gpu";
  } else if (mlSet.size > 0) {
    mlExecutionMode = explicitCpuIndex ? "cpu" : "cpu_compatible";
  }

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
  if (requiresGPU) {
    recommendedWorkerPool = "gpu";
  } else if (hasHeavySciOrMl || systemLibs.size > 0) {
    recommendedWorkerPool = "scientific";
  } else if (hasLightSci && (scientificSet.size + cvSet.size >= 2 || systemLibs.size > 0)) {
    recommendedWorkerPool = "scientific";
  }

  const isMultiService = Boolean(monorepoLayout?.isMonorepo) || databases.size > 0 || backgroundWorkers.size > 0;
  let projectType = "web_application";
  if (requiresGPU) {
    projectType = hasGeospatialOrOcean ? "scientific_geospatial_gpu" : "ai_ml_gpu";
  } else if (hasGeospatialOrOcean) {
    projectType = "scientific_geospatial";
  } else if (mlSet.size > 0) {
    projectType = "ai_ml_cpu";
  } else if (hasLightSci) {
    projectType = "scientific_computing";
  } else if (isMultiService) {
    projectType = "multi_service";
  } else if (frameworks.includes("Static Website") || (languages.HTML && Object.keys(languages).length <= 3 && !frameworks.length)) {
    projectType = "static_web";
  } else if (languages.Go || languages.Rust) {
    projectType = "systems_service";
  }

  // Determine whether standard worker fallback is safe when a dedicated scientific worker isn't registered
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
    !Object.keys(languages || {}).includes("HTML") &&
    !frameworks.includes("Static Website");

  return {
    projectType,
    classificationStatus: missingManifests ? "no_manifests" : "classified",
    missingManifests,
    languages: Object.keys(languages || {}),
    frameworks: Array.isArray(frameworks) ? frameworks : [],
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
  };
}

/**
 * Classifies a workspace directory safely without executing any project scripts.
 */
async function classifyProjectFromWorkspace(projectDir, repoIntel = {}) {
  let rootReal = "";
  try {
    rootReal = await fs.realpath(projectDir);
  } catch (_) {
    return {
      projectType: "unknown",
      languages: Object.keys(repoIntel.languages || {}),
      frameworks: repoIntel.frameworks || [],
      buildSystems: [],
      dependencies: [],
      systemLibraries: [],
      databases: [],
      backgroundWorkers: [],
      requiresGPU: false,
      gpuReasons: [],
      mlExecutionMode: "none",
      allowStandardFallback: true,
      recommendedWorkerPool: "standard",
      estimatedResources: {},
    };
  }

  const shallow = await discoverShallowManifests(projectDir).catch(() => []);
  const candidateManifests = Array.from(new Set([...(Array.isArray(repoIntel.manifests) ? repoIntel.manifests : []), ...shallow]));

  const pythonTexts = [];
  const packageJsonObjects = [];
  const javaTexts = [];
  const goModTexts = [];
  const cargoTexts = [];
  const composeTexts = [];
  const buildSystems = new Set();

  for (const rel of candidateManifests) {
    const safeMeta = await resolveSafeManifestPath(projectDir, rel);
    const safePath = safeMeta?.fullPath;
    if (!safePath) continue;
    const base = path.basename(rel).toLowerCase();

    if (PYTHON_MANIFEST_NAMES.has(base)) {
      const text = (await readRequirementFileText(safePath)) || "";
      if (text) {
        pythonTexts.push({ manifest: rel, text });
        if (base === "poetry.lock") buildSystems.add("Poetry");
        else if (base === "pyproject.toml") buildSystems.add(/\[tool\.poetry\]/i.test(text) ? "Poetry" : "PEP 621 / pip");
        else if (base === "environment.yml" || base === "environment.yaml") buildSystems.add("Conda");
        else if (base === "pipfile") buildSystems.add("Pipenv");
        else buildSystems.add("pip");
      }
    } else if (base === "package.json") {
      const raw = await fs.readFile(safePath, "utf-8").catch(() => "");
      if (raw) {
        try {
          packageJsonObjects.push({ manifest: rel, pkg: JSON.parse(raw) });
          buildSystems.add("npm");
        } catch (_) {}
      }
    } else if (base === "pom.xml" || base.startsWith("build.gradle")) {
      const raw = await fs.readFile(safePath, "utf-8").catch(() => "");
      if (raw) {
        javaTexts.push({ manifest: rel, text: raw });
        buildSystems.add(base === "pom.xml" ? "Maven" : "Gradle");
      }
    } else if (base === "go.mod") {
      const raw = await fs.readFile(safePath, "utf-8").catch(() => "");
      if (raw) {
        goModTexts.push({ manifest: rel, text: raw });
        buildSystems.add("Go Modules");
      }
    } else if (base === "cargo.toml") {
      const raw = await fs.readFile(safePath, "utf-8").catch(() => "");
      if (raw) {
        cargoTexts.push({ manifest: rel, text: raw });
        buildSystems.add("Cargo");
      }
    } else if (base === "gemfile") {
      buildSystems.add("Bundler");
    } else if (base === "composer.json") {
      buildSystems.add("Composer");
    } else if (base === "docker-compose.yml" || base === "docker-compose.yaml" || base === "compose.yaml" || base === "compose.yml") {
      const raw = await fs.readFile(safePath, "utf-8").catch(() => "");
      if (raw) {
        composeTexts.push({ manifest: rel, text: raw });
        buildSystems.add("Docker Compose");
      }
    }
  }

  const foot = await inspectManifestFootprint(projectDir, repoIntel).catch(() => null);
  const profileDefaults = RESOURCE_PROFILES[foot?.profileKey || "small_web"] || RESOURCE_PROFILES.small_web;

  const classified = detectDepsAndGpuFromText({
    pythonTexts,
    packageJsonObjects,
    javaTexts,
    goModTexts,
    cargoTexts,
    composeTexts,
    codeSnippets: repoIntel.selectedFiles || [],
    languages: repoIntel.languages || {},
    frameworks: repoIntel.frameworks || [],
    monorepoLayout: repoIntel.monorepoLayout || {},
  });

  // Align estimated resources cleanly with resourcePlanner
  const estimatedWorkspaceMb = (foot?.estimatedUnpackedMb || 0) + (foot?.estimatedBuildOutputMb || 0);
  const requiredMemoryMb = Math.max(profileDefaults.memoryMb, foot?.estimatedRamMb || 0);
  const requiredDiskMb = Math.max(profileDefaults.workspaceQuotaMb, Math.ceil(estimatedWorkspaceMb * 1.15));

  return {
    ...classified,
    buildSystems: Array.from(buildSystems).sort(),
    estimatedResources: {
      profile: profileDefaults.name,
      cpus: profileDefaults.cpus,
      memoryMb: requiredMemoryMb,
      workspaceMb: requiredDiskMb,
      scratchMb: Math.max(profileDefaults.scratchQuotaMb, Math.ceil((foot?.estimatedTempMb || 0) * 1.15)),
      unpackedMb: foot?.estimatedUnpackedMb || 0,
      archiveMb: foot?.estimatedArchiveMb || 0,
      tempMb: foot?.estimatedTempMb || 0,
    },
  };
}

/**
 * Pure static classifier usable directly by backend or tests on inline files without workspace disk access.
 */
function classifyProjectFromInlineFiles(files = []) {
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

  for (const f of Array.isArray(files) ? files : []) {
    const rawPath = String(f?.path || f?.name || "");
    if (!rawPath) continue;
    if (f?.isSymlink === true || !isSafeRelativeManifestPath(rawPath, 3)) continue;
    const p = rawPath;
    const content = Buffer.isBuffer(f?.content)
      ? f.content.toString("utf8").replace(/^\uFEFF/, "")
      : String(f?.content || "").replace(/^\uFEFF/, "");
    const base = path.basename(p).toLowerCase();
    const ext = path.extname(p).toLowerCase();

    if (ext === ".py") languages.Python = (languages.Python || 0) + 1;
    else if ([".js", ".jsx", ".ts", ".tsx"].includes(ext)) languages.JavaScript = (languages.JavaScript || 0) + 1;
    else if (ext === ".java") languages.Java = (languages.Java || 0) + 1;
    else if (ext === ".go") languages.Go = (languages.Go || 0) + 1;
    else if (ext === ".rs") languages.Rust = (languages.Rust || 0) + 1;
    else if (ext === ".html") languages.HTML = (languages.HTML || 0) + 1;

    if (PYTHON_MANIFEST_NAMES.has(base)) {
      pythonTexts.push({ manifest: p, text: content });
      buildSystems.add(base === "pyproject.toml" ? (/\[tool\.poetry\]/i.test(content) ? "Poetry" : "PEP 621 / pip") : "pip");
      if (/fastapi/i.test(content)) frameworks.push("FastAPI");
      if (/flask/i.test(content)) frameworks.push("Flask");
      if (/django/i.test(content)) frameworks.push("Django");
    } else if (base === "package.json") {
      try {
        const pkg = JSON.parse(content);
        packageJsonObjects.push({ manifest: p, pkg });
        buildSystems.add("npm");
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        if (deps.next) frameworks.push("Next.js");
        else if (deps.vite && deps.react) frameworks.push("React/Vite");
        else if (deps.react) frameworks.push("React");
        if (deps.express) frameworks.push("Express");
      } catch (_) {}
    } else if (base === "pom.xml" || base.startsWith("build.gradle")) {
      javaTexts.push({ manifest: p, text: content });
      buildSystems.add(base === "pom.xml" ? "Maven" : "Gradle");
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

  const classified = detectDepsAndGpuFromText({
    pythonTexts,
    packageJsonObjects,
    javaTexts,
    goModTexts,
    cargoTexts,
    composeTexts,
    codeSnippets,
    languages,
    frameworks: Array.from(new Set(frameworks)),
  });

  const estMem = classified.recommendedWorkerPool === "gpu" ? 2048 : classified.recommendedWorkerPool === "scientific" ? 1536 : 1024;
  const estDisk = classified.recommendedWorkerPool === "gpu" ? 2500 : classified.recommendedWorkerPool === "scientific" ? 600 : 250;

  return {
    ...classified,
    buildSystems: Array.from(buildSystems).sort(),
    estimatedResources: {
      profile: classified.recommendedWorkerPool === "gpu" ? "gpu_ml" : classified.recommendedWorkerPool === "scientific" ? "scientific_python" : "standard_web",
      memoryMb: estMem,
      workspaceMb: estDisk,
      scratchMb: estDisk,
    },
  };
}

module.exports = {
  SCIENTIFIC_PACKAGES,
  CV_PACKAGES,
  ML_PACKAGES,
  GEOSPATIAL_PACKAGES,
  DATA_FORMAT_PACKAGES,
  REMOTE_SENSING_PACKAGES,
  BACKEND_ORCHESTRATION_PACKAGES,
  EXPLICIT_GPU_ONLY_PACKAGES,
  SYSTEM_LIBRARY_MAP,
  classifyProjectFromWorkspace,
  classifyProjectFromInlineFiles,
  detectDepsAndGpuFromText,
};
