// =============================================
//   HackHub AI Execution Worker — Base Adapter
// =============================================
// Abstract base class for modular runtime adapters.

class BaseAdapter {
  constructor(name, language, framework) {
    this.name = name;
    this.language = language;
    this.framework = framework;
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
}

module.exports = BaseAdapter;
