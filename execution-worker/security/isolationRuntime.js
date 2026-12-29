// =============================================
//   HackHub AI Execution Worker — Isolation Runtime Verifier
// =============================================
// Attests whether genuine OS/container isolation is available before
// any untrusted repository code is allowed to execute.

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const WORKER_INSTANCE_ID = `${process.pid}_${crypto.randomBytes(6).toString("hex")}`;

function getWorkerInstanceIdentity() {
  return {
    workerPid: process.pid,
    workerInstanceId: WORKER_INSTANCE_ID,
    workerHost: os.hostname(),
  };
}

function isPidAlive(pid) {
  const numericPid = Number(pid);
  if (!Number.isInteger(numericPid) || numericPid <= 0) return true;
  try {
    process.kill(numericPid, 0);
    return true;
  } catch (err) {
    if (err && err.code === "ESRCH") return false;
    // EPERM or any ambiguous OS error fails closed as potentially alive
    return true;
  }
}

function buildWorkerOwnerLabels() {
  const id = getWorkerInstanceIdentity();
  return [
    "--label", `hackhub.worker_pid=${id.workerPid}`,
    "--label", `hackhub.worker_instance=${id.workerInstanceId}`,
    "--label", `hackhub.worker_host=${id.workerHost}`,
  ];
}

function isExecutableFile(candidate) {
  try {
    fs.accessSync(candidate, fs.constants.X_OK);
    return fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function getDockerCommand() {
  const configured = String(process.env.DOCKER_BIN || "").trim();
  return configured || "docker";
}

function resolveDockerBinDir() {
  const configured = String(process.env.DOCKER_BIN || "").trim();
  if (configured && path.isAbsolute(configured)) {
    return path.dirname(configured);
  }
  const pathDirs = String(process.env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean);
  for (const dir of pathDirs) {
    if (isExecutableFile(path.join(dir, "docker"))) return dir;
  }
  const candidateDirs = [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    "/usr/bin",
    ...(process.platform === "darwin" ? ["/Applications/Docker.app/Contents/Resources/bin"] : []),
  ];
  for (const dir of candidateDirs) {
    if (isExecutableFile(path.join(dir, "docker"))) return dir;
  }
  return "";
}

/**
 * Builds an isolated host environment specifically for the host Docker CLI (`docker run/exec/rm/info`)
 * so Docker Desktop (`~/.docker/config.json`, `~/.docker/run/docker.sock`) works without inheriting
 * student `sandboxHome` as `HOME` or leaking HackHub backend/API secrets into child processes.
 */
function getDockerCliEnv(baseEnv = process.env) {
  const allowedKeys = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "TMPDIR",
    "XDG_RUNTIME_DIR",
    "XDG_CONFIG_HOME",
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
    "DOCKER_CONFIG",
    "DOCKER_TLS_VERIFY",
    "DOCKER_CERT_PATH",
    "DOCKER_API_VERSION",
    "DOCKER_BIN",
  ];
  const cliEnv = {};
  for (const k of allowedKeys) {
    if (baseEnv && baseEnv[k] !== undefined && baseEnv[k] !== null && String(baseEnv[k]) !== "") {
      cliEnv[k] = String(baseEnv[k]);
    }
  }
  const resolvedDir = resolveDockerBinDir();
  if (resolvedDir) {
    const existing = String(cliEnv.PATH || "")
      .split(path.delimiter)
      .filter(Boolean);
    if (!existing.includes(resolvedDir)) {
      cliEnv.PATH = [resolvedDir, ...existing].join(path.delimiter);
    }
  }
  return cliEnv;
}

const PROBE_CACHE_TTL_MS = 10000;
let cachedProbeSnapshot = null;

function clearCapabilityCache() {
  cachedProbeSnapshot = null;
}

function probeBinary(bin, args = ["--version"], env = null) {
  try {
    const opts = {
      timeout: 3000,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf-8",
    };
    if (env) opts.env = env;
    const out = execFileSync(bin, args, opts);
    return { available: true, version: String(out || "").trim().split("\n")[0].slice(0, 80) };
  } catch {
    return { available: false, version: "" };
  }
}

function getRuntimeProbes(dockerCmd, sandboxImage, dockerCliEnv, forceRefresh = false) {
  const cacheKey = [
    dockerCmd,
    sandboxImage,
    dockerCliEnv.PATH || "",
    dockerCliEnv.DOCKER_HOST || "",
    dockerCliEnv.DOCKER_CONTEXT || "",
    dockerCliEnv.DOCKER_CONFIG || "",
  ].join("|");
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedProbeSnapshot &&
    cachedProbeSnapshot.key === cacheKey &&
    now - cachedProbeSnapshot.ts < PROBE_CACHE_TTL_MS
  ) {
    return cachedProbeSnapshot.data;
  }

  const dockerCheck = probeBinary(dockerCmd, ["info", "--format", "{{.ServerVersion}}"], dockerCliEnv);
  const sandboxImageCheck = dockerCheck.available
    ? probeBinary(dockerCmd, ["image", "inspect", "--format", "{{.Id}}", sandboxImage], dockerCliEnv)
    : { available: false, version: "" };
  const pythonCheck = probeBinary("python3", ["--version"]);
  const javaCheck = probeBinary("javac", ["-version"]);
  const mvnCheck = probeBinary("mvn", ["-v"]);
  const gradleCheck = probeBinary("gradle", ["-v"]);
  const gitCheck = probeBinary("git", ["--version"]);

  const data = {
    dockerCheck,
    sandboxImageCheck,
    pythonCheck,
    javaCheck,
    mvnCheck,
    gradleCheck,
    gitCheck,
  };
  cachedProbeSnapshot = { key: cacheKey, ts: now, data };
  return data;
}

