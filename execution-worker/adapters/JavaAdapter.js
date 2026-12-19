// =============================================
//   HackHub AI Execution Worker — Java Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");

class JavaAdapter extends BaseAdapter {
  constructor() {
    super("JavaAdapter", "Java", "Maven/Gradle");
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      return (
        files.includes("pom.xml") ||
        files.includes("build.gradle") ||
        files.includes("build.gradle.kts")
      );
    } catch (_) {
      return false;
    }
  }

  async _resolveBuildTool(projectDir, sandboxEnv) {
    const files = await fs.readdir(projectDir);
    if (files.includes("pom.xml")) {
      const hasWrapper = files.includes("mvnw");
      const probe = await runCommand("mvn", ["-version"], { cwd: projectDir, timeoutMs: 5000, env: sandboxEnv });
      return {
        tool: "maven",
        cmd: probe.exitCode === 0 ? "mvn" : (hasWrapper ? "./mvnw" : "mvn"),
        available: probe.exitCode === 0,
        wrapper: hasWrapper,
      };
    }
    await fs.mkdir(path.join(projectDir, ".gradle-cache", "tmp"), { recursive: true }).catch(() => {});
    const hasWrapper = files.includes("gradlew");
    const probe = await runCommand("gradle", ["-version"], { cwd: projectDir, timeoutMs: 5000, env: sandboxEnv });
    return {
      tool: "gradle",
      cmd: probe.exitCode === 0 ? "gradle" : (hasWrapper ? "./gradlew" : "gradle"),
      available: probe.exitCode === 0,
      wrapper: hasWrapper,
    };
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const info = await this._resolveBuildTool(projectDir, sandboxEnv);
    if (!info.available) {
      if (onLog) {
        onLog({
          level: "warn",
          stage: "INSTALLING_DEPENDENCIES",
          message: `Java ${info.tool} runtime not installed in sandbox container; marking environment limitation.`,
        });
      }
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: `Java toolchain (${info.tool}) not installed in worker environment.`,
        errors: [`Java toolchain (${info.tool}) unavailable in container`],
      };
    }

    const cmd = info.tool === "maven" ? "mvn" : "gradle";
    const args = info.tool === "maven" ? ["-B", "dependency:resolve"] : ["--no-daemon", "dependencies"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
    });
    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: info.tool,
      output: res.stdout || res.stderr,
      errors: res.exitCode !== 0 ? [res.stderr || `${cmd} dependency resolution failed`] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const info = await this._resolveBuildTool(projectDir, sandboxEnv);
    if (!info.available) {
      return {
        status: "skipped",
        command: "",
        durationMs: 0,
        exitCode: null,
        outputSummary: `Java build skipped: ${info.tool} binary unavailable in worker container.`,
        errors: [],
        warnings: [`Missing ${info.tool} runtime in execution environment`],
      };
    }
    const cmd = info.tool === "maven" ? "mvn" : "gradle";
    const args = info.tool === "maven" ? ["-B", "-DskipTests", "package"] : ["--no-daemon", "assemble"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
    });
    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: `${cmd} ${args.join(" ")}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Java build succeeded." : "Java build failed.",
      errors: res.exitCode === 0 ? [] : [res.stderr || res.stdout || "Java compilation failed"],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const info = await this._resolveBuildTool(projectDir, sandboxEnv);
    if (!info.available) {
      return {
        status: "unsupported",
        framework: info.tool,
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

    const cmd = info.tool === "maven" ? "mvn" : "gradle";
    const args = info.tool === "maven" ? ["-B", "test"] : ["--no-daemon", "test"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 90000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
    });

    const out = `${res.stdout}\n${res.stderr}`;
    const runMatch = out.match(/Tests run:\s*(\d+),\s*Failures:\s*(\d+),\s*Errors:\s*(\d+),\s*Skipped:\s*(\d+)/i);
    const gradleMatch = out.match(/(\d+)\s+tests?\s+completed(?:,\s*(\d+)\s+failed)?(?:,\s*(\d+)\s+skipped)?/i);
    let total = 0;
    let passed = 0;
    let failed = 0;
    let skipped = 0;
    if (runMatch) {
      total = parseInt(runMatch[1], 10);
      failed = parseInt(runMatch[2], 10) + parseInt(runMatch[3], 10);
      skipped = parseInt(runMatch[4], 10);
      passed = Math.max(0, total - failed - skipped);
    } else if (gradleMatch) {
      total = parseInt(gradleMatch[1], 10);
      failed = gradleMatch[2] ? parseInt(gradleMatch[2], 10) : 0;
      skipped = gradleMatch[3] ? parseInt(gradleMatch[3], 10) : 0;
      passed = Math.max(0, total - failed - skipped);
    } else if (res.exitCode === 0) {
      return {
        status: "no_tests_found",
        framework: "junit",
        command: `${cmd} ${args.join(" ")}`,
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        failures: [],
      };
    } else {
      failed = 1;
      total = 1;
    }

    return {
      status: res.exitCode === 0 && failed === 0 ? "passed" : "failed",
      framework: "junit",
      command: `${cmd} ${args.join(" ")}`,
      totalTests: total,
      passedTests: passed,
      failedTests: failed,
      skippedTests: skipped,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      failures: failed > 0 ? [{ name: "JUnit Suite", message: out.slice(-800), location: "src/test" }] : [],
    };
  }

  async start(projectDir, port, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const javaProbe = await runCommand("java", ["-version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (javaProbe.exitCode !== 0) {
      return null;
    }
    const candidateDirs = [path.join(projectDir, "target"), path.join(projectDir, "build", "libs")];
    let jarPath = "";
    for (const dir of candidateDirs) {
      const entries = await fs.readdir(dir).catch(() => []);
      const runnable = entries.find((f) => f.endsWith(".jar") && !f.includes("plain") && !f.includes("sources") && !f.includes("javadoc"));
      if (runnable) {
        jarPath = path.join(dir, runnable);
        break;
      }
    }
    if (!jarPath) return null;

    const relJarPath = path.relative(projectDir, jarPath).split(path.sep).join("/") || path.basename(jarPath);
    const args = ["-jar", relJarPath, `--server.port=${port}`, "--server.address=127.0.0.1"];
    const proc = spawnLongRunning("java", args, {
      cwd: projectDir,
      env: { ...sandboxEnv, SERVER_PORT: port, PORT: port },
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started Java artifact ${path.basename(jarPath)} on port ${port}` });
    return {
      ...proc,
      port,
      reachabilityUrl: `http://127.0.0.1:${port}`,
      entryPoint: path.basename(jarPath),
    };
  }
}

module.exports = JavaAdapter;
