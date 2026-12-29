// =============================================
//   HackHub AI Execution Worker — Base Adapter
// =============================================
// Abstract base class for modular runtime adapters.

const fs = require("fs").promises;
const path = require("path");
const { killProcessTree } = require("../security/processManager");

class BaseAdapter {
  constructor(name, language, framework) {
    this.name = name;
    this.language = language;
    this.framework = framework;
  }

  /**
   * Verifies that projectDir exists and is a non-symlink directory on disk.
   * @param {string} projectDir
   * @returns {Promise<{ valid: boolean, realPath?: string, error?: string }>}
   */
  async _assertSafeProjectDir(projectDir) {
    if (!projectDir || typeof projectDir !== "string") {
      return { valid: false, error: "Project directory path is missing." };
    }
    try {
      const st = await fs.lstat(projectDir);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        return { valid: false, error: "Project workspace must be a regular non-symlink directory." };
      }
      const realPath = await fs.realpath(projectDir);
      return { valid: true, realPath };
    } catch (err) {
      return { valid: false, error: `Project directory is inaccessible: ${err.message}` };
    }
  }

  /**
   * Subclass hook for manifest and dependency security validation.
   * @param {string} _projectDir
   * @param {object} _options
   * @returns {Promise<{ valid: boolean, error?: string, warnings?: string[], malformedManifest?: boolean }>}
   */
  async _validateManifests(_projectDir, _options = {}) {
    return { valid: true };
  }

  /**
   * Evaluates whether this adapter matches the project in projectDir.
   * @param {string} projectDir
   * @returns {Promise<boolean>}
   */
  async detect(projectDir) {
    throw new Error("detect() must be implemented by adapter subclass.");
  }

  /**
   * Validates workspace manifests and configuration files without executing untrusted scripts.
   * @param {string} projectDir
   * @param {object} options
   * @returns {Promise<{ valid: boolean, adapter: string, errors: string[], warnings: string[], malformedManifest?: boolean }>}
   */
  async validate(projectDir, options = {}) {
    const dirCheck = await this._assertSafeProjectDir(projectDir);
    if (!dirCheck.valid) {
      return {
        valid: false,
        adapter: this.name,
        errors: [dirCheck.error],
        warnings: [],
      };
    }
    const manifestRes = await this._validateManifests(projectDir, options);
    const isValid = Boolean(manifestRes && manifestRes.valid !== false);
    const errors = isValid
      ? []
      : [manifestRes?.error || `Manifest validation failed for ${this.name}.`];
    return {
      valid: isValid,
      adapter: this.name,
      errors,
      warnings: Array.isArray(manifestRes?.warnings) ? manifestRes.warnings : [],
      ...(manifestRes?.malformedManifest ? { malformedManifest: true } : {}),
    };
  }

  /**
   * Estimates resource profile and capacity feasibility statically before installation.
   * @param {string} projectDir
   * @param {object} options
   */
  async estimateResources(projectDir, options = {}) {
    const { planExecutionResources } = require("../services/resourcePlanner");
    return await planExecutionResources(projectDir, options.repoIntel || {}, options);
  }

  /**
   * Performs static pre-execution preparation checks without modifying student files or running untrusted code.
   * @param {string} projectDir
   * @param {object} options
   */
  async prepare(projectDir, options = {}) {
    const validation = await this.validate(projectDir, options);
    if (!validation.valid) {
      return {
        ready: false,
        adapter: this.name,
        validation,
        errors: validation.errors,
      };
    }
    let resourceEstimate = null;
    if (options.includeResourceEstimate) {
      resourceEstimate = await this.estimateResources(projectDir, options);
    }
    const feasible = !resourceEstimate || resourceEstimate.feasible !== false;
    return {
      ready: feasible,
      adapter: this.name,
      validation,
      ...(resourceEstimate ? { resourceEstimate } : {}),
      errors: feasible ? [] : [resourceEstimate.reason || "Estimated resource limit exceeded."],
    };
  }

  /**
   * Installs project dependencies.
   * @returns {Promise<{ exitCode: number, durationMs: number, output: string, errors: string[] }>}
   */
  async install(projectDir, options) {
    return { exitCode: 0, durationMs: 0, output: "No install step required.", errors: [] };
  }

  /**
   * Builds the project.
   * @returns {Promise<{ status: string, command: string, durationMs: number, exitCode: number, outputSummary: string, errors: string[], warnings: string[] }>}
   */
  async build(projectDir, options) {
    return {
      status: "not_applicable",
      command: "",
      durationMs: 0,
      exitCode: 0,
      outputSummary: "Build step not applicable for this runtime.",
      errors: [],
      warnings: [],
    };
  }

  /**
   * Discovers and executes project tests.
   * @returns {Promise<{ status: string, framework: string, command: string, totalTests: number, passedTests: number, failedTests: number, skippedTests: number, durationMs: number, exitCode: number, failures: any[] }>}
   */
  async test(projectDir, options) {
    return {
      status: "no_tests_found",
      framework: "none",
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

  /**
   * Starts the application on the designated port.
   * @returns {Promise<{ childProcess: any, pid: number, reachabilityUrl: string, entryPoint: string }>}
   */
  async start(projectDir, port, options) {
    return null;
  }

  /**
   * Builds normalized preview routing metadata from a started application handle.
   * @param {string} _projectDir
   * @param {object|null} appHandle
   * @param {object} _options
   */
  async preview(_projectDir, appHandle, _options = {}) {
    const supported = Boolean(appHandle && !appHandle.noMainHandle && (appHandle.port || appHandle.frontendPort));
    return {
      supported,
      adapter: this.name,
      primaryPort: appHandle?.port || null,
      frontendPort: appHandle?.frontendPort || null,
      backendPort: appHandle?.backendPort || null,
      reachabilityUrl: appHandle?.reachabilityUrl || "",
      apiReachabilityUrl: appHandle?.apiReachabilityUrl || "",
      entryPoint: appHandle?.entryPoint || "",
      apiPrefixes: appHandle?.backendPort ? ["/api", "/graphql"] : [],
      websocketSupported: false,
    };
  }

  /**
   * Terminates any adapter-owned child processes and runs optional cleanup hooks safely.
   * @param {string} _projectDir
   * @param {object} options
   */
  async cleanup(_projectDir, options = {}) {
    const errors = [];
    const appHandle = options?.appHandle || null;
    const stopHandle = (h) => {
      if (!h) return;
      try {
        if (h.childProcess && typeof h.childProcess.kill === "function") {
          h.childProcess.kill();
        }
      } catch (err) {
        errors.push(err?.message || "Failed to signal child process.");
      }
      try {
        if (h.pid) killProcessTree(h.pid);
      } catch (err) {
        errors.push(err?.message || "Failed to terminate process tree.");
      }
    };

    if (appHandle) {
      if (Array.isArray(appHandle.allHandles)) {
        for (const h of appHandle.allHandles) stopHandle(h);
      } else {
        stopHandle(appHandle);
      }
    }
    if (typeof options?.onCleanup === "function") {
      try {
        await options.onCleanup();
      } catch (err) {
        errors.push(err?.message || "Adapter cleanup callback failed.");
      }
    }
    return { cleaned: errors.length === 0, errors };
  }
}

module.exports = BaseAdapter;
