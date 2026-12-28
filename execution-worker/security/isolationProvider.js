// =============================================
//   HackHub AI Execution Worker — Isolation Provider Abstraction
// =============================================
// Defines a fail-closed provider contract for disposable per-job
// execution environments (container_self microVM, hardened Docker,
// explicit non-production dev fixture, or unavailable).

const fs = require("fs").promises;
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);
const {
  getIsolationCapabilities,
  buildHardenedDockerArgs,
  getDockerCommand,
  getDockerCliEnv,
} = require("./isolationRuntime");
const { redactSecretValues } = require("./envSanitizer");

function formatCleanupWarning(prefix, err, sensitivePaths = []) {
  const rawMsg = err && err.message ? err.message : String(err || "unknown error");
  let sanitized = rawMsg;
  const sortedPaths = sensitivePaths
    .filter((p) => Boolean(p && typeof p === "string"))
    .sort((a, b) => b.length - a.length);
  for (const p of sortedPaths) {
    sanitized = sanitized
      .split(`/private${p}`)
      .join("[SANDBOX_PATH]")
      .split(p)
      .join("[SANDBOX_PATH]");
  }
  sanitized = sanitized
    .replace(/(?:\/private)?\/(?:var\/folders|tmp)\/[^\s'":]+/g, "[TEMP_PATH]")
    .replace(/\b([A-Z0-9_]*(?:SECRET|TOKEN|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH)[A-Z0-9_]*)=([^\s'"]+)/gi, "$1=[REDACTED]");
  sanitized = redactSecretValues(sanitized, []);
  return `${prefix}: ${sanitized.slice(0, 240)}`;
}

const DEFAULT_LIMITS = Object.freeze({
  cpus: "1.0",
  memoryMb: 1024,
  pidsLimit: 128,
  tmpfsMb: 512,
  diskQuotaMb: 250,
  executionTimeoutMs: 180000,
  networkMode: "none",
});

class BaseIsolationProvider {
  constructor(name, capabilities, limits = DEFAULT_LIMITS) {
    this.name = name;
    this.capabilities = capabilities;
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  canExecute() {
    return Boolean(this.capabilities && this.capabilities.canExecuteUntrustedCode === true);
  }

  async prepareJob({ jobRoot }) {
    if (!this.canExecute()) {
      const err = new Error(
        `ENVIRONMENT_UNAVAILABLE: ${this.capabilities?.reason || "Verified isolation provider unavailable."}`
      );
      err.code = "ENVIRONMENT_UNAVAILABLE";
      throw err;
    }
    const sandboxDir = path.join(jobRoot, "repo");
    const sandboxHome = path.join(jobRoot, "home");
    const sandboxTmp = path.join(jobRoot, "tmp");
    await Promise.all([
      fs.mkdir(sandboxDir, { recursive: true, mode: 0o700 }),
      fs.mkdir(sandboxHome, { recursive: true, mode: 0o700 }),
      fs.mkdir(sandboxTmp, { recursive: true, mode: 0o700 }),
    ]);
    const [realSandboxDir, realSandboxHome, realSandboxTmp] = await Promise.all([
      fs.realpath(sandboxDir).catch(() => path.resolve(sandboxDir)),
      fs.realpath(sandboxHome).catch(() => path.resolve(sandboxHome)),
      fs.realpath(sandboxTmp).catch(() => path.resolve(sandboxTmp)),
    ]);
    return {
      sandboxDir: realSandboxDir,
      sandboxHome: realSandboxHome,
      sandboxTmp: realSandboxTmp,
      envFilePath: "",
      provider: this.name,
      mode: this.capabilities.mode,
      isolated: Boolean(this.capabilities.isolated),
      limits: { ...this.limits },
    };
  }

  buildContainerArgs({ image, workspaceDir, cmd, envFilePath = "", containerName = "", detached = false }) {
    if (this.name !== "docker_container") return null;
    return buildHardenedDockerArgs({ image, workspaceDir, cmd, envFilePath, containerName, detached });
  }

  async teardownJob({ jobRoot, envFilePath = "", onWarning = null, _fsRm = fs.rm } = {}) {
    const hostCleanupErrors = [];
    if (envFilePath) {
      await fs.writeFile(envFilePath, "", { mode: 0o600 }).catch(() => {});
      try {
        await _fsRm(envFilePath, { force: true });
      } catch (envRmErr) {
        const msg = formatCleanupWarning("Host env-file cleanup failed", envRmErr, [envFilePath, jobRoot]);
        hostCleanupErrors.push(msg);
      }
    }
    if (jobRoot) {
      try {
        await _fsRm(jobRoot, { recursive: true, force: true });
      } catch (jobRmErr) {
        const msg = formatCleanupWarning("Host workspace cleanup failed", jobRmErr, [jobRoot, envFilePath]);
        hostCleanupErrors.push(msg);
      }
    }
    for (const msg of hostCleanupErrors) {
      console.warn(`[IsolationProvider] ${msg}`);
      if (typeof onWarning === "function") onWarning(msg);
    }
    return {
      ok: hostCleanupErrors.length === 0,
      dockerCleanupError: "",
      hostCleanupErrors,
      errors: [...hostCleanupErrors],
    };
  }
}

class UnavailableProvider extends BaseIsolationProvider {
  constructor(capabilities) {
    super("unavailable", { ...capabilities, mode: capabilities?.mode || "unavailable", isolated: false, canExecuteUntrustedCode: false });
  }
}

class ContainerSelfProvider extends BaseIsolationProvider {
  constructor(capabilities) {
    super("container_self", capabilities);
  }
}

class DockerContainerProvider extends BaseIsolationProvider {
  constructor(capabilities) {
    super("docker_container", capabilities);
  }

  async teardownJob({ jobRoot, envFilePath = "", sandboxDir = "", scratchTmpDir = "", _execFile = null, _fsRm = fs.rm, onWarning = null } = {}) {
    let dockerCleanupError = "";
    if (sandboxDir || scratchTmpDir) {
      const image = process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest";

      const cleanupParts = [];
      if (sandboxDir) {
        cleanupParts.push("find /cleanup -mindepth 1 -depth -exec chmod -R u+rwx {} + 2>/dev/null; find /cleanup -mindepth 1 -delete");
      }
      if (scratchTmpDir) {
        cleanupParts.push("find /cleanup_tmp -mindepth 1 -depth -exec chmod -R u+rwx {} + 2>/dev/null; find /cleanup_tmp -mindepth 1 -delete");
      }
      const cleanupScript = cleanupParts.join("; ");

      const execRunner = typeof _execFile === "function" ? (cmd, args, opts) => new Promise((resolve, reject) => {
        _execFile(cmd, args, opts, (err, stdout, stderr) => err ? reject(err) : resolve({ stdout, stderr }));
      }) : execFileAsync;

      try {
        await execRunner(
          getDockerCommand(),
          [
            "run", "--rm",
            "--network=none",
            "--read-only",
            "--cap-drop=ALL",
            "--cap-add=DAC_OVERRIDE",
            "--cap-add=DAC_READ_SEARCH",
            "--security-opt=no-new-privileges",
            "--pids-limit=64",
            "--memory=128m",
            "--user=0:0",
            ...(sandboxDir ? ["-v", `${sandboxDir}:/cleanup:rw`] : []),
            ...(scratchTmpDir ? ["-v", `${scratchTmpDir}:/cleanup_tmp:rw`] : []),
            "--entrypoint", "sh",
            image,
            "-c", cleanupScript,
          ],
          {
            env: getDockerCliEnv(),
            timeout: 30000,
            maxBuffer: 1024 * 1024,
          }
        );
      } catch (dockerErr) {
        dockerCleanupError = formatCleanupWarning(
          "Docker container cleanup failed (proceeding to host cleanup)",
          dockerErr,
          [jobRoot, envFilePath, sandboxDir, scratchTmpDir]
        );
        console.warn(`[IsolationProvider] ${dockerCleanupError}`);
        if (typeof onWarning === "function") onWarning(dockerCleanupError);
      }
    }

    const hostResult = await super.teardownJob({ jobRoot, envFilePath, onWarning, _fsRm });
    const errors = [
      ...(dockerCleanupError ? [dockerCleanupError] : []),
      ...(Array.isArray(hostResult?.hostCleanupErrors) ? hostResult.hostCleanupErrors : []),
    ];
    return {
      ok: errors.length === 0,
      dockerCleanupError,
      hostCleanupErrors: hostResult?.hostCleanupErrors || [],
      errors,
    };
  }

  async prepareJob(ctx) {
    const prep = await super.prepareJob(ctx);
    // Container UID 10001 accesses per-job workspace and disk-backed scratch through
    // the worker's supplementary group. Keep both private to owner and group.
    await fs.chmod(prep.sandboxDir, 0o2770);
    await fs.chmod(prep.sandboxTmp, 0o2770);
    for (const sub of ["tmp", "npm", "pip", "gocache", "composer"]) {
      const p = path.join(prep.sandboxTmp, sub);
      await fs.mkdir(p, { recursive: true, mode: 0o2770 });
      await fs.chmod(p, 0o2770);
    }
    const envFilePath = path.join(ctx.jobRoot, "container.env");
    await fs.writeFile(
      envFilePath,
      "HOME=/home/hackhub\nTMPDIR=/tmp\nNPM_CONFIG_CACHE=/var/cache/hh-job/npm\nPIP_CACHE_DIR=/var/cache/hh-job/pip\nGRADLE_USER_HOME=/workspace/.gradle-cache\nGRADLE_OPTS=-Djava.io.tmpdir=/workspace/.gradle-cache/tmp\nGOCACHE=/workspace/.hh_go_cache\nGOPATH=/workspace/.hh_gopath\nCARGO_HOME=/workspace/.hh_cargo\nCARGO_TARGET_DIR=/workspace/.hh_cargo_target\nCOMPOSER_CACHE_DIR=/workspace/.hh_composer_cache\nCI=true\nGIT_TERMINAL_PROMPT=0\nPIP_NO_INPUT=1\nNEXT_TELEMETRY_DISABLED=1\nUV_THREADPOOL_SIZE=1\nRAYON_NUM_THREADS=1\nTOKIO_WORKER_THREADS=1\nNODE_OPTIONS=--v8-pool-size=1\n",
      { mode: 0o600 }
    );
    return {
      ...prep,
      envFilePath,
      image: this.capabilities?.sandboxImage || process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest",
    };
  }

  /**
   * Synchronizes host-acquired workspace permissions so non-root sandbox UID 10001
   * accessing the bind-mounted workspace via supplementary group (--group-add)
   * can create dependencies (node_modules, .venv_sandbox) and build outputs inside
   * nested directories without following symlinks or granting world permissions.
   */
  async syncWorkspacePermissions(sandboxDir) {
    return await syncWorkspacePermissions(sandboxDir);
  }
}

async function syncWorkspacePermissions(sandboxDir) {
  if (!sandboxDir || typeof sandboxDir !== "string") {
    throw new Error("sandboxDir is required for syncWorkspacePermissions.");
  }
  const rootResolved = path.resolve(sandboxDir);
  const rootReal = await fs.realpath(rootResolved);
  const workerGid = typeof process.getgid === "function" ? process.getgid() : null;

  const rootStat = await fs.lstat(rootReal);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error("SECURITY_BLOCKED: Sandbox workspace root must be a real directory.");
  }
  if (workerGid !== null && rootStat.gid !== workerGid) {
    await fs.lchown(rootReal, -1, workerGid).catch(() => {});
  }
  await fs.chmod(rootReal, 0o2770);

  const stack = [rootReal];
  while (stack.length > 0) {
    const currentDir = stack.pop();
    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const fullPath = path.resolve(currentDir, entry.name);
      if (!fullPath.startsWith(rootReal + path.sep)) {
        throw new Error(`SECURITY_BLOCKED: Workspace path escapes sandbox root: ${entry.name}`);
      }
      const st = await fs.lstat(fullPath);
      if (st.isSymbolicLink()) continue;
      if (workerGid !== null && st.gid !== workerGid) {
        await fs.lchown(fullPath, -1, workerGid).catch(() => {});
      }
      if (st.isDirectory()) {
        await fs.chmod(fullPath, 0o2770);
        stack.push(fullPath);
      } else if (st.isFile()) {
        const targetMode = (st.mode & 0o100) !== 0 ? 0o770 : 0o660;
        await fs.chmod(fullPath, targetMode);
      }
    }
  }
  return { rootReal };
}

class LocalDevUnisolatedProvider extends BaseIsolationProvider {
  constructor(capabilities) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("LocalDevUnisolatedProvider is forbidden in production.");
    }
    super("local_dev_unisolated", capabilities);
  }
}

/**
 * Resolves the active isolation provider honestly and fail-closed.
 * Never returns an executing provider in production unless real isolation is verified.
 */
function resolveIsolationProvider(explicitCapabilities = null) {
  const cap = explicitCapabilities || getIsolationCapabilities();
  if (!cap || cap.canExecuteUntrustedCode !== true) {
    return new UnavailableProvider(cap || { mode: "unavailable", reason: "Isolation capabilities missing." });
  }
  if (cap.mode === "container_self") {
    const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
    const isHardenedEnv = nodeEnv === "production" || nodeEnv === "staging";
    const configuredMax = process.env.MAX_CONCURRENT_JOBS !== undefined ? Number(process.env.MAX_CONCURRENT_JOBS) : null;
    if ((configuredMax !== null && configuredMax > 1) || (isHardenedEnv && process.env.CONTAINER_SELF_ISOLATION_SCOPE !== "disposable_per_job_microvm")) {
      return new UnavailableProvider({
        ...cap,
        mode: "container_self_shared_uid_rejected",
        isolated: false,
        canExecuteUntrustedCode: false,
        reason: "Shared-UID container_self mode rejected (fail-closed).",
      });
    }
    return new ContainerSelfProvider(cap);
  }
  if (cap.mode === "docker_container") {
    return new DockerContainerProvider(cap);
  }
  if (cap.mode === "local_dev_unisolated" && process.env.NODE_ENV !== "production") {
    return new LocalDevUnisolatedProvider(cap);
  }
  return new UnavailableProvider({
    ...cap,
    mode: "unavailable",
    isolated: false,
    canExecuteUntrustedCode: false,
    reason: "Unverified or disallowed isolation mode rejected (fail-closed).",
  });
}

module.exports = {
  DEFAULT_LIMITS,
  BaseIsolationProvider,
  UnavailableProvider,
  ContainerSelfProvider,
  DockerContainerProvider,
  LocalDevUnisolatedProvider,
  resolveIsolationProvider,
  syncWorkspacePermissions,
};
