// =============================================
//   HackHub AI Execution Worker — Docker & Compose Inspector Adapter
// =============================================
// Checks Docker daemon availability cleanly; when Docker daemon is unavailable
// (e.g., containerized PaaS), records container limitation and delegates build/test/start
// to detected inner runtime adapter if present.

const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand } = require("../security/processManager");

class DockerAdapter extends BaseAdapter {
  constructor(innerAdapterResolver = null) {
    super("DockerAdapter", "Multi-Language/Container", "Docker");
    this.innerAdapterResolver = innerAdapterResolver;
    this._inner = null;
    this._dockerAvailable = false;
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      const hasDocker = files.includes("Dockerfile") || files.includes("docker-compose.yml") || files.includes("docker-compose.yaml");
      if (!hasDocker) return false;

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
    const res = await runCommand("docker", ["build", "-t", imageTag, "."], {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });

    if (res.exitCode === 0) {
      // Clean temporary built image after verification
      await runCommand("docker", ["rmi", "-f", imageTag], { cwd: projectDir, timeoutMs: 10000 }).catch(() => {});
    }

    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: "docker build .",
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Docker image built cleanly." : "Docker image build failed.",
      errors: res.exitCode === 0 ? [] : [res.stderr || "Docker build failed"],
      warnings: [],
    };
  }
}

module.exports = DockerAdapter;
