// =============================================
//   HackHub AI Execution Worker — Capabilities & Pool Attestation
// =============================================
// Exposes verified worker pool metadata, host resources, system libraries,
// sandbox image allowlist/digest checks, and signed heartbeat payloads.
// Never trusts student manifests or claims unverified GPU/system libraries.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const { getIsolationCapabilities, getWorkerInstanceIdentity, getDockerCliEnv, getDockerCommand } = require("../security/isolationRuntime");

const ALLOWED_POOL_TYPES = new Set(["standard", "scientific", "gpu"]);
const KNOWN_SYSTEM_LIBRARIES = new Set([
  "GDAL",
  "GEOS",
  "PROJ",
  "HDF5",
  "NetCDF",
  "OpenBLAS",
  "LAPACK",
  "GFortran",
  "OpenGL",
]);

function resolveWorkerPoolType() {
  const raw = String(process.env.WORKER_POOL_TYPE || "standard").trim().toLowerCase();
  return ALLOWED_POOL_TYPES.has(raw) ? raw : "standard";
}

function resolveWorkerId(port = process.env.PORT || 5050) {
  const configured = String(process.env.WORKER_ID || "").trim();
  if (configured && /^[A-Za-z0-9._-]{3,80}$/.test(configured)) {
    return configured;
  }
  const safeHost = String(os.hostname() || "host").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 40);
  return `worker_${safeHost}_${port}`;
}

function getAvailableDiskMb(targetPath = os.tmpdir()) {
  try {
    if (typeof fs.statfsSync === "function") {
      const stat = fs.statfsSync(targetPath);
      const bfree = Number(stat.bavail || stat.bfree || 0);
      const bsize = Number(stat.bsize || 0);
      if (bfree > 0 && bsize > 0) {
        return Math.floor((bfree * bsize) / (1024 * 1024));
      }
    }
  } catch (_) {}
  return 0;
}