/**
 * Inspects host/runtime isolation capabilities honestly.
 * Never claims an unisolated Node process or shared-UID multi-tenant container_self is a secure sandbox.
 */
function getIsolationCapabilities({ forceRefresh = false } = {}) {
  const configuredMode = String(process.env.EXECUTION_ISOLATION_MODE || "").trim().toLowerCase();
  const sandboxImage = String(process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest").trim();
  const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
  const isHardenedEnv = nodeEnv === "production" || nodeEnv === "staging";
  const configuredMaxConcurrent =
    process.env.MAX_CONCURRENT_JOBS !== undefined && String(process.env.MAX_CONCURRENT_JOBS).trim() !== ""
      ? Number(process.env.MAX_CONCURRENT_JOBS)
      : null;

  const dockerCmd = getDockerCommand();
  const dockerCliEnv = getDockerCliEnv();
  const {
    dockerCheck,
    sandboxImageCheck,
    pythonCheck,
    javaCheck,
    mvnCheck,
    gradleCheck,
    gitCheck,
  } = getRuntimeProbes(dockerCmd, sandboxImage, dockerCliEnv, forceRefresh);

  // Explicit container_self mode is ONLY valid when operator attests genuine disposable per-job microVM
  // isolation (shared-UID multi-tenant container_self exposes worker /proc/<pid>/environ and temp state).
  const isContainerSelfRequested = configuredMode === "container_self" && process.env.CONTAINER_ISOLATION_VERIFIED === "true";
  const isSingleJobMicroVm = process.env.CONTAINER_SELF_ISOLATION_SCOPE === "disposable_per_job_microvm";
  const isMultiConcurrent = configuredMaxConcurrent !== null && configuredMaxConcurrent > 1;
  const isContainerSelfUnsafeShared = isContainerSelfRequested && (isMultiConcurrent || (isHardenedEnv && !isSingleJobMicroVm));
  const isContainerSelf = isContainerSelfRequested && !isContainerSelfUnsafeShared;

  const isDockerMode = configuredMode === "docker" || (!configuredMode && dockerCheck.available);
  const isDockerExecutorVerified =
    process.env.DOCKER_EXECUTION_VERIFIED === "true" && sandboxImageCheck.available;

  let mode = "unavailable";
  let isolated = false;
  let reason = "";

  if (isDockerMode && dockerCheck.available && isDockerExecutorVerified) {
    mode = "docker_container";
    isolated = true;
  } else if (isDockerMode && dockerCheck.available) {
    mode = "docker_detected_not_verified";
    isolated = false;
    reason = sandboxImageCheck.available
      ? "Docker daemon and sandbox image detected, but DOCKER_EXECUTION_VERIFIED=true is not enabled. Failing closed."
      : `Docker daemon detected, but verified sandbox image '${sandboxImage}' is missing. Failing closed to prevent host execution.`;
  } else if (isContainerSelfUnsafeShared) {
    mode = "container_self_shared_uid_rejected";
    isolated = false;
    reason =
      "Shared-UID container_self mode cannot protect worker secrets (/proc/<pid>/environ) or concurrent jobs from same-UID student processes. Deploy with per-job Docker isolation (EXECUTION_ISOLATION_MODE=docker) or a single-job disposable microVM (CONTAINER_SELF_ISOLATION_SCOPE=disposable_per_job_microvm with MAX_CONCURRENT_JOBS=1).";
  } else if (isContainerSelf) {
    mode = "container_self";
    isolated = true;
  } else if (process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION === "true" && !isHardenedEnv) {
    mode = "local_dev_unisolated";
    isolated = false;
    reason = "Running in explicit local development mode without container/VM isolation (forbidden in production/staging).";
  } else {
    mode = "unavailable";
    isolated = false;
    reason = "No verified OS/container isolation runtime (Docker/gVisor/Firecracker) is available on this execution worker.";
  }

  return {
    mode,
    isolated,
    canExecuteUntrustedCode: isolated || mode === "local_dev_unisolated",
    perJobDockerRunnerWired: true,
    appStartupDockerWrapped: true,
    healthCheckInContainerSupported: true,
    realDockerVerified: Boolean(dockerCheck.available && sandboxImageCheck.available && isDockerExecutorVerified),
    sandboxImage,
    reason,
    runtimes: {
      git: gitCheck.available,
      docker: dockerCheck.available,
      sandboxImage: sandboxImageCheck.available,
      python3: pythonCheck.available,
      javac: javaCheck.available,
      maven: mvnCheck.available,
      gradle: gradleCheck.available,
    },
    versions: {
      node: process.version,
      git: gitCheck.version,
      docker: dockerCheck.version,
      python3: pythonCheck.version,
      javac: javaCheck.version,
    },
  };
}

const DOCKER_EXEC_SENSITIVE_KEY_RE =
  /(SECRET|KEY|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION|DATABASE|MONGO|REDIS|POSTGRES|SQL|AWS|GCP|AZURE|RENDER|VERCEL|RAZORPAY|STRIPE|GITHUB|GITLAB|SSH|PRIVATE|CERT|SIGNING|PYTHON_AI|EXECUTION_WORKER|BACKEND_INTERNAL)/i;

/**
 * Generates hardened `docker run` arguments enforcing read-only rootfs,
 * dropped capabilities, non-root UID, strict resource quotas, and no network.
 * Secrets/environment variables must be passed via `envFilePath` (0600 file),
 * NEVER inline via `-e KEY=VALUE` on argv (visible in /proc/<pid>/cmdline).
 */
const SAFE_GPU_DEVICE_RE = /^(?:all|[0-9]+(?:,[0-9]+)*|device=[0-9]+(?:,[0-9]+)*)$/;

function resolveDockerContainerLimits({
  cpus = "1.0",
  memoryMb = 1024,
  pidsLimit = 128,
  tmpfsMb = 512,
  poolType = "",
  env = process.env,
} = {}) {
  const rawPool = String(poolType || env.WORKER_POOL_TYPE || "standard").trim().toLowerCase();
  const effectivePool = ["standard", "scientific", "gpu"].includes(rawPool) ? rawPool : "standard";
  const hostMemMb = Math.max(512, Math.floor(os.totalmem() / (1024 * 1024)));
  const hostCpus = Math.max(1, os.cpus()?.length || 1);

  const parsePositive = (val) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  let maxAllowedMemMb = Math.min(2048, Math.max(256, Math.floor(hostMemMb * 0.75)));
  let maxAllowedTmpfsMb = 512;
  let maxAllowedCpus = 2.0;
  let maxAllowedPids = 192;

  if (effectivePool === "scientific") {
    const envMem = parsePositive(env.MAX_SCIENTIFIC_MEMORY_MB) || parsePositive(env.MAX_WORKER_MEMORY_MB);
    const envTmpfs = parsePositive(env.MAX_SCIENTIFIC_TMPFS_MB) || parsePositive(env.MAX_WORKER_TMPFS_MB);
    const hostSafeMem = Math.min(4096, Math.max(512, Math.floor(hostMemMb * 0.75)));
    maxAllowedMemMb = envMem > 0 ? Math.min(hostSafeMem, envMem) : hostSafeMem;
    maxAllowedTmpfsMb = envTmpfs > 0 ? Math.min(1024, envTmpfs, Math.floor(hostMemMb * 0.25)) : Math.min(768, Math.floor(hostMemMb * 0.25));
    maxAllowedCpus = Math.min(4.0, Math.max(2.0, hostCpus));
    maxAllowedPids = 192;
  } else if (effectivePool === "gpu") {
    const envMem = parsePositive(env.MAX_GPU_MEMORY_MB) || parsePositive(env.MAX_WORKER_MEMORY_MB);
    const envTmpfs = parsePositive(env.MAX_GPU_TMPFS_MB) || parsePositive(env.MAX_WORKER_TMPFS_MB);
    const hostSafeMem = Math.min(8192, Math.max(1024, Math.floor(hostMemMb * 0.85)));
    maxAllowedMemMb = envMem > 0 ? Math.min(hostSafeMem, envMem) : hostSafeMem;
    maxAllowedTmpfsMb = envTmpfs > 0 ? Math.min(1024, envTmpfs, Math.floor(hostMemMb * 0.25)) : Math.min(1024, Math.floor(hostMemMb * 0.25));
    maxAllowedCpus = Math.min(4.0, Math.max(2.0, hostCpus));
    maxAllowedPids = 256;
  } else {
    const envMem = parsePositive(env.MAX_WORKER_MEMORY_MB);
    const envTmpfs = parsePositive(env.MAX_WORKER_TMPFS_MB);
    const hostSafeMem = Math.min(4096, Math.max(256, Math.floor(hostMemMb * 0.75)));
    maxAllowedMemMb = envMem > 0 ? Math.min(hostSafeMem, envMem) : Math.min(2048, hostSafeMem);
    maxAllowedTmpfsMb = envTmpfs > 0 ? Math.min(1024, envTmpfs, Math.floor(hostMemMb * 0.25)) : 512;
  }

  const envPids = parsePositive(env.MAX_WORKER_PIDS_LIMIT);
  if (envPids > 0) {
    maxAllowedPids = Math.min(maxAllowedPids, Math.max(64, Math.floor(envPids)));
  }

  const envCpus = parsePositive(env.MAX_WORKER_CPUS);
  if (envCpus > 0) {
    maxAllowedCpus = Math.min(maxAllowedCpus, Math.max(0.5, envCpus));
  }

  const safeMemMb = Math.min(maxAllowedMemMb, Math.max(256, Math.round(Number(memoryMb) || 1024)));
  const safeTmpfsMb = Math.min(maxAllowedTmpfsMb, Math.max(128, Math.round(Number(tmpfsMb) || 512)));
  const safePids = Math.min(maxAllowedPids, Math.max(64, Math.round(Number(pidsLimit) || 128)));
  const safeCpusNum = Math.min(maxAllowedCpus, Math.max(0.5, Number(cpus) || 1.0));
  const safeCpus = Number.isInteger(safeCpusNum) ? `${safeCpusNum}.0` : String(safeCpusNum);

  return {
    poolType: effectivePool,
    safeMemMb,
    safeTmpfsMb,
    safePids,
    safeCpus,
    maxAllowedMemMb,
    maxAllowedTmpfsMb,
    maxAllowedCpus,
    maxAllowedPids,
  };
}

function buildHardenedDockerArgs({
  image,
  workspaceDir,
  workdir = "/workspace",
  cmd = [],
  envFilePath = "",
  containerName = "",
  detached = false,
  scratchTmpDir = "",
  cpus = "1.0",
  memoryMb = 1024,
  pidsLimit = 128,
  tmpfsMb = 512,
  poolType = "",
  enableGpu = false,
  gpuDevices = "",
}) {
  if (!image || typeof image !== "string") {
    throw new Error("Container image is required for buildHardenedDockerArgs.");
  }
  if (!workspaceDir || typeof workspaceDir !== "string") {
    throw new Error("workspaceDir is required for buildHardenedDockerArgs.");
  }
  const { safeMemMb, safeTmpfsMb, safePids, safeCpus } = resolveDockerContainerLimits({
    cpus,
    memoryMb,
    pidsLimit,
    tmpfsMb,
    poolType,
  });
  const useDiskScratch = Boolean(scratchTmpDir && typeof scratchTmpDir === "string");

  const args = ["run"];
  if (detached) {
    args.push("-d");
  }
  args.push(
    "--rm",
    "--init",
    "--read-only",
    "--network=none",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=10001:10001",
    ...(typeof process.getgid === "function" ? ["--group-add", String(process.getgid())] : []),
    `--cpus=${safeCpus}`,
    `--memory=${safeMemMb}m`,
    `--memory-swap=${safeMemMb}m`,
    `--pids-limit=${safePids}`,
    "--tmpfs", `/tmp:rw,noexec,nosuid,nodev,mode=1777,size=${safeTmpfsMb}m`,
    "--tmpfs", "/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=128m",
    "-v", `${workspaceDir}:/workspace:rw`,
    ...(useDiskScratch ? ["-v", `${scratchTmpDir}:/var/cache/hh-job:rw`] : []),
    "-w", workdir,
    "-e", "HOME=/home/hackhub",
    "-e", "TMPDIR=/tmp",
    "-e", `NPM_CONFIG_CACHE=${useDiskScratch ? "/var/cache/hh-job/npm" : "/tmp/npm-cache"}`,
    "-e", `PIP_CACHE_DIR=${useDiskScratch ? "/var/cache/hh-job/pip" : "/tmp/pip-cache"}`,
    "-e", "GRADLE_USER_HOME=/workspace/.gradle-cache",
    "-e", "GRADLE_OPTS=-Djava.io.tmpdir=/workspace/.gradle-cache/tmp",
    "-e", `GOCACHE=${useDiskScratch ? "/var/cache/hh-job/gocache/build" : "/workspace/.hh_go_cache"}`,
    "-e", `GOMODCACHE=${useDiskScratch ? "/var/cache/hh-job/gocache/mod" : "/workspace/.hh_gopath/pkg/mod"}`,
    "-e", `GOPATH=${useDiskScratch ? "/var/cache/hh-job/gocache/gopath" : "/workspace/.hh_gopath"}`,
    "-e", `CARGO_HOME=${useDiskScratch ? "/var/cache/hh-job/cargo" : "/workspace/.hh_cargo"}`,
    "-e", "CARGO_TARGET_DIR=/workspace/.hh_cargo_target",
    "-e", `COMPOSER_CACHE_DIR=${useDiskScratch ? "/var/cache/hh-job/composer" : "/workspace/.hh_composer_cache"}`,
    "-e", "CI=true",
    "-e", "GIT_TERMINAL_PROMPT=0",
    "-e", "PIP_NO_INPUT=1",
    ...buildWorkerOwnerLabels()
  );

  if (enableGpu === true) {
    const workerPool = String(process.env.WORKER_POOL_TYPE || "").trim().toLowerCase();
    if (workerPool !== "gpu" || process.env.ENABLE_GPU_WORKER !== "true") {
      throw new Error("GPU container passthrough rejected: worker pool is not verified with ENABLE_GPU_WORKER=true.");
    }
    const cleanGpu = String(gpuDevices || process.env.WORKER_GPU_DEVICES || "all").trim();
    if (!SAFE_GPU_DEVICE_RE.test(cleanGpu)) {
      throw new Error("Invalid WORKER_GPU_DEVICES specification for container GPU passthrough.");
    }
    args.push(`--gpus=${cleanGpu}`);
  }

  if (containerName && typeof containerName === "string") {
    args.push("--name", containerName);
  }
  if (envFilePath && typeof envFilePath === "string") {
    args.push("--env-file", envFilePath);
  }
  args.push(image, ...cmd);
  return args;
}

/**
 * Generates hardened `docker run` arguments strictly for package-manager dependency
 * download (`--ignore-scripts` / `--only-binary=:all:`), attached ONLY to an isolated
 * Docker `--internal` network (`internalNetwork`) routing exclusively through the SSRF-filtered
 * sidecar proxy (`proxyUrl`). Never uses unrestricted `--network=bridge` or `--network=host`.
 */
function buildInstallContainerArgs({
  image,
  workspaceDir,
  workdir = "/workspace",
  cmd = [],
  containerName = "",
  detached = false,
  internalNetwork = "",
  proxyUrl = "",
  scratchTmpDir = "",
  cpus = "1.0",
  memoryMb = 1024,
  pidsLimit = 128,
  tmpfsMb = 512,
  poolType = "",
}) {
  if (!image || !workspaceDir) {
    throw new Error("Container image and workspaceDir are required.");
  }
  const cleanNet = String(internalNetwork || "").trim();
  const cleanProxy = String(proxyUrl || "").trim();
  if (!cleanNet || cleanNet === "bridge" || cleanNet === "host" || cleanNet.startsWith("container:") || !/^https?:\/\/[^/\s]+:\d+$/i.test(cleanProxy)) {
    throw new Error("Isolated --internal Docker network and SSRF proxyUrl are required for install containers (failing closed; bridge/host networks forbidden).");
  }
  const { safeMemMb, safeTmpfsMb, safePids, safeCpus } = resolveDockerContainerLimits({
    cpus,
    memoryMb,
    pidsLimit,
    tmpfsMb,
    poolType,
  });
  const useDiskScratch = Boolean(scratchTmpDir && typeof scratchTmpDir === "string");

  const args = ["run"];
  if (detached) args.push("-d");
  args.push(
    "--rm",
    "--init",
    "--read-only",
    `--network=${cleanNet}`,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=10001:10001",
    ...(typeof process.getgid === "function" ? ["--group-add", String(process.getgid())] : []),
    `--cpus=${safeCpus}`,
    `--memory=${safeMemMb}m`,
    `--memory-swap=${safeMemMb}m`,
    `--pids-limit=${safePids}`,
    "--tmpfs", `/tmp:rw,noexec,nosuid,nodev,mode=1777,size=${safeTmpfsMb}m`,
    "--tmpfs", "/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=128m",
    "-v", `${workspaceDir}:/workspace:rw`,
    ...(useDiskScratch ? ["-v", `${scratchTmpDir}:/var/cache/hh-job:rw`] : []),
    "-w", workdir,
    "-e", "HOME=/home/hackhub",
    "-e", `TMPDIR=${useDiskScratch ? "/var/cache/hh-job/tmp" : "/tmp"}`,
    "-e", `NPM_CONFIG_CACHE=${useDiskScratch ? "/var/cache/hh-job/npm" : "/tmp/npm-cache"}`,
    "-e", `PIP_CACHE_DIR=${useDiskScratch ? "/var/cache/hh-job/pip" : "/tmp/pip-cache"}`,
    "-e", `GOMODCACHE=${useDiskScratch ? "/var/cache/hh-job/gocache/mod" : "/workspace/.hh_gopath/pkg/mod"}`,
    "-e", `GOCACHE=${useDiskScratch ? "/var/cache/hh-job/gocache/build" : "/workspace/.hh_go_cache"}`,
    "-e", `GOPATH=${useDiskScratch ? "/var/cache/hh-job/gocache/gopath" : "/workspace/.hh_gopath"}`,
    "-e", `CARGO_HOME=${useDiskScratch ? "/var/cache/hh-job/cargo" : "/workspace/.hh_cargo"}`,
    "-e", "CARGO_TARGET_DIR=/workspace/.hh_cargo_target",
    "-e", `COMPOSER_CACHE_DIR=${useDiskScratch ? "/var/cache/hh-job/composer" : "/tmp/composer-cache"}`,
    "-e", `GOPROXY=https://proxy.golang.org`,
    "-e", "CI=true",
    "-e", `HTTP_PROXY=${cleanProxy}`,
    "-e", `HTTPS_PROXY=${cleanProxy}`,
    "-e", `http_proxy=${cleanProxy}`,
    "-e", `https_proxy=${cleanProxy}`,
    "-e", `NPM_CONFIG_PROXY=${cleanProxy}`,
    "-e", `NPM_CONFIG_HTTPS_PROXY=${cleanProxy}`,
    "-e", "NPM_CONFIG_REGISTRY=https://registry.npmjs.org",
    "-e", "NPM_CONFIG_USERCONFIG=/dev/null",
    "-e", "NPM_CONFIG_IGNORE_SCRIPTS=true",
    "-e", "NPM_CONFIG_AUDIT=false",
    "-e", "NPM_CONFIG_FUND=false",
    "-e", "PNPM_CONFIG_IGNORE_SCRIPTS=true",
    "-e", "YARN_ENABLE_SCRIPTS=false",
    "-e", "YARN_NPM_REGISTRY_SERVER=https://registry.npmjs.org",
    "-e", `YARN_HTTP_PROXY=${cleanProxy}`,
    "-e", `YARN_HTTPS_PROXY=${cleanProxy}`,
    "-e", `PIP_PROXY=${cleanProxy}`,
    "-e", "PIP_CONFIG_FILE=/dev/null",
    "-e", "PIP_INDEX_URL=https://pypi.org/simple",
    "-e", "PIP_NO_INPUT=1",
    ...buildWorkerOwnerLabels()
  );
  if (containerName) args.push("--name", containerName);
  args.push(image, ...cmd);
  return args;
}

/**
 * Builds `docker exec` arguments to run a command or app startup inside an already
 * running hardened per-job container (`--network=none`, `--read-only`, `--cap-drop=ALL`).
 * Strips any potentially sensitive variable names so secrets cannot leak into argv.
 */
function buildDockerExecArgs({
  containerName,
  workdir = "/workspace",
  cmd = [],
  env = {},
}) {
  if (!containerName || typeof containerName !== "string") {
    throw new Error("containerName is required for buildDockerExecArgs.");
  }
  if (!Array.isArray(cmd) || cmd.length === 0) {
    throw new Error("cmd array is required for buildDockerExecArgs.");
  }
  const args = ["exec", "--workdir", workdir];
  for (const [k, v] of Object.entries(env || {})) {
    if (!k || k.startsWith("__") || DOCKER_EXEC_SENSITIVE_KEY_RE.test(k)) continue;
    if (v === undefined || v === null) continue;
    args.push("-e", `${k}=${String(v)}`);
  }
  args.push(containerName, ...cmd);
  return args;
}

module.exports = {
  getIsolationCapabilities,
  clearCapabilityCache,
  getWorkerInstanceIdentity,
  isPidAlive,
  buildWorkerOwnerLabels,
  buildHardenedDockerArgs,
  buildInstallContainerArgs,
  buildDockerExecArgs,
  resolveDockerContainerLimits,
  getDockerCommand,
  resolveDockerBinDir,
  getDockerCliEnv,
};
