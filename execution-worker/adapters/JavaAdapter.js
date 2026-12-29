// =============================================
//   HackHub AI Execution Worker — Java Adapter
// =============================================
const fs = require("fs").promises;
const path = require("path");
const BaseAdapter = require("./BaseAdapter");
const { runCommand, spawnLongRunning } = require("../security/processManager");
const { validateJavaManifests } = require("../security/packageManifestValidator");
const { resolveMavenDependencies } = require("../services/dependencyResolver");

function stripAnsi(text) {
  return String(text || "").replace(/\u001b\[[0-9;]*m/g, "");
}

function cleanCommandError(res, fallback) {
  const errText = stripAnsi(res?.stderr).trim();
  if (errText) return errText;
  const outText = stripAnsi(res?.stdout).trim();
  return outText || fallback;
}

function isOfflineJavaError(res) {
  const combined = stripAnsi(`${res?.stderr || ""}\n${res?.stdout || ""}`);
  return /Could not transfer|Unknown host|Temporary failure in name resolution|No plugin found for prefix|Could not resolve|Cannot access .* in offline mode|ENETUNREACH|EAI_AGAIN|ENOTFOUND|Network is unreachable/i.test(
    combined
  );
}

class JavaAdapter extends BaseAdapter {
  constructor() {
    super("JavaAdapter", "Java", "Maven/Gradle");
  }

  async _validateManifests(projectDir, options = {}) {
    return await validateJavaManifests(projectDir, options);
  }

  _mavenRepoArg(projectDir, sandboxEnv) {
    const repoDir = sandboxEnv?.__DOCKER_CONFIG__?.enabled
      ? "/workspace/.m2/repository"
      : path.join(projectDir, ".m2", "repository");
    return `-Dmaven.repo.local=${repoDir}`;
  }

  async _findPlainJavaFiles(projectDir) {
    let rootReal;
    try {
      rootReal = await fs.realpath(projectDir);
    } catch (_) {
      return [];
    }

    const ignored = new Set([".git", "target", "build", ".gradle", ".gradle-cache", ".m2", ".hh_java_out", "node_modules"]);
    const results = [];

    const walk = async (dir, depth) => {
      if (depth > 8) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (ignored.has(e.name)) continue;
          const real = await fs.realpath(full).catch(() => null);
          if (!real || !real.startsWith(rootReal + path.sep)) continue;
          await walk(full, depth + 1);
        } else if (e.isFile() && e.name.endsWith(".java")) {
          const real = await fs.realpath(full).catch(() => null);
          if (!real || !real.startsWith(rootReal + path.sep)) continue;
          results.push(path.relative(projectDir, full).replace(/\\/g, "/"));
        }
      }
    };

    await walk(projectDir, 0);
    return results.sort();
  }

  async detect(projectDir) {
    try {
      const files = await fs.readdir(projectDir);
      if (
        files.includes("pom.xml") ||
        files.includes("build.gradle") ||
        files.includes("build.gradle.kts")
      ) {
        return true;
      }
      const javaFiles = await this._findPlainJavaFiles(projectDir);
      return javaFiles.length > 0;
    } catch (_) {
      return false;
    }
  }

  async _resolveBuildTool(projectDir, sandboxEnv, options = {}) {
    const files = await fs.readdir(projectDir);
    if (files.includes("pom.xml")) {
      const hasWrapper = files.includes("mvnw");
      const probe = await runCommand("mvn", ["-version"], {
        cwd: projectDir,
        timeoutMs: 5000,
        env: sandboxEnv,
        _spawn: options._spawn,
        _execFile: options._execFile,
      });
      return {
        tool: "maven",
        cmd: probe.exitCode === 0 ? "mvn" : (hasWrapper ? "./mvnw" : "mvn"),
        available: probe.exitCode === 0,
        wrapper: hasWrapper,
      };
    }
    if (files.includes("build.gradle") || files.includes("build.gradle.kts")) {
      const gradleCacheDir = path.join(projectDir, ".gradle-cache");
      const gradleTmpDir = path.join(gradleCacheDir, "tmp");
      await fs.mkdir(gradleTmpDir, { recursive: true });
      await fs.chmod(gradleCacheDir, 0o2770);
      await fs.chmod(gradleTmpDir, 0o2770);
      const hasWrapper = files.includes("gradlew");
      const probe = await runCommand("gradle", ["-version"], {
        cwd: projectDir,
        timeoutMs: 15000,
        env: sandboxEnv,
        _spawn: options._spawn,
        _execFile: options._execFile,
      });
      return {
        tool: "gradle",
        cmd: probe.exitCode === 0 ? "gradle" : (hasWrapper ? "./gradlew" : "gradle"),
        available: probe.exitCode === 0,
        wrapper: hasWrapper,
      };
    }
    const probe = await runCommand("javac", ["-version"], {
      cwd: projectDir,
      timeoutMs: 5000,
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    return {
      tool: "javac",
      cmd: "javac",
      available: probe.exitCode === 0,
      wrapper: false,
    };
  }

  _gradleProjectCacheArgs(projectDir, sandboxEnv = {}) {
    const cacheDir = sandboxEnv?.__DOCKER_CONFIG__?.enabled
      ? "/workspace/.gradle-cache/project-cache"
      : path.join(projectDir, ".gradle-cache", "project-cache");
    return ["--project-cache-dir", cacheDir];
  }

  async _findMainJavaClass(projectDir) {
    const javaFiles = await this._findPlainJavaFiles(projectDir);
    for (const rel of javaFiles) {
      const content = await fs.readFile(path.join(projectDir, rel), "utf-8").catch(() => "");
      if (/public\s+static\s+void\s+main\s*\(/.test(content)) {
        const pkgMatch = content.match(/^\s*package\s+([A-Za-z_][A-Za-z0-9_.]*)\s*;/m);
        const classMatch = content.match(/public\s+class\s+([A-Za-z_][A-Za-z0-9_]*)/);
        const simpleName = classMatch ? classMatch[1] : path.basename(rel, ".java");
        return pkgMatch ? `${pkgMatch[1]}.${simpleName}` : simpleName;
      }
    }
    return null;
  }

  async install(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const manifestCheck = await validateJavaManifests(projectDir);
    if (!manifestCheck.valid) {
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: manifestCheck.error,
        errors: [manifestCheck.error],
      };
    }
    const rootFiles = await fs.readdir(projectDir).catch(() => []);
    const usesBuildTool =
      rootFiles.includes("pom.xml") ||
      rootFiles.includes("build.gradle") ||
      rootFiles.includes("build.gradle.kts");
    if (!usesBuildTool) {
      return {
        exitCode: 0,
        durationMs: 0,
        packageManager: "javac",
        output: "No external dependencies to install for standalone Java project.",
        errors: [],
      };
    }
    if (sandboxEnv?.__DOCKER_CONFIG__?.installNetwork) {
      if (rootFiles.includes("pom.xml") && process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL === "true") {
        const resMvn = await resolveMavenDependencies(projectDir, { onLog });
        if (resMvn.exitCode !== 0) {
          return {
            exitCode: 1,
            durationMs: resMvn.durationMs || 0,
            packageManager: "maven",
            output: "",
            errors: resMvn.errors || ["Maven declarative dependency resolution failed"],
          };
        }
        return {
          exitCode: 0,
          durationMs: resMvn.durationMs || 0,
          packageManager: "maven",
          detectedManifest: "pom.xml",
          cacheHit: Boolean(resMvn.cacheHit),
          output: `Resolved ${resMvn.downloadedCount || 0} Maven artifact(s) with SHA-1 verification via SSRF-pinned HTTPS.`,
          errors: [],
        };
      }
      const msg = "Isolated HTTP install proxy is not enabled for Maven/Gradle arbitrary plugin resolution (failing closed). Vendor dependencies or use an offline repository cache.";
      return {
        exitCode: 1,
        durationMs: 0,
        output: "",
        environmentLimitation: msg,
        errors: [msg],
      };
    }
    const info = await this._resolveBuildTool(projectDir, sandboxEnv, options);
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
    const mavenRepoArg = this._mavenRepoArg(projectDir, sandboxEnv);
    const args = info.tool === "maven" ? ["-B", mavenRepoArg, "dependency:resolve"] : ["--no-daemon", ...this._gradleProjectCacheArgs(projectDir, sandboxEnv), "dependencies"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "INSTALLING_DEPENDENCIES",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    const offlineErr =
      res.exitCode !== 0 &&
      isOfflineJavaError(res) &&
      Boolean(sandboxEnv?.__DOCKER_CONFIG__?.enabled && !sandboxEnv?.__DOCKER_CONFIG__?.installNetwork);
    const cleanOut = stripAnsi(res.stdout || res.stderr);
    return {
      exitCode: res.exitCode,
      durationMs: res.durationMs,
      packageManager: info.tool,
      output: cleanOut,
      ...(offlineErr
        ? {
            environmentLimitation: `Java ${info.tool} dependency/plugin resolution was blocked under strict --network=none sandbox isolation. Vendor dependencies cleanly or enable EXECUTION_ALLOW_INSTALL_NETWORK=true for isolated install.`,
          }
        : {}),
      errors: res.exitCode !== 0 ? [cleanCommandError(res, `${cmd} dependency resolution failed`)] : [],
    };
  }

  async build(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const manifestCheck = await validateJavaManifests(projectDir);
    if (!manifestCheck.valid) {
      return {
        status: "failed",
        command: "manifest validation",
        durationMs: 0,
        exitCode: 1,
        outputSummary: manifestCheck.error,
        errors: [manifestCheck.error],
        warnings: [],
      };
    }
    const info = await this._resolveBuildTool(projectDir, sandboxEnv, options);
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
    if (info.tool === "javac") {
      const javaFiles = await this._findPlainJavaFiles(projectDir);
      if (javaFiles.length === 0) {
        return {
          status: "failed",
          command: "javac",
          durationMs: 0,
          exitCode: 1,
          outputSummary: "No Java source files found to compile.",
          errors: ["No .java source files found"],
          warnings: [],
        };
      }
      const outDir = path.join(projectDir, ".hh_java_out");
      await fs.mkdir(outDir, { recursive: true });
      await fs.chmod(outDir, 0o2770);
      const args = ["-d", ".hh_java_out", ...javaFiles];
      const res = await runCommand("javac", args, {
        cwd: projectDir,
        timeoutMs: 90000,
        jobId,
        onLog,
        stage: "BUILDING",
        env: sandboxEnv,
        _spawn: options._spawn,
        _execFile: options._execFile,
      });
      return {
        status: res.exitCode === 0 ? "passed" : "failed",
        command: `javac ${args.join(" ")}`,
        durationMs: res.durationMs,
        exitCode: res.exitCode,
        outputSummary: res.exitCode === 0 ? "Standalone Java compilation succeeded." : "Standalone Java compilation failed.",
        errors: res.exitCode === 0 ? [] : [cleanCommandError(res, "javac compilation failed")],
        warnings: [],
      };
    }
    const cmd = info.tool === "maven" ? "mvn" : "gradle";
    const mavenRepoArg = this._mavenRepoArg(projectDir, sandboxEnv);
    const args = info.tool === "maven" ? ["-B", mavenRepoArg, "-DskipTests", "package"] : ["--no-daemon", ...this._gradleProjectCacheArgs(projectDir, sandboxEnv), "assemble"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 120000,
      jobId,
      onLog,
      stage: "BUILDING",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
    });
    return {
      status: res.exitCode === 0 ? "passed" : "failed",
      command: `${cmd} ${args.join(" ")}`,
      durationMs: res.durationMs,
      exitCode: res.exitCode,
      outputSummary: res.exitCode === 0 ? "Java build succeeded." : "Java build failed.",
      errors: res.exitCode === 0 ? [] : [cleanCommandError(res, "Java compilation failed")],
      warnings: [],
    };
  }

  async test(projectDir, options = {}) {
    const { onLog, jobId, sandboxEnv = {} } = options;
    const info = await this._resolveBuildTool(projectDir, sandboxEnv, options);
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
    if (info.tool === "javac") {
      return {
        status: "no_tests_found",
        framework: "javac",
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
    const mavenRepoArg = this._mavenRepoArg(projectDir, sandboxEnv);
    const args = info.tool === "maven" ? ["-B", mavenRepoArg, "test"] : ["--no-daemon", ...this._gradleProjectCacheArgs(projectDir, sandboxEnv), "test"];
    const res = await runCommand(cmd, args, {
      cwd: projectDir,
      timeoutMs: 90000,
      jobId,
      onLog,
      stage: "RUNNING_TESTS",
      env: sandboxEnv,
      _spawn: options._spawn,
      _execFile: options._execFile,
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
      failures: failed > 0 ? [{ name: "JUnit Suite", message: stripAnsi(out).slice(-800), location: "src/test" }] : [],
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
    if (!jarPath) {
      const outDir = path.join(projectDir, ".hh_java_out");
      const outExists = await fs.lstat(outDir).then((s) => !s.isSymbolicLink() && s.isDirectory()).catch(() => false);
      if (outExists) {
        const mainClass = await this._findMainJavaClass(projectDir);
        if (mainClass) {
          const args = ["-cp", ".hh_java_out", mainClass];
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
          if (onLog) onLog({ level: "info", stage: "STARTING_APPLICATION", message: `Started standalone Java main class ${mainClass} on port ${port}` });
          return {
            ...proc,
            port,
            reachabilityUrl: `http://127.0.0.1:${port}`,
            entryPoint: mainClass,
          };
        }
      }
      return null;
    }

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
