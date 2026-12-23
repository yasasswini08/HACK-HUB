// =============================================
//   HackHub AI Execution Worker — Docker & Compose Inspector Adapter
// =============================================
// Checks Docker daemon availability cleanly; when Docker daemon is unavailable
// (e.g., containerized PaaS), records container limitation and delegates build/test/start
// to detected inner runtime adapter if present.

const fs = require("fs").promises;
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { buildHardenedDockerArgs } = require("../security/isolationRuntime");

class DockerAdapter extends BaseAdapter {
  constructor(innerAdapterResolver = null) {
    super("DockerAdapter", "Multi-Language/Container", "Docker");
    this.innerAdapterResolver = innerAdapterResolver;
    this._inner = null;
    this._dockerAvailable = false;
    this._imageTag = "";
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasDocker = files.includes("Dockerfile") || files.includes("docker-compose.yml") || files.includes("docker-compose.yaml");
      if (!hasDocker) return false;

      if (process.env.ALLOW_STUDENT_DOCKER_BUILD !== "true" && typeof this.innerAdapterResolver === "function") {
        this._inner = await this.innerAdapterResolver(projectDir);
        if (this._inner) {
          return false;
        }
      }

      if (process.env.ALLOW_STUDENT_DOCKER_BUILD !== "true") {
        this._dockerAvailable = false;
        return true;
      }

      const probe = await runCommand("docker", ["info"], { cwd: projectDir, timeoutMs: 3000 });
      this._dockerAvailable = probe.exitCode === 0;
      if (!this._dockerAvailable && typeof this.innerAdapterResolver === "function") {
        this._inner = await this.innerAdapterResolver(projectDir);
        // If Docker daemon isn't available AND another native adapter handles this repo better,
        // let the native adapter execute while recording Dockerfile presence in repoIntelligence!
        if (this._inner) {
          return false;
        }
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async install(projectDir, options = {}) {
    const inContainer = Boolean(options?.sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    if (inContainer || process.env.ALLOW_STUDENT_DOCKER_BUILD !== "true") {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation:
          "Nested Dockerfile builds are disabled inside the hardened sandbox container (Docker socket is never mounted inside student containers).",
        errors: ["Nested Docker build disabled inside sandbox container"],
      };
    }
    if (!this._dockerAvailable) {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: "Docker daemon unavailable in worker runtime environment; container image cannot be built here.",
        errors: ["Docker daemon unavailable in execution worker"],
      };
    }
    return { exitCode: 0, durationMs: 0, output: "Docker daemon ready for image build.", errors: [] };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const inContainer = Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled);
    if (inContainer || process.env.ALLOW_STUDENT_DOCKER_BUILD !== "true") {
      return {
        status: "skipped",
        command: "docker build",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Nested student Docker builds are disabled in this hardened execution worker.",
        errors: [],
        warnings: ["Nested Docker build disabled inside execution worker"],
      };
    }
    if (!this._dockerAvailable) {
      return {
        status: "skipped",
        command: "docker build",
        durationMs: 0,
        exitCode: null,
        outputSummary: "Skipped container image build because Docker daemon is unavailable in current worker.",
        errors: [],
        warnings: ["Docker daemon unavailable in worker runtime"],
      };
    }

    const imageTag = `hackhub-sandbox-${(jobId || Date.now()).toString().replace(/[^a-z0-9_-]/gi, "").toLowerCase()}`;
    const res = await runCommand("docker", ["build", "--network=none", "-t", imageTag, "."], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });

    if (res.exitCode === 0) {
      // Retain built image for this job's test/start lifecycle; cleaned up in handle kill / teardown.
      this._imageTag = imageTag;
    }

    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: "docker build --network=none .",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Docker image built cleanly." : "Docker image build failed.",
      errors: res.exitCode === 0 ? [] : [res.stderr || "Docker build failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    if (!this._dockerAvailable || !this._imageTag) {
      return {
        status: "unsupported",
        framework: "docker",
        command: "",
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        durationMs: 0,
        exitCode: null,
        failures: [],
      };
    }
    return {
      status: "no_tests_found",
      framework: "docker",
      command: "",
      totalTests: 0,
      passedTests: 0,
      failedTests: 0,
      skippedTests: 0,
      durationMs: 0,
      exitCode: 0,
      failures: [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId } = options;
    if (process.env.ALLOW_STUDENT_DOCKER_BUILD !== "true" || !this._dockerAvailable || !this._imageTag) return null;
    const containerName = `hh_dind_${(jobId || Date.now()).toString().replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 24)}`;
    const args = buildHardenedDockerArgs({
      image: this._imageTag,
      workspaceDir: projectDir,
      containerName,
      cmd: [],
    });
    const proc = spawnLongRunning("docker", args, {
      cwd: projectDir,
      env: {},
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    const imageTag = this._imageTag;
    const origKill = proc.childProcess.kill.bind(proc.childProcess);
    proc.childProcess.kill = (...kArgs) => {
      const r = origKill(...kArgs);
      runCommand("docker", ["rm", "-f", containerName], { cwd: projectDir, timeoutMs: 5000, _spawn: options._spawn, _execFile: options._execFile }).catch(() => {});
      runCommand("docker", ["rmi", "-f", imageTag], { cwd: projectDir, timeoutMs: 10000, _spawn: options._spawn, _execFile: options._execFile }).catch(() => {});
      this._imageTag = "";
      return r;
    };
    return {
      ...proc,
      containerName: proc.containerName || containerName,
      networkIsolatedInContainer: true,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: `docker:${imageTag}`,
    };
  }
}

module.exports = DockerAdapter;
