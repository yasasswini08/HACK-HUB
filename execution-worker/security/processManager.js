// =============================================
//   HackHub AI Execution Worker — Process Manager
// =============================================
// Controls isolated execution of child commands with bounded timeouts,
// memory/output protection, process group separation, and tree-kill.

const { spawn } = require("child_process");
const { getSanitizedEnv } = require("./envSanitizer");

// Active jobs and their associated process group PIDs
const activeProcessesByJob = new Map();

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

    if (jobId) {
      if (!activeProcessesByJob.has(jobId)) {
        activeProcessesByJob.set(jobId, new Set());
      }
      activeProcessesByJob.get(jobId).add(child.pid);
    }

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
      const text = chunk.toString();
      if (stdout.length < maxBufferBytes) {
        stdout += text;
      }
      if (onLog) {
        const lines = text.split("\n").filter((l) => l.trim().length > 0);
        for (const line of lines) {
          onLog({ level: "info", stage, message: line });
        }
      }
    });

    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      if (stderr.length < maxBufferBytes) {
        stderr += text;
      }
      if (onLog) {
        const lines = text.split("\n").filter((l) => l.trim().length > 0);
        for (const line of lines) {
          onLog({ level: "warn", stage, message: line });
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
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs,
        timedOut,
      });
    };

    child.on("close", (code) => cleanup(code));
    child.on("error", (err) => {
      if (onLog) {
        onLog({ level: "error", stage, message: `Process execution error: ${err.message}` });
      }
      stderr += `\n${err.message}`;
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
  killProcessTree,
  cancelJobProcesses,
  activeProcessesByJob,
};
