// =============================================
//   HackHub AI Execution Worker — Process Manager
// =============================================
// Controls isolated execution of child commands with bounded timeouts,
// memory/output protection, process group separation, and tree-kill.

const { spawn, execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { getSanitizedEnv, redactSecretValues } = require("./envSanitizer");
const {
  buildHardenedDockerArgs,
  buildInstallContainerArgs,
  buildDockerExecArgs,
  getDockerCommand,
  getDockerCliEnv,
} = require("./isolationRuntime");

// Active jobs and their associated process group PIDs / Docker container names / networks / cleanup promises
const activeProcessesByJob = new Map();
const activeContainersByJob = new Map();
const activeNetworksByJob = new Map();
const jobRemovalPromises = new Map();

function canonicalizeWithMissingLeaf(targetPath) {
  const abs = path.resolve(targetPath);
  const trailing = [];
  let cur = abs;
  while (true) {
    try {
      const realCur = fs.realpathSync(cur);
      return trailing.length > 0 ? path.join(realCur, ...trailing.reverse()) : realCur;
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      trailing.push(path.basename(cur));
      cur = parent;
    }
  }
}

function mapWorkspacePath(value, workspaceDir) {
  if (!value || !workspaceDir || typeof value !== "string") return value;
  const resolvedRoot = path.resolve(workspaceDir);
  const realRoot = canonicalizeWithMissingLeaf(resolvedRoot);
  if (value === workspaceDir || path.resolve(value) === resolvedRoot) {
    return "/workspace";
  }
  const absVal = path.isAbsolute(value) ? path.resolve(value) : "";
  if (absVal) {
    if (absVal.startsWith(resolvedRoot + path.sep)) {
      const rel = path.relative(resolvedRoot, absVal).split(path.sep).join("/");
      return path.posix.join("/workspace", rel);
    }
    const realVal = canonicalizeWithMissingLeaf(absVal);
    if (realVal === realRoot) {
      return "/workspace";
    }
    if (realVal.startsWith(realRoot + path.sep)) {
      const rel = path.relative(realRoot, realVal).split(path.sep).join("/");
      return path.posix.join("/workspace", rel);
    }
  }
  return value;
}

function buildContainerName(jobId = "job", prefix = "hh_exec") {
  const safeJob = String(jobId || "job").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 24) || "job";
  return `${prefix}_${safeJob}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildDockerCommandInvocation({ command, args = [], cwd = "", dockerConfig, jobId = null, env = {}, detached = false }) {
  const workspaceDir = dockerConfig.workspaceDir;
  let containerWorkdir = "/workspace";
  if (cwd) {
    const mappedCwd = mapWorkspacePath(cwd, workspaceDir);
    if (mappedCwd.startsWith("/workspace")) containerWorkdir = mappedCwd;
  }
  const mappedCmd = mapWorkspacePath(command, workspaceDir);
  const mappedArgs = (args || []).map((a) => mapWorkspacePath(String(a), workspaceDir));

  if (dockerConfig.containerName) {
    const containerName = dockerConfig.containerName;
    const execEnv = {};
    for (const key of [
      "PORT",
      "SERVER_PORT",
      "API_URL",
      "VITE_API_URL",
      "NEXT_PUBLIC_API_URL",
      "HOST",
      "NEXT_TELEMETRY_DISABLED",
      "NODE_OPTIONS",
      "PYTHONUNBUFFERED",
      "GRADIO_SERVER_NAME",
      "GRADIO_SERVER_PORT",
      "UV_THREADPOOL_SIZE",
      "RAYON_NUM_THREADS",
      "TOKIO_WORKER_THREADS",
      "GRADLE_USER_HOME",
      "GOENV",
      "GOPATH",
      "GOCACHE",
      "GOMODCACHE",
      "GOTMPDIR",
      "GIN_MODE",
      "CARGO_TARGET_DIR",
      "CARGO_HOME",
      "BUNDLE_PATH",
      "BUNDLE_USER_HOME",
      "RACK_ENV",
      "COMPOSER_CACHE_DIR",
      "COMPOSER_HOME",
      "NITRO_PORT",
      "NITRO_HOST",
    ]) {
      if (env && env[key] !== undefined && env[key] !== null) {
        execEnv[key] = env[key];
      }
    }
    const execArgs = buildDockerExecArgs({
      containerName,
      workdir: containerWorkdir,
      cmd: [mappedCmd, ...mappedArgs],
      env: execEnv,
    });
    return { command: getDockerCommand(), args: execArgs, containerName, isExec: true };
  }

  const containerName = buildContainerName(jobId || dockerConfig.jobId);
  const argsBuilder = dockerConfig.installNetwork ? buildInstallContainerArgs : buildHardenedDockerArgs;
  const dockerArgs = argsBuilder({
    image: dockerConfig.image || "hackhub-sandbox:latest",
    workspaceDir,
    scratchTmpDir: dockerConfig.scratchTmpDir || "",
    workdir: containerWorkdir,
    envFilePath: dockerConfig.envFilePath || "",
    containerName,
    cpus: dockerConfig.cpus,
    memoryMb: dockerConfig.memoryMb,
    pidsLimit: dockerConfig.pidsLimit,
    tmpfsMb: dockerConfig.tmpfsMb,
    poolType: dockerConfig.workerPool || "",
    detached,
    internalNetwork: dockerConfig.internalNetwork || "",
    proxyUrl: dockerConfig.proxyUrl || "",
    cmd: [mappedCmd, ...mappedArgs],
  });
  return { command: getDockerCommand(), args: dockerArgs, containerName, isExec: false };
}

function trackJobRemoval(jobId, promise) {
  if (!jobId || !promise) return promise;
  if (!jobRemovalPromises.has(jobId)) jobRemovalPromises.set(jobId, new Set());
  const set = jobRemovalPromises.get(jobId);
  set.add(promise);
  promise.finally(() => {
    set.delete(promise);
    if (set.size === 0) jobRemovalPromises.delete(jobId);
  });
  return promise;
}

function registerContainerName(jobId, containerName) {
  if (!jobId || !containerName) return;
  if (!activeContainersByJob.has(jobId)) activeContainersByJob.set(jobId, new Set());
  activeContainersByJob.get(jobId).add(containerName);
}

function registerNetworkName(jobId, networkName) {
  if (!jobId || !networkName) return;
  if (!activeNetworksByJob.has(jobId)) activeNetworksByJob.set(jobId, new Set());
  activeNetworksByJob.get(jobId).add(networkName);
}

const inFlightContainerRemovals = new Map();
const inFlightNetworkRemovals = new Map();

function removeDockerNetwork(networkName, execFn = execFile) {
  if (!networkName) return Promise.resolve();
  if (inFlightNetworkRemovals.has(networkName)) {
    return inFlightNetworkRemovals.get(networkName);
  }
  const dockerCmd = getDockerCommand();
  const dockerCliEnv = getDockerCliEnv();
  const isRealDocker = execFn === execFile;
  const p = new Promise((resolve) => {
    try {
      execFn(dockerCmd, ["network", "rm", networkName], { timeout: 5000, env: dockerCliEnv }, () => {
        resolve();
      });
      if (!isRealDocker) return;
    } catch (_) {
      resolve();
    }
  }).finally(() => {
    inFlightNetworkRemovals.delete(networkName);
  });
  inFlightNetworkRemovals.set(networkName, p);
  return p;
}

function removeDockerContainer(containerName, execFn = execFile) {
  if (!containerName) return Promise.resolve();
  if (inFlightContainerRemovals.has(containerName)) {
    return inFlightContainerRemovals.get(containerName);
  }
  const dockerCmd = getDockerCommand();
  const dockerCliEnv = getDockerCliEnv();
  const isRealDocker = execFn === execFile;
  const p = new Promise((resolve) => {
    const startMs = Date.now();
    const waitUntilGone = () => {
      if (!isRealDocker || Date.now() - startMs > 5000) return resolve();
      try {
        execFn(dockerCmd, ["inspect", containerName], { timeout: 2000, env: dockerCliEnv }, (insErr) => {
          if (insErr) return resolve();
          setTimeout(waitUntilGone, 120);
        });
      } catch (_) {
        resolve();
      }
    };

    try {
      execFn(dockerCmd, ["rm", "-f", containerName], { timeout: 5000, env: dockerCliEnv }, (rmErr, _stdout, stderr) => {
        if (!isRealDocker) return resolve();
        const msg = `${rmErr?.message || ""} ${stderr || ""}`;
        if (/no such container|not found/i.test(msg)) {
          return resolve();
        }
        waitUntilGone();
      });
    } catch (_) {
      resolve();
    }
  }).finally(() => {
    inFlightContainerRemovals.delete(containerName);
  });
  inFlightContainerRemovals.set(containerName, p);
  return p;
}

function assertExecutionEnvironmentSafe(dockerConfig, command) {
  if (dockerConfig && dockerConfig.enabled) return;
  if (command === "git" || command === "docker") return;
  const nodeEnv = String(process.env.NODE_ENV || "").trim().toLowerCase();
  if (nodeEnv === "production" || nodeEnv === "staging") {
    const isContainerSelf =
      String(process.env.EXECUTION_ISOLATION_MODE || "").trim().toLowerCase() === "container_self" &&
      process.env.CONTAINER_ISOLATION_VERIFIED === "true" &&
      process.env.CONTAINER_SELF_ISOLATION_SCOPE === "disposable_per_job_microvm" &&
      Number(process.env.MAX_CONCURRENT_JOBS || 1) === 1;
    if (!isContainerSelf) {
      throw new Error(
        "ENVIRONMENT_UNAVAILABLE: Refusing to execute student command directly on host without verified Docker or disposable single-job container_self microVM isolation."
      );
    }
  }
}

/**
 * Starts one long-lived hardened container session for an entire job (`docker run -d ...`)
 * so install, build, test, app startup, and in-container health probing all share
 * the same `--network=none`, `--read-only`, `--cap-drop=ALL`, non-root sandbox.
 */
async function startContainerSession({
  image,
  workspaceDir,
  scratchTmpDir = "",
  envFilePath = "",
  jobId = "job",
  cpus,
  memoryMb,
  pidsLimit,
  tmpfsMb,
  poolType = "",
  enableGpu = false,
  gpuDevices = "",
  initTimeoutMs = 20000,
  _spawn = spawn,
  _execFile = execFile,
} = {}) {
  const containerName = buildContainerName(jobId, "hh_job");
  const args = buildHardenedDockerArgs({
    image: image || "hackhub-sandbox:latest",
    workspaceDir,
    scratchTmpDir,
    workdir: "/workspace",
    envFilePath,
    containerName,
    cpus,
    memoryMb,
    pidsLimit,
    tmpfsMb,
    poolType,
    enableGpu,
    gpuDevices,
    detached: true,
    cmd: ["sh", "-c", "trap 'exit 0' TERM INT; while true; do sleep 1; done"],
  });

  registerContainerName(jobId, containerName);

  const initRes = await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const child = _spawn(getDockerCommand(), args, {
      env: getDockerCliEnv(),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    registerJobProcess(jobId, child);
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      if (child && child.pid) killProcessTree(child.pid);
      finish({ exitCode: 1, stdout: "", stderr: `Timed out starting Docker container session after ${Math.round(initTimeoutMs / 1000)}s.` });
    }, initTimeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    if (child.stdout) child.stdout.on("data", (c) => { stdout += c.toString(); });
    if (child.stderr) child.stderr.on("data", (c) => { stderr += c.toString(); });
    child.on("close", (code) => finish({ exitCode: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() }));
    child.on("error", (err) => finish({ exitCode: 1, stdout: "", stderr: err.message }));
  });

  if (initRes.exitCode !== 0) {
    await trackJobRemoval(jobId, removeDockerContainer(containerName, _execFile));
    if (jobId && activeContainersByJob.has(jobId)) {
      activeContainersByJob.get(jobId).delete(containerName);
    }
    throw new Error(`SANDBOX_INITIALIZATION_FAILED: Failed to start isolated Docker container: ${initRes.stderr || initRes.stdout || "docker run failed"}`);
  }

  return { containerName, containerId: initRes.stdout };
}

async function stopContainerSession({ containerName, jobId = null, _execFile = execFile } = {}) {
  if (!containerName) return;
  await removeDockerContainer(containerName, _execFile);
  if (jobId && activeContainersByJob.has(jobId)) {
    activeContainersByJob.get(jobId).delete(containerName);
    if (activeContainersByJob.get(jobId).size === 0) activeContainersByJob.delete(jobId);
  }
}

function registerJobProcess(jobId, child) {
  if (!jobId || !child || !child.pid) return;
  if (!activeProcessesByJob.has(jobId)) {
    activeProcessesByJob.set(jobId, new Set());
  }
  activeProcessesByJob.get(jobId).add(child.pid);
  if (typeof child.once === "function") {
    child.once("close", () => {
      const set = activeProcessesByJob.get(jobId);
      if (set) {
        set.delete(child.pid);
        if (set.size === 0) activeProcessesByJob.delete(jobId);
      }
    });
  }
}

function attachStreamLogging(child, { jobId, stage = "STARTING_APPLICATION", onLog = null, maxBytes = 64 * 1024, secretValues = [] } = {}) {
  let stdout = "";
  let stderr = "";
  if (child.stdout) {
    child.stdout.on("data", (chunk) => {
      const text = redactSecretValues(chunk.toString(), secretValues);
      if (stdout.length < maxBytes) stdout += text.slice(0, maxBytes - stdout.length);
      if (onLog) {
        for (const line of text.split("\n")) {
          if (line.trim()) onLog({ level: "info", stage, message: line.trim().slice(0, 500) });
        }
      }
    });
  }
  if (child.stderr) {
    child.stderr.on("data", (chunk) => {
      const text = redactSecretValues(chunk.toString(), secretValues);
      if (stderr.length < maxBytes) stderr += text.slice(0, maxBytes - stderr.length);
      if (onLog) {
        for (const line of text.split("\n")) {
          if (line.trim()) onLog({ level: "warn", stage, message: line.trim().slice(0, 500) });
        }
      }
    });
  }
  registerJobProcess(jobId, child);
  return { getOutput: () => ({ stdout, stderr }) };
}

/**
 * Spawns a command inside a specific working directory with resource bounds.
 * @param {string} command - Binary or command
 * @param {string[]} args - Command arguments
 * @param {object} options
 * @returns {Promise<{ exitCode: number, stdout: string, stderr: string, durationMs: number, timedOut: boolean }>}
 */
function runCommand(command, args = [], options = {}) {
  const {
    cwd,
    timeoutMs = 60000,
    maxBufferBytes = 1024 * 1024 * 2, // 2MB
    env = {},
    jobId = null,
    onLog = null,
    stage = "RUNNING",
    secretValues = [],
    removeContainerOnTimeout = true,
    _spawn = spawn,
    _execFile = execFile,
  } = options;

  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;

    const sanitizedEnv = getSanitizedEnv(env);
    const dockerConfig = env && env.__DOCKER_CONFIG__ && env.__DOCKER_CONFIG__.enabled ? env.__DOCKER_CONFIG__ : null;
    const effectiveSpawn = _spawn !== spawn ? _spawn : (dockerConfig?._spawn || spawn);
    const effectiveExecFile = _execFile !== execFile ? _execFile : (dockerConfig?._execFile || execFile);
    try {
      assertExecutionEnvironmentSafe(dockerConfig, command);
    } catch (isoErr) {
      return reject(isoErr);
    }

    let spawnCmd = command;
    let spawnArgs = args;
    let containerName = "";
    let isExec = false;
    const dockerCmd = getDockerCommand();
    const isDockerCli = Boolean((dockerConfig && command !== "git") || command === "docker" || command === dockerCmd);
    if (dockerConfig && command !== "git") {
      const wrapped = buildDockerCommandInvocation({ command, args, cwd, dockerConfig, jobId, env });
      spawnCmd = wrapped.command;
      spawnArgs = wrapped.args;
      containerName = wrapped.containerName;
      isExec = wrapped.isExec;
      registerContainerName(jobId, containerName);
    }

    const child = effectiveSpawn(spawnCmd, spawnArgs, {
      cwd: dockerConfig && command !== "git" ? undefined : cwd,
      env: isDockerCli ? getDockerCliEnv() : sanitizedEnv,
      detached: process.platform !== "win32", // create separate process group on POSIX
      stdio: ["ignore", "pipe", "pipe"],
    });

    registerJobProcess(jobId, child);

    const timer = setTimeout(() => {
      timedOut = true;
      if (onLog) {
        onLog({
          level: "error",
          stage,
          message: `Command timed out after ${timeoutMs / 1000}s. Terminating process tree...`,
        });
      }
      if (containerName && !isExec && removeContainerOnTimeout) {
        trackJobRemoval(jobId, removeDockerContainer(containerName, effectiveExecFile));
      }
      killProcessTree(child.pid);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      const text = redactSecretValues(chunk.toString(), secretValues);
      if (stdout.length < maxBufferBytes) {
        stdout += text.slice(0, maxBufferBytes - stdout.length);
      }
      if (onLog) {
        const lines = text.split("\n").filter((l) => l.trim().length > 0);
        for (const line of lines) {
          onLog({ level: "info", stage, message: line.slice(0, 500) });
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      const text = redactSecretValues(chunk.toString(), secretValues);
      if (stderr.length < maxBufferBytes) {
        stderr += text.slice(0, maxBufferBytes - stderr.length);
      }
      if (onLog) {
        const lines = text.split("\n").filter((l) => l.trim().length > 0);
        for (const line of lines) {
          onLog({ level: "warn", stage, message: line.slice(0, 500) });
        }
      }
    });

    const cleanup = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);

      if (containerName && !isExec && jobId && activeContainersByJob.has(jobId)) {
        if (timedOut) {
          trackJobRemoval(jobId, removeDockerContainer(containerName, effectiveExecFile));
        }
        activeContainersByJob.get(jobId).delete(containerName);
        if (activeContainersByJob.get(jobId).size === 0) activeContainersByJob.delete(jobId);
      }

      if (jobId && activeProcessesByJob.has(jobId)) {
        activeProcessesByJob.get(jobId).delete(child.pid);
        if (activeProcessesByJob.get(jobId).size === 0) {
          activeProcessesByJob.delete(jobId);
        }
      }

      const durationMs = Date.now() - startTime;
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout: redactSecretValues(stdout, secretValues).trim(),
        stderr: redactSecretValues(stderr, secretValues).trim(),
        durationMs,
        timedOut,
      });
    };

    child.on("close", (code) => cleanup(code));
    child.on("error", (err) => {
      const safeMsg = redactSecretValues(err.message, secretValues);
      if (onLog) {
        onLog({ level: "error", stage, message: `Process execution error: ${safeMsg}` });
      }
      stderr += `\n${safeMsg}`;
      cleanup(1);
    });
  });
}

/**
 * Forcefully terminates a process and all its children via process group.
 * @param {number} pid
 */
function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform !== "win32") {
      // Send SIGTERM to process group (-pid)
      try {
        process.kill(-pid, "SIGTERM");
      } catch (e) {
        process.kill(pid, "SIGTERM");
      }
      // Follow with SIGKILL after 1.5s grace period
      setTimeout(() => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch (e) {
          try {
            process.kill(pid, "SIGKILL");
          } catch (e2) {}
        }
      }, 1500);
    } else {
      process.kill(pid);
    }
  } catch (err) {
    // Process already terminated
  }
}

/**
 * Spawns a long-running application server through the active isolation boundary.
 * Inside `docker_container` mode, runs inside the hardened per-job container (`docker exec`
 * into the session container, or standalone hardened `docker run`); NEVER spawns student code
 * directly on the host unless running in verified `container_self` microVM or non-prod local_dev.
 */
function spawnLongRunning(command, args = [], options = {}) {
  const {
    cwd,
    env = {},
    jobId = null,
    onLog = null,
    stage = "STARTING_APPLICATION",
    secretValues = [],
    timeoutMs = 120000,
    _spawn = spawn,
    _execFile = execFile,
  } = options;

  const sanitizedEnv = getSanitizedEnv(env);
  const dockerConfig = env && env.__DOCKER_CONFIG__ && env.__DOCKER_CONFIG__.enabled ? env.__DOCKER_CONFIG__ : null;
  const effectiveSpawn = _spawn !== spawn ? _spawn : (dockerConfig?._spawn || spawn);
  const effectiveExecFile = _execFile !== execFile ? _execFile : (dockerConfig?._execFile || execFile);
  assertExecutionEnvironmentSafe(dockerConfig, command);

  let spawnCmd = command;
  let spawnArgs = args;
  let containerName = "";
  let isExec = false;
  let networkIsolatedInContainer = false;
  const dockerCmd = getDockerCommand();
  const isDockerCli = Boolean(dockerConfig || command === "docker" || command === dockerCmd);

  if (dockerConfig) {
    const wrapped = buildDockerCommandInvocation({ command, args, cwd, dockerConfig, jobId, env });
    spawnCmd = wrapped.command;
    spawnArgs = wrapped.args;
    containerName = wrapped.containerName;
    isExec = Boolean(wrapped.isExec);
    networkIsolatedInContainer = true;
    registerContainerName(jobId, containerName);
  }

  const child = effectiveSpawn(spawnCmd, spawnArgs, {
    cwd: dockerConfig ? undefined : cwd,
    env: isDockerCli ? getDockerCliEnv() : sanitizedEnv,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });

  attachStreamLogging(child, { jobId, stage, onLog, secretValues });

  let timeoutHandle = null;
  const terminateApp = () => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    if (containerName && !isExec) {
      removeDockerContainer(containerName, effectiveExecFile);
    }
    if (child && child.pid) {
      killProcessTree(child.pid);
    }
  };

  if (timeoutMs && timeoutMs > 0) {
    timeoutHandle = setTimeout(() => {
      if (onLog) {
        onLog({
          level: "warn",
          stage,
          message: `Application runtime exceeded ${Math.round(timeoutMs / 1000)}s limit; terminating sandboxed container/process.`,
        });
      }
      terminateApp();
    }, timeoutMs);
    if (typeof timeoutHandle.unref === "function") timeoutHandle.unref();
  }

  child.once("close", () => {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  });

  const origKill = typeof child.kill === "function" ? child.kill.bind(child) : () => {};
  const wrappedChildProcess = {
    pid: child.pid,
    stdout: child.stdout,
    stderr: child.stderr,
    on: (...a) => child.on(...a),
    once: (...a) => child.once(...a),
    kill: (...kArgs) => {
      terminateApp();
      try {
        return origKill(...kArgs);
      } catch (_) {
        return false;
      }
    },
  };

  return {
    childProcess: wrappedChildProcess,
    pid: child.pid,
    containerName,
    networkIsolatedInContainer,
    command: spawnCmd,
    args: spawnArgs,
  };
}

/**
 * Cancels all active processes, containers, and networks registered for a specific jobId.
 * Returns `{ cancelled, promises }` so callers can await complete Docker teardown.
 */
function triggerJobCancellation(jobId, _execFile = execFile) {
  const removalPromises = [];
  const containers = activeContainersByJob.get(jobId);
  let cancelled = false;
  if (containers && containers.size > 0) {
    for (const cname of containers) {
      removalPromises.push(trackJobRemoval(jobId, removeDockerContainer(cname, _execFile)));
    }
    activeContainersByJob.delete(jobId);
    cancelled = true;
  }

  const pids = activeProcessesByJob.get(jobId);
  if (pids && pids.size > 0) {
    for (const pid of pids) {
      killProcessTree(pid);
    }
    activeProcessesByJob.delete(jobId);
    cancelled = true;
  }

  const networks = activeNetworksByJob.get(jobId);
  if (networks && networks.size > 0) {
    const netNames = Array.from(networks);
    activeNetworksByJob.delete(jobId);
    cancelled = true;
    // Wait for container removals before removing the Docker networks they were attached to
    const netPromise = Promise.allSettled(removalPromises).then(() =>
      Promise.allSettled(netNames.map((netName) => removeDockerNetwork(netName, _execFile)))
    );
    removalPromises.push(trackJobRemoval(jobId, netPromise));
  }

  const inFlight = jobRemovalPromises.get(jobId);
  if (inFlight && inFlight.size > 0) {
    for (const p of inFlight) removalPromises.push(p);
  }

  return { cancelled, promises: removalPromises };
}

function cancelJobProcesses(jobId, _execFile = execFile) {
  return triggerJobCancellation(jobId, _execFile).cancelled;
}

async function cancelJobProcessesAsync(jobId, _execFile = execFile) {
  const { cancelled, promises } = triggerJobCancellation(jobId, _execFile);
  if (promises.length > 0) {
    await Promise.allSettled(promises);
  }
  return cancelled;
}

async function awaitJobCleanups(jobId) {
  const inFlight = jobRemovalPromises.get(jobId);
  if (inFlight && inFlight.size > 0) {
    await Promise.allSettled(Array.from(inFlight));
  }
}

module.exports = {
  runCommand,
  spawnLongRunning,
  startContainerSession,
  stopContainerSession,
  removeDockerContainer,
  removeDockerNetwork,
  registerJobProcess,
  registerContainerName,
  registerNetworkName,
  attachStreamLogging,
  killProcessTree,
  cancelJobProcesses,
  cancelJobProcessesAsync,
  awaitJobCleanups,
  activeProcessesByJob,
  activeContainersByJob,
  activeNetworksByJob,
  buildDockerCommandInvocation,
};
