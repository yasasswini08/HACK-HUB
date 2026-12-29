// =============================================
//   HackHub AI Execution Worker — Isolation Provider Abstraction
// =============================================
// Defines a fail-closed provider contract for disposable per-job
// execution environments (container_self microVM, hardened Docker,
// explicit non-production dev fixture, or unavailable).

const fs = require("fs").promises;
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);
const {
  getIsolationCapabilities,
  getWorkerInstanceIdentity,
  isPidAlive,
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

const HACKHUB_ORPHAN_CONTAINER_RE = /^hh_(?:job|px)_[a-zA-Z0-9_-]+$/;
const HACKHUB_ORPHAN_NETWORK_RE = /^hh_int_[a-zA-Z0-9_-]+$/;
const HACKHUB_ORPHAN_JOB_DIR_RE = /^job_[a-zA-Z0-9_-]+$/;

function parseOwnerLabelsOutput(stdout) {
  const parts = String(stdout || "").trim().split("\t");
  if (parts.length < 3) return null;
  const pidNum = Number(parts[0]);
  const instanceId = String(parts[1] || "").trim();
  const workerHost = String(parts[2] || "").trim();
  if (
    !Number.isInteger(pidNum) ||
    pidNum <= 0 ||
    !instanceId ||
    instanceId === "<no value>" ||
    !workerHost ||
    workerHost === "<no value>"
  ) {
    return null;
  }
  return { workerPid: pidNum, workerInstanceId: instanceId, workerHost };
}

async function readSafeJsonNoSymlink(filePath, _fs = fs) {
  try {
    const lst = await _fs.lstat(filePath);
    if (!lst || lst.isSymbolicLink() || !lst.isFile()) return null;
    const raw = await _fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch (_) {
    return null;
  }
}

async function registerWorkerInstanceRecord({
  tempBase = path.join(os.tmpdir(), "hackhub-sandboxes"),
  workerIdentity = getWorkerInstanceIdentity(),
  _fs = fs,
} = {}) {
  try {
    const workersDir = path.join(tempBase, ".workers");
    await _fs.mkdir(workersDir, { recursive: true, mode: 0o700 });
    const recordPath = path.join(workersDir, `${workerIdentity.workerInstanceId}.json`);
    await _fs.writeFile(
      recordPath,
      JSON.stringify({ ...workerIdentity, startedAt: Date.now() }),
      { mode: 0o600 }
    );
    return recordPath;
  } catch (_) {
    return "";
  }
}

async function unregisterWorkerInstanceRecord({
  tempBase = path.join(os.tmpdir(), "hackhub-sandboxes"),
  workerIdentity = getWorkerInstanceIdentity(),
  _fs = fs,
} = {}) {
  try {
    const recordPath = path.join(tempBase, ".workers", `${workerIdentity.workerInstanceId}.json`);
    await _fs.rm(recordPath, { force: true });
  } catch (_) {}
}

function evaluateResourceOwnership(ownerMeta, resourceLabel, currentWorker, isPidAliveFn, activeWorkerRecords) {
  if (!ownerMeta || typeof ownerMeta !== "object") {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': worker ownership metadata missing.`,
    };
  }
  const ownerPid = Number(ownerMeta.workerPid);
  const ownerInstance = String(ownerMeta.workerInstanceId || "").trim();
  const ownerHost = String(ownerMeta.workerHost || "").trim();
  if (!Number.isInteger(ownerPid) || ownerPid <= 0 || !ownerInstance || !ownerHost) {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': incomplete worker ownership metadata.`,
    };
  }
  if (ownerHost !== currentWorker.workerHost) {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': owner host '${ownerHost}' does not match local host '${currentWorker.workerHost}'.`,
    };
  }
  if (ownerInstance === currentWorker.workerInstanceId) {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': owned by active current worker instance.`,
    };
  }
  const peerRecord = activeWorkerRecords.get(ownerInstance);
  if (peerRecord && isPidAliveFn(peerRecord.workerPid)) {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': peer worker instance '${ownerInstance}' (pid=${peerRecord.workerPid}) is active.`,
    };
  }
  if (isPidAliveFn(ownerPid)) {
    return {
      safeToRemove: false,
      reason: `Skipped cleanup for '${resourceLabel}': owner worker process (pid=${ownerPid}, instance=${ownerInstance}) is still alive or state unverified.`,
    };
  }
  return { safeToRemove: true, deadInstanceId: ownerInstance };
}

