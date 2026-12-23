// =============================================
//   HackHub AI Execution Worker — Isolation Provider Abstraction
// =============================================
// Defines a fail-closed provider contract for disposable per-job
// execution environments (container_self microVM, hardened Docker,
// explicit non-production dev fixture, or unavailable).

const fs = require("fs").promises;
const path = require("path");
const { getIsolationCapabilities, buildHardenedDockerArgs } = require("./isolationRuntime");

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
    return {
      sandboxDir,
      sandboxHome,
      sandboxTmp,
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

  async teardownJob({ jobRoot, envFilePath = "" }) {
    if (envFilePath) {
      await fs.writeFile(envFilePath, "", { mode: 0o600 }).catch(() => {});
      await fs.rm(envFilePath, { force: true }).catch(() => {});
    }
    if (jobRoot) {
      await fs.rm(jobRoot, { recursive: true, force: true }).catch(() => {});
    }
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

  async prepareJob(ctx) {
    const prep = await super.prepareJob(ctx);
    const envFilePath = path.join(ctx.jobRoot, "container.env");
    await fs.writeFile(
      envFilePath,
      "HOME=/home/hackhub\nTMPDIR=/tmp\nGRADLE_USER_HOME=/workspace/.gradle-cache\nGRADLE_OPTS=-Djava.io.tmpdir=/workspace/.gradle-cache/tmp\nCI=true\nGIT_TERMINAL_PROMPT=0\nPIP_NO_INPUT=1\n",
      { mode: 0o600 }
    );
    return {
      ...prep,
      envFilePath,
      image: this.capabilities?.sandboxImage || process.env.SANDBOX_CONTAINER_IMAGE || "hackhub-sandbox:latest",
    };
  }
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
};