function getApprovedSandboxImages() {
  const list = new Set();
  const stdImg = String(process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest").trim();
  if (stdImg) list.add(stdImg);
  const sciImg = String(process.env.SANDBOX_SCIENTIFIC_IMAGE || "").trim();
  if (sciImg) list.add(sciImg);
  const gpuImg = String(process.env.SANDBOX_GPU_IMAGE || "").trim();
  if (gpuImg) list.add(gpuImg);
  const extra = String(process.env.WORKER_ALLOWED_SANDBOX_IMAGES || "").trim();
  if (extra) {
    for (const item of extra.split(",")) {
      const t = item.trim();
      if (t) list.add(t);
    }
  }
  return Array.from(list);
}

/**
 * Validates that a selected Docker sandbox image belongs ONLY to the operator-approved
 * worker allowlist (and optional SHA-256 digest pin), rejecting any untrusted image name.
 */
function validateSandboxImageSelection(requestedImage = "", iso = null) {
  const capabilities = iso || getIsolationCapabilities();
  const fallbackImage = String(capabilities.sandboxImage || process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest").trim();
  const target = String(requestedImage || fallbackImage).trim();
  const allowlist = getApprovedSandboxImages();

  if (!target || !allowlist.includes(target)) {
    return {
      allowed: false,
      image: "",
      digest: "",
      error: `Blocked unapproved sandbox image '${target || "<empty>"}'; image must match operator allowlist.`,
    };
  }

  // Optional SHA-256 image digest check against Docker Engine metadata (or when explicitly pinned)
  const expectedDigest = String(process.env.SANDBOX_IMAGE_DIGEST || "").trim().toLowerCase();
  const isMockedDocker = Boolean(capabilities._dockerExecFile || capabilities._dockerSpawn || capabilities.skipDigestInspect);
  if (!isMockedDocker && (expectedDigest || process.env.VERIFY_SANDBOX_IMAGE_DIGEST === "true") && capabilities.mode === "docker_container") {
    try {
      const dockerCmd = getDockerCommand();
      const cliEnv = getDockerCliEnv();
      const raw = execFileSync(
        dockerCmd,
        ["image", "inspect", "--format", "{{.Id}}|{{join .RepoDigests \",\"}}", target],
        { env: cliEnv, timeout: 2500, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
      ).trim();
      const [idPart = "", digestsPart = ""] = raw.split("|");
      const normalizedId = idPart.toLowerCase();
      if (expectedDigest && normalizedId !== expectedDigest && !digestsPart.toLowerCase().includes(expectedDigest)) {
        return {
          allowed: false,
          image: "",
          digest: normalizedId,
          error: `Sandbox image digest mismatch for '${target}': expected '${expectedDigest}'.`,
        };
      }
      return { allowed: true, image: target, digest: normalizedId };
    } catch (err) {
      return {
        allowed: false,
        image: "",
        digest: "",
        error: `Sandbox image inspection failed for '${target}': ${err.message}`,
      };
    }
  }

  return { allowed: true, image: target, digest: "" };
}

function probeGpuCapabilities({ _execFileSync = execFileSync } = {}) {
  const poolType = resolveWorkerPoolType();
  if (poolType !== "gpu" || process.env.ENABLE_GPU_WORKER !== "true") {
    return { available: false, verified: false, model: "", cudaVersion: "", count: 0 };
  }
  try {
    const out = _execFileSync(
      "nvidia-smi",
      ["--query-gpu=name,driver_version", "--format=csv,noheader"],
      { timeout: 2500, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
    ).trim();
    if (!out) {
      return { available: false, verified: false, model: "", cudaVersion: "", count: 0 };
    }
    const lines = out.split(/\r?\n/).filter(Boolean);
    const firstParts = lines[0].split(",").map((s) => s.trim());
    let cudaVersion = "";
    try {
      const smiText = _execFileSync("nvidia-smi", [], { timeout: 2000, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
      const cm = smiText.match(/CUDA Version:\s*([0-9.]+)/i);
      if (cm) cudaVersion = cm[1];
    } catch (_) {}
    return {
      available: lines.length > 0,
      verified: lines.length > 0,
      model: firstParts[0] || "NVIDIA GPU",
      cudaVersion,
      count: lines.length,
    };
  } catch (_) {
    return { available: false, verified: false, model: "", cudaVersion: "", count: 0 };
  }
}

const SCIENTIFIC_LIB_PROBE_SCRIPT = [
  "command -v gdalinfo >/dev/null && echo GDAL",
  "command -v geos-config >/dev/null && echo GEOS",
  "command -v proj >/dev/null && echo PROJ",
  "command -v gfortran >/dev/null && echo GFortran",
  "(command -v h5cc >/dev/null || ldconfig -p 2>/dev/null | grep -q libhdf5 || find /usr/lib /usr/local/lib /lib -name 'libhdf5*.so*' 2>/dev/null | grep -q .) && echo HDF5",
  "(command -v nc-config >/dev/null || ldconfig -p 2>/dev/null | grep -q libnetcdf || find /usr/lib /usr/local/lib /lib -name 'libnetcdf*.so*' 2>/dev/null | grep -q .) && echo NetCDF",
  "(ldconfig -p 2>/dev/null | grep -q libopenblas || find /usr/lib /usr/local/lib /lib -name 'libopenblas*.so*' 2>/dev/null | grep -q .) && echo OpenBLAS",
  "(ldconfig -p 2>/dev/null | grep -q liblapack || find /usr/lib /usr/local/lib /lib -name 'liblapack*.so*' 2>/dev/null | grep -q .) && echo LAPACK",
  "(ldconfig -p 2>/dev/null | grep -q 'libGL\\.so' || find /usr/lib /usr/local/lib /lib -name 'libGL.so*' 2>/dev/null | grep -q .) && echo OpenGL",
].join("; ");

function probeVerifiedSystemLibraries(poolType, iso, { _execFileSync = execFileSync } = {}) {
  const libs = new Set();
  const SCIENTIFIC_ONLY = new Set(["GDAL", "GEOS", "PROJ", "HDF5", "NetCDF"]);
  const configured = String(process.env.WORKER_VERIFIED_SYSTEM_LIBRARIES || "").trim();
  if (configured && iso?.canExecuteUntrustedCode) {
    for (const entry of configured.split(",")) {
      const clean = entry.trim();
      for (const known of KNOWN_SYSTEM_LIBRARIES) {
        if (known.toLowerCase() === clean.toLowerCase()) {
          if (poolType === "standard" && SCIENTIFIC_ONLY.has(known)) continue;
          libs.add(known);
        }
      }
    }
  }

  // Only advertise native libraries when running verified scientific image checks
  if (poolType === "scientific" && iso?.mode === "docker_container") {
    try {
      const sciImg = String(process.env.SANDBOX_SCIENTIFIC_IMAGE || iso.sandboxImage || "").trim();
      if (sciImg) {
        const dockerCmd = getDockerCommand();
        const out = _execFileSync(
          dockerCmd,
          ["run", "--rm", "--network=none", sciImg, "sh", "-c", SCIENTIFIC_LIB_PROBE_SCRIPT],
          { env: getDockerCliEnv(), timeout: 5000, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }
        );
        for (const l of out.split(/\r?\n/)) {
          const t = l.trim();
          if (KNOWN_SYSTEM_LIBRARIES.has(t)) libs.add(t);
        }
      }
    } catch (_) {}
  }

  return Array.from(libs).sort();
}

function buildWorkerCapabilityReport({
  port = process.env.PORT || 5050,
  capacitySnapshot = {},
  isolation = null,
} = {}) {
  const iso = isolation || getIsolationCapabilities();
  const poolType = resolveWorkerPoolType();
  const workerId = resolveWorkerId(port);
  const gpu = probeGpuCapabilities();
  const systemLibraries = probeVerifiedSystemLibraries(poolType, iso);
  const availableDiskMb = getAvailableDiskMb(process.env.SANDBOX_BASE_DIR || os.tmpdir());
  const hostMemTotalMb = Math.floor(os.totalmem() / (1024 * 1024));
  const hostMemFreeMb = Math.floor(os.freemem() / (1024 * 1024));

  const runtimesObj = iso.runtimes || {};
  const availableRuntimes = ["node"];
  if (runtimesObj.python3) availableRuntimes.push("python");
  if (runtimesObj.javac) availableRuntimes.push("java");
  if (runtimesObj.sandboxImage) {
    availableRuntimes.push("go", "rust", "ruby", "php", "static");
  }

  const supportedFrameworks = [
    "Static Website",
    "React/Vite",
    "Next.js",
    "Angular",
    "Vue",
    "Node.js/Express",
    "NestJS",
    "Fastify",
    "Flask",
    "FastAPI",
    "Django",
    "Streamlit",
    "Java/Gradle",
    "Java/Maven",
    "Go",
    "Rust",
    "Ruby",
    "PHP",
  ];
  if (poolType === "scientific" || systemLibraries.length > 0) {
    supportedFrameworks.push("Scientific Python", "Geospatial/GDAL", "PyTorch CPU", "TensorFlow CPU");
  }
  if (poolType === "gpu" && gpu.available) {
    supportedFrameworks.push("PyTorch CUDA", "TensorFlow GPU");
  }

  const internalUrl = String(process.env.EXECUTION_WORKER_PUBLIC_URL || `http://127.0.0.1:${port}`).trim();

  const identity = getWorkerInstanceIdentity();
  return {
    workerId,
    instanceId: identity.workerInstanceId,
    poolType,
    internalUrl,
    availableRuntimes,
    runtimeVersions: iso.versions || {},
    supportedFrameworks,
    systemLibraries,
    approvedSandboxImages: getApprovedSandboxImages(),
    resources: {
      cpus: os.cpus()?.length || 1,
      totalMemoryMb: hostMemTotalMb,
      freeMemoryMb: hostMemFreeMb,
      availableDiskMb,
      maxConcurrency: Number(capacitySnapshot.maxConcurrentJobs || process.env.MAX_CONCURRENT_JOBS || 2),
      activeJobs: Number(capacitySnapshot.runningJobs || 0),
      activePreviews: Number(capacitySnapshot.activePreviews || 0),
      reservedContainerMemoryMb: Number(capacitySnapshot.reserved?.totalContainerMemoryMb || 0),
      maxContainerMemoryMb: Number(capacitySnapshot.reserved?.maxContainerMemoryMb || hostMemTotalMb),
    },
    gpu,
    healthStatus: iso.canExecuteUntrustedCode ? "healthy" : "degraded_no_isolation",
    isolation: {
      mode: iso.mode,
      isolated: Boolean(iso.isolated),
      canExecuteUntrustedCode: Boolean(iso.canExecuteUntrustedCode),
      realDockerVerified: Boolean(iso.realDockerVerified),
      sandboxImage: iso.sandboxImage || "hackhub-sandbox:latest",
    },
    timestamp: new Date().toISOString(),
  };
}

function signWorkerRequestHeaders(payload, secret = process.env.EXECUTION_WORKER_SECRET || "") {
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(12).toString("hex");
  const bodyStr = typeof payload === "string" ? payload : JSON.stringify(payload || {});
  const cleanSecret = String(secret || "").trim();
  const sig = cleanSecret
    ? crypto.createHmac("sha256", cleanSecret).update(`${ts}.${nonce}.${bodyStr}`).digest("hex")
    : "";
  return {
    headers: {
      "Content-Type": "application/json",
      ...(cleanSecret ? { "X-Execution-Secret": cleanSecret } : {}),
      "X-Worker-Timestamp": ts,
      "X-Worker-Nonce": nonce,
      ...(sig ? { "X-Worker-Signature": sig } : {}),
    },
    bodyStr,
  };
}

module.exports = {
  ALLOWED_POOL_TYPES,
  KNOWN_SYSTEM_LIBRARIES,
  resolveWorkerPoolType,
  resolveWorkerId,
  getAvailableDiskMb,
  getApprovedSandboxImages,
  validateSandboxImageSelection,
  probeGpuCapabilities,
  probeVerifiedSystemLibraries,
  buildWorkerCapabilityReport,
  signWorkerRequestHeaders,
};