/**
 * Safely removes orphaned HackHub-only containers (`hh_job_*`, `hh_px_*`),
 * internal networks (`hh_int_*`), and per-job host scratch folders (`job_*`)
 * ONLY when verified dead same-host worker ownership is established (fail-closed otherwise).
 * Intended ONLY for standalone worker startup.
 */
async function cleanupOrphanedSandboxResources({
  isolation = null,
  tempBase = path.join(os.tmpdir(), "hackhub-sandboxes"),
  currentWorker = getWorkerInstanceIdentity(),
  _isPidAlive = isPidAlive,
  _execFile = null,
  _fs = fs,
  logger = console,
} = {}) {
  const cap = isolation || getIsolationCapabilities();
  const execRunner =
    typeof _execFile === "function"
      ? (cmd, args, opts) =>
          new Promise((resolve, reject) => {
            _execFile(cmd, args, opts, (err, stdout, stderr) =>
              err ? reject(err) : resolve({ stdout, stderr })
            );
          })
      : execFileAsync;

  const removedContainers = [];
  const skippedContainers = [];
  const removedNetworks = [];
  const skippedNetworks = [];
  const removedTempDirs = [];
  const skippedTempDirs = [];
  const deadWorkerInstances = new Set();
  const warnings = [];
  const dockerModeActive = Boolean(cap && cap.mode === "docker_container" && cap.canExecuteUntrustedCode);

  const activeWorkerRecords = new Map();
  const workersDir = path.join(tempBase, ".workers");
  try {
    const workerFiles = await _fs.readdir(workersDir, { withFileTypes: true }).catch(() => []);
    for (const wf of workerFiles) {
      if (!wf || wf.isSymbolicLink() || !wf.isFile() || !wf.name.endsWith(".json")) continue;
      const rec = await readSafeJsonNoSymlink(path.join(workersDir, wf.name), _fs);
      if (rec && rec.workerInstanceId) {
        activeWorkerRecords.set(String(rec.workerInstanceId), rec);
      }
    }
  } catch (_) {}

  if (dockerModeActive) {
    const dockerCmd = getDockerCommand();
    const dockerEnv = getDockerCliEnv();

    try {
      const { stdout: psOut } = await execRunner(
        dockerCmd,
        ["ps", "-a", "--format", "{{.Names}}"],
        { env: dockerEnv, timeout: 10000, maxBuffer: 1024 * 1024 }
      );
      const containerNames = String(psOut || "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((name) => HACKHUB_ORPHAN_CONTAINER_RE.test(name));

      for (const containerName of containerNames) {
        let ownerMeta = null;
        try {
          const { stdout: inspectOut } = await execRunner(
            dockerCmd,
            [
              "inspect",
              "--format",
              '{{index .Config.Labels "hackhub.worker_pid"}}\t{{index .Config.Labels "hackhub.worker_instance"}}\t{{index .Config.Labels "hackhub.worker_host"}}',
              containerName,
            ],
            { env: dockerEnv, timeout: 10000, maxBuffer: 256 * 1024 }
          );
          ownerMeta = parseOwnerLabelsOutput(inspectOut);
        } catch (inspErr) {
          skippedContainers.push(containerName);
          warnings.push(formatCleanupWarning(`Skipped cleanup for container '${containerName}' (inspect failed)`, inspErr, [tempBase]));
          continue;
        }
        const decision = evaluateResourceOwnership(ownerMeta, `container:${containerName}`, currentWorker, _isPidAlive, activeWorkerRecords);
        if (!decision.safeToRemove) {
          skippedContainers.push(containerName);
          warnings.push(decision.reason);
          continue;
        }
        try {
          await execRunner(dockerCmd, ["rm", "-f", containerName], {
            env: dockerEnv,
            timeout: 15000,
            maxBuffer: 512 * 1024,
          });
          removedContainers.push(containerName);
          if (decision.deadInstanceId) deadWorkerInstances.add(decision.deadInstanceId);
        } catch (rmErr) {
          warnings.push(formatCleanupWarning(`Orphan container cleanup failed (${containerName})`, rmErr, [tempBase]));
        }
      }
    } catch (psErr) {
      warnings.push(formatCleanupWarning("Orphan container scan failed", psErr, [tempBase]));
    }

    try {
      const { stdout: netOut } = await execRunner(
        dockerCmd,
        ["network", "ls", "--format", "{{.Name}}"],
        { env: dockerEnv, timeout: 10000, maxBuffer: 1024 * 1024 }
      );
      const networkNames = String(netOut || "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((name) => HACKHUB_ORPHAN_NETWORK_RE.test(name));

      for (const networkName of networkNames) {
        let ownerMeta = null;
        try {
          const { stdout: inspectOut } = await execRunner(
            dockerCmd,
            [
              "network",
              "inspect",
              "--format",
              '{{index .Labels "hackhub.worker_pid"}}\t{{index .Labels "hackhub.worker_instance"}}\t{{index .Labels "hackhub.worker_host"}}',
              networkName,
            ],
            { env: dockerEnv, timeout: 10000, maxBuffer: 256 * 1024 }
          );
          ownerMeta = parseOwnerLabelsOutput(inspectOut);
        } catch (inspErr) {
          skippedNetworks.push(networkName);
          warnings.push(formatCleanupWarning(`Skipped cleanup for network '${networkName}' (inspect failed)`, inspErr, [tempBase]));
          continue;
        }
        const decision = evaluateResourceOwnership(ownerMeta, `network:${networkName}`, currentWorker, _isPidAlive, activeWorkerRecords);
        if (!decision.safeToRemove) {
          skippedNetworks.push(networkName);
          warnings.push(decision.reason);
          continue;
        }
        try {
          await execRunner(dockerCmd, ["network", "rm", networkName], {
            env: dockerEnv,
            timeout: 10000,
            maxBuffer: 512 * 1024,
          });
          removedNetworks.push(networkName);
          if (decision.deadInstanceId) deadWorkerInstances.add(decision.deadInstanceId);
        } catch (netRmErr) {
          warnings.push(formatCleanupWarning(`Orphan network cleanup failed (${networkName})`, netRmErr, [tempBase]));
        }
      }
    } catch (netErr) {
      warnings.push(formatCleanupWarning("Orphan network scan failed", netErr, [tempBase]));
    }
  }

  try {
    const entries = await _fs.readdir(tempBase, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry || entry.isSymbolicLink() || !entry.isDirectory()) continue;
      if (!HACKHUB_ORPHAN_JOB_DIR_RE.test(entry.name)) continue;
      const jobDirPath = path.join(tempBase, entry.name);
      const ownerMeta = await readSafeJsonNoSymlink(path.join(jobDirPath, ".worker_owner.json"), _fs);
      const decision = evaluateResourceOwnership(ownerMeta, `tempDir:${entry.name}`, currentWorker, _isPidAlive, activeWorkerRecords);
      if (!decision.safeToRemove) {
        skippedTempDirs.push(entry.name);
        warnings.push(decision.reason);
        continue;
      }
      try {
        await _fs.rm(jobDirPath, { recursive: true, force: true });
        removedTempDirs.push(entry.name);
        if (decision.deadInstanceId) deadWorkerInstances.add(decision.deadInstanceId);
      } catch (dirErr) {
        if (dockerModeActive) {
          const dockerProvider = new DockerContainerProvider(cap);
          const teardownRes = await dockerProvider.teardownJob({
            jobRoot: jobDirPath,
            sandboxDir: path.join(jobDirPath, "repo"),
            scratchTmpDir: path.join(jobDirPath, "tmp"),
            envFilePath: path.join(jobDirPath, "container.env"),
            _execFile,
            _fsRm: _fs.rm,
          });
          if (teardownRes.ok) {
            removedTempDirs.push(entry.name);
            if (decision.deadInstanceId) deadWorkerInstances.add(decision.deadInstanceId);
            continue;
          }
          warnings.push(...(teardownRes.errors || []));
        } else {
          warnings.push(formatCleanupWarning(`Orphan sandbox dir cleanup failed (${entry.name})`, dirErr, [jobDirPath, tempBase]));
        }
      }
    }
  } catch (scanErr) {
    warnings.push(formatCleanupWarning("Orphan sandbox temp scan failed", scanErr, [tempBase]));
  }

  for (const deadId of deadWorkerInstances) {
    if (!/^[a-zA-Z0-9_-]+$/.test(deadId)) continue;
    await _fs.rm(path.join(workersDir, `${deadId}.json`), { force: true }).catch(() => {});
  }

  if (removedContainers.length > 0 || removedNetworks.length > 0 || removedTempDirs.length > 0) {
    logger.log(
      `[ExecutionWorker] Startup orphan cleanup removed ${removedContainers.length} container(s), ${removedNetworks.length} network(s), ${removedTempDirs.length} temp dir(s).`
    );
  }
  for (const w of warnings) {
    logger.warn(`[ExecutionWorker] ${w}`);
  }

  return {
    removedContainers,
    skippedContainers,
    removedNetworks,
    skippedNetworks,
    removedTempDirs,
    skippedTempDirs,
    warnings,
  };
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
  registerWorkerInstanceRecord,
  unregisterWorkerInstanceRecord,
  cleanupOrphanedSandboxResources,
};
