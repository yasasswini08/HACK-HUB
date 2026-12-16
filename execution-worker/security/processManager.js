// =============================================
//   HackHub AI Execution Worker — Process Manager
// =============================================
// Controls isolated execution of child commands with bounded timeouts,
// memory/output protection, process group separation, and tree-kill.

const { spawn } = require("child_process");
const { getSanitizedEnv, redactSecretValues } = require("./envSanitizer");

// Active jobs and their associated process group PIDs
const activeProcessesByJob = new Map();

function registerJobProcess(jobId, child) {
  if (!jobId || !child || !child.pid) return;
  if (!activeProcessesByJob.has(jobId)) {
    activeProcessesByJob.set(jobId, new Set());
  }
  activeProcessesByJob.get(jobId).add(child.pid);
  child.once("close", () => {
    const set = activeProcessesByJob.get(jobId);
    if (set) {
      set.delete(child.pid);
      if (set.size === 0) activeProcessesByJob.delete(jobId);
    }
  });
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
  } = options;

  return new Promise((resolve) => {
    const startTime = Date.now();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let finished = false;

    const sanitizedEnv = getSanitizedEnv(env);

    const child = spawn(command, args, {
      cwd,
      env: sanitizedEnv,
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
 * Cancels all active processes registered for a specific execution jobId.
 * @param {string} jobId
 */
function cancelJobProcesses(jobId) {
  const pids = activeProcessesByJob.get(jobId);
  if (!pids || pids.size === 0) return false;

  for (const pid of pids) {
    killProcessTree(pid);
  }
  activeProcessesByJob.delete(jobId);
  return true;
}

module.exports = {
  runCommand,
  registerJobProcess,
  attachStreamLogging,
  killProcessTree,
  cancelJobProcesses,
  activeProcessesByJob,
};
