// =============================================
//   HackHub AI Execution Worker — Isolation Runtime Verifier
// =============================================
// Attests whether genuine OS/container isolation is available before
// any untrusted repository code is allowed to execute.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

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

/**
 * Inspects host/runtime isolation capabilities honestly.
 * Never claims an unisolated Node process is a secure sandbox.
 */
function getIsolationCapabilities() {
  const configuredMode = String(process.env.EXECUTION_ISOLATION_MODE || "").trim().toLowerCase();
  const sandboxImage = String(process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest").trim();
  const dockerCmd = getDockerCommand();
  const dockerCliEnv = getDockerCliEnv();
  const dockerCheck = probeBinary(dockerCmd, ["info", "--format", "{{.ServerVersion}}"], dockerCliEnv);
  const sandboxImageCheck = dockerCheck.available
    ? probeBinary(dockerCmd, ["image", "inspect", "--format", "{{.Id}}", sandboxImage], dockerCliEnv)
    : { available: false, version: "" };
  const pythonCheck = probeBinary("python3", ["--version"]);
  const javaCheck = probeBinary("javac", ["-version"]);
  const mvnCheck = probeBinary("mvn", ["-v"]);
  const gradleCheck = probeBinary("gradle", ["-v"]);
  const gitCheck = probeBinary("git", ["--version"]);

  // Explicit container_self mode is ONLY valid when operator attests worker itself
  // runs inside a disposable/isolated microVM or container boundary.
  const isContainerSelf = configuredMode === "container_self" && process.env.CONTAINER_ISOLATION_VERIFIED === "true";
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
  } else if (isContainerSelf) {
    mode = "container_self";
    isolated = true;
  } else if (process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION === "true" && process.env.NODE_ENV !== "production") {
    mode = "local_dev_unisolated";
    isolated = false;
    reason = "Running in explicit local development mode without container/VM isolation (forbidden in production).";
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
function buildHardenedDockerArgs({
  image,
  workspaceDir,
  workdir = "/workspace",
  cmd = [],
  envFilePath = "",
  containerName = "",
  detached = false,
}) {
  if (!image || typeof image !== "string") {
    throw new Error("Container image is required for buildHardenedDockerArgs.");
  }
  if (!workspaceDir || typeof workspaceDir !== "string") {
    throw new Error("workspaceDir is required for buildHardenedDockerArgs.");
  }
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
    "--cpus=1.0",
    "--memory=1024m",
    "--memory-swap=1024m",
    "--pids-limit=128",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,mode=1777,size=512m",
    "--tmpfs", "/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=128m",
    "-v", `${workspaceDir}:/workspace:rw`,
    "-w", workdir,
    "-e", "HOME=/home/hackhub",
    "-e", "TMPDIR=/tmp",
    "-e", "GRADLE_USER_HOME=/workspace/.gradle-cache",
    "-e", "GRADLE_OPTS=-Djava.io.tmpdir=/workspace/.gradle-cache/tmp",
    "-e", "CI=true",
    "-e", "GIT_TERMINAL_PROMPT=0",
    "-e", "PIP_NO_INPUT=1"
  );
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
 * download (`--ignore-scripts` / `--only-binary=:all:`), used ONLY when
 * EXECUTION_ALLOW_INSTALL_NETWORK=true before the `--network=none` runtime container starts.
 * All rootfs, capability, user, CPU/memory/PIDs, and noexec limits remain enforced.
 */
function buildInstallContainerArgs({
  image,
  workspaceDir,
  workdir = "/workspace",
  cmd = [],
  containerName = "",
  detached = false,
}) {
  if (!image || !workspaceDir) {
    throw new Error("Container image and workspaceDir are required.");
  }
  const args = ["run"];
  if (detached) args.push("-d");
  args.push(
    "--rm",
    "--init",
    "--read-only",
    "--network=bridge",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--user=10001:10001",
    "--cpus=1.0",
    "--memory=1024m",
    "--memory-swap=1024m",
    "--pids-limit=128",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,mode=1777,size=512m",
    "--tmpfs", "/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=128m",
    "-v", `${workspaceDir}:/workspace:rw`,
    "-w", workdir,
    "-e", "HOME=/home/hackhub",
    "-e", "TMPDIR=/tmp",
    "-e", "CI=true",
    "-e", "NPM_CONFIG_IGNORE_SCRIPTS=true",
    "-e", "NPM_CONFIG_AUDIT=false",
    "-e", "NPM_CONFIG_FUND=false",
    "-e", "PIP_NO_INPUT=1"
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
  buildHardenedDockerArgs,
  buildInstallContainerArgs,
  buildDockerExecArgs,
  getDockerCommand,
  resolveDockerBinDir,
  getDockerCliEnv,
};
