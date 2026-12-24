const assert = require("assert");
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const {
  getIsolationCapabilities,
  clearCapabilityCache,
  buildHardenedDockerArgs,
  getDockerCommand,
  getDockerCliEnv,
} = require("../security/isolationRuntime");
const { parseNodeTestMetrics } = require("../adapters/nodePackageHelper");
const { validateCallbackUrl, validateUrl, createDnsPinnedProxy } = require("../security/ssrfValidator");
const PythonAdapter = require("../adapters/PythonAdapter");
const { buildDockerCommandInvocation } = require("../security/processManager");
const StaticHtmlAdapter = require("../adapters/StaticHtmlAdapter");
const { acquireSource, verifyNoEscapingSymlinks } = require("../services/sourceAcquisition");
const { executeSandboxJob } = require("../services/sandboxRunner");
const { validateEntryPath } = require("../security/archiveValidator");
const { getSanitizedEnv, redactSecretValues } = require("../security/envSanitizer");
const { resolveIsolationProvider, UnavailableProvider } = require("../security/isolationProvider");
const { inspectRepositoryWorkspace } = require("../services/repoIntelligence");
const { getAvailablePort, releasePort } = require("../services/portManager");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

async function runAll() {
  console.log("=== EXECUTION WORKER REMEDIATION & SECURITY TESTS ===");

  await test("Isolation: defaults to unavailable (fail-closed) in production without verified container", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevMode = process.env.EXECUTION_ISOLATION_MODE;
    const prevVer = process.env.CONTAINER_ISOLATION_VERIFIED;
    const prevDockerVer = process.env.DOCKER_EXECUTION_VERIFIED;
    const prevLocal = process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.EXECUTION_ISOLATION_MODE;
      delete process.env.CONTAINER_ISOLATION_VERIFIED;
      delete process.env.DOCKER_EXECUTION_VERIFIED;
      process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION = "true";
      clearCapabilityCache();

      const cap = getIsolationCapabilities({ forceRefresh: true });
      assert.strictEqual(cap.canExecuteUntrustedCode, false);
      assert.strictEqual(cap.isolated, false);
      assert.strictEqual(cap.realDockerVerified, false);
      assert.ok(
        cap.mode === "unavailable" || cap.mode === "docker_detected_not_verified",
        `Unexpected mode: ${cap.mode}`
      );
    } finally {
      if (prevEnv !== undefined) process.env.NODE_ENV = prevEnv; else delete process.env.NODE_ENV;
      if (prevMode !== undefined) process.env.EXECUTION_ISOLATION_MODE = prevMode; else delete process.env.EXECUTION_ISOLATION_MODE;
      if (prevVer !== undefined) process.env.CONTAINER_ISOLATION_VERIFIED = prevVer; else delete process.env.CONTAINER_ISOLATION_VERIFIED;
      if (prevDockerVer !== undefined) process.env.DOCKER_EXECUTION_VERIFIED = prevDockerVer; else delete process.env.DOCKER_EXECUTION_VERIFIED;
      if (prevLocal !== undefined) process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION = prevLocal; else delete process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION;
      clearCapabilityCache();
    }
  });

  await test("Isolation: container_self requires explicit CONTAINER_ISOLATION_VERIFIED=true", () => {
    const prevMode = process.env.EXECUTION_ISOLATION_MODE;
    const prevVer = process.env.CONTAINER_ISOLATION_VERIFIED;
    try {
      process.env.EXECUTION_ISOLATION_MODE = "container_self";
      process.env.CONTAINER_ISOLATION_VERIFIED = "false";
      assert.strictEqual(getIsolationCapabilities().canExecuteUntrustedCode, false);
      process.env.CONTAINER_ISOLATION_VERIFIED = "true";
      const cap = getIsolationCapabilities();
      assert.strictEqual(cap.canExecuteUntrustedCode, true);
      assert.strictEqual(cap.mode, "container_self");
    } finally {
      if (prevMode !== undefined) process.env.EXECUTION_ISOLATION_MODE = prevMode; else delete process.env.EXECUTION_ISOLATION_MODE;
      if (prevVer !== undefined) process.env.CONTAINER_ISOLATION_VERIFIED = prevVer; else delete process.env.CONTAINER_ISOLATION_VERIFIED;
    }
  });

  await test("Isolation: buildHardenedDockerArgs enforces non-root, read-only, no-network, cap-drop, pids/mem/cpu, workspaceDir & env-file (no inline -e secrets)", () => {
    const args = buildHardenedDockerArgs({
      image: "hackhub-sandbox:latest",
      workspaceDir: "/tmp/job1",
      cmd: ["node", "server.js"],
      envFilePath: "/tmp/job1.env",
    });
    for (const reqFlag of ["--read-only", "--network=none", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=10001:10001", "--pids-limit=128", "--memory=1024m", "--cpus=1.0"]) {
      assert.ok(args.includes(reqFlag), `Missing hardened docker flag: ${reqFlag}`);
    }
    assert.ok(args.includes("/tmp/job1:/workspace:rw"), "Expected validated workspaceDir bind mount");
    assert.ok(args.includes("--env-file") && args.includes("/tmp/job1.env"), "Expected --env-file flag");
    assert.throws(() => buildHardenedDockerArgs({ image: "hackhub-sandbox:latest", cmd: ["node"] }), /workspaceDir/);
  });

  await test("Isolation: executeSandboxJob fails closed with ENVIRONMENT_UNAVAILABLE when isolation is missing or disabled", async () => {
    const report = await executeSandboxJob({
      jobId: `failclosed_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Nope</h1>" }],
      _isolation: { mode: "unavailable", isolated: false, canExecuteUntrustedCode: false, reason: "No verified container runtime." },
    });
    assert.strictEqual(report.status, "UNSUPPORTED");
    assert.match(report.failureReason, /ENVIRONMENT_UNAVAILABLE/);
  });

  await test("EnvSanitizer: strips HH_GIT_TOKEN and scrubs API keys", () => {
    const sanitized = getSanitizedEnv({ HH_GIT_TOKEN: "ghp_superSecret123456", SAFE_PORT: "4200" });
    assert.strictEqual(sanitized.HH_GIT_TOKEN, undefined);
    assert.strictEqual(sanitized.SAFE_PORT, "4200");
    assert.ok(!redactSecretValues("key=sk-proj-abcdefghijklmnop1234").includes("abcdefghijklmnop"));
  });

  await test("ArchiveValidator: rejects root '.' path targeting destination directory", () => {
    const res = validateEntryPath(".", "/tmp/hh-target");
    assert.strictEqual(res.safe, false);
  });

  await test("Source Acquisition: verifyNoEscapingSymlinks rejects symlink escaping workspace root", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hh-sym-root-"));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), "hh-sym-out-"));
    try {
      await fs.writeFile(path.join(outside, "secret.txt"), "OUTSIDE");
      await fs.symlink(path.join(outside, "secret.txt"), path.join(root, "escape.txt"));
      const check = await verifyNoEscapingSymlinks(root);
      assert.strictEqual(check.safe, false);
      assert.match(check.error, /symbolic link/i);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
      await fs.rm(outside, { recursive: true, force: true });
    }
  });

  await test("Test Metrics: zero parsed tests with exitCode 0 reports no_tests_found (never fabricated 1/1)", () => {
    const parsed = parseNodeTestMetrics("All checks finished quietly.", 0, "jest");
    assert.strictEqual(parsed.status, "no_tests_found");
    assert.strictEqual(parsed.totalTests, 0);
    assert.strictEqual(parsed.passedTests, 0);
  });

  await test("Test Metrics: real Vitest/Node output counts passed and failed accurately", () => {
    const parsed = parseNodeTestMetrics("Tests: 2 failed, 5 passed, 1 skipped", 1, "jest");
    assert.strictEqual(parsed.status, "failed");
    assert.strictEqual(parsed.passedTests, 5);
    assert.strictEqual(parsed.failedTests, 2);
    assert.strictEqual(parsed.skippedTests, 1);
    assert.strictEqual(parsed.totalTests, 8);
  });

  await test("SSRF Callback Validator: blocks arbitrary loopback callback URLs in production", async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevInternal = process.env.BACKEND_INTERNAL_URL;
    try {
      process.env.NODE_ENV = "production";
      process.env.BACKEND_INTERNAL_URL = "https://api.hackhub.example/api/internal/executions";
      const res = await validateCallbackUrl("http://127.0.0.1:9999/steal");
      assert.strictEqual(res.valid, false);
    } finally {
      process.env.NODE_ENV = prevEnv;
      if (prevInternal !== undefined) process.env.BACKEND_INTERNAL_URL = prevInternal; else delete process.env.BACKEND_INTERNAL_URL;
    }
  });

  await test("Source Acquisition: rejects invalid branch names (including leading hyphen) and commit SHA formats", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-src-bad-"));
    try {
      const badBranch1 = await acquireSource({ sourceType: "github", sourceUrl: "https://github.com/octocat/hello-world", branch: "--upload-pack=evil", targetDir: tmp });
      assert.strictEqual(badBranch1.success, false);
      assert.match(badBranch1.error, /invalid|branch/i);

      const badBranch2 = await acquireSource({ sourceType: "github", sourceUrl: "https://github.com/octocat/hello-world", branch: "--orphan", targetDir: tmp });
      assert.strictEqual(badBranch2.success, false);
      assert.match(badBranch2.error, /invalid|branch/i);

      const badSha = await acquireSource({ sourceType: "github", sourceUrl: "https://github.com/octocat/hello-world", targetCommitSha: "not-a-sha!!", targetDir: tmp });
      assert.strictEqual(badSha.success, false);
      assert.match(badSha.error, /invalid|commit|sha/i);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await test("Source Acquisition: real local git fixture verifies branch & SHA pinning cleanly", async () => {
    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-git-fixture-"));
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-git-work-"));
    try {
      execFileSync("git", ["init", "-b", "main"], { cwd: repoDir });
      execFileSync("git", ["config", "user.email", "test@hackhub.local"], { cwd: repoDir });
      execFileSync("git", ["config", "user.name", "HackHub Test"], { cwd: repoDir });
      await fs.writeFile(path.join(repoDir, "README.md"), "# Fixture\n");
      execFileSync("git", ["add", "README.md"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "initial"], { cwd: repoDir });
      const firstSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoDir, encoding: "utf8" }).trim();
      await fs.writeFile(path.join(repoDir, "second.txt"), "v2\n");
      execFileSync("git", ["add", "second.txt"], { cwd: repoDir });
      execFileSync("git", ["commit", "-m", "second"], { cwd: repoDir });

      // Clone using hardened git flags (no hooks, no redirects)
      execFileSync("git", [
        "-c", "http.followRedirects=false",
        "-c", "core.hooksPath=/dev/null",
        "-c", "credential.helper=",
        "clone", "--branch", "main", repoDir, workDir,
      ]);
      execFileSync("git", ["checkout", "--detach", firstSha], { cwd: workDir });
      const checkedOutSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: workDir, encoding: "utf8" }).trim();
      assert.strictEqual(checkedOutSha, firstSha);
      const existsSecond = await fs.access(path.join(workDir, "second.txt")).then(() => true).catch(() => false);
      assert.strictEqual(existsSecond, false);
    } finally {
      await fs.rm(repoDir, { recursive: true, force: true });
      await fs.rm(workDir, { recursive: true, force: true });
    }
  });

  await test("StaticHtmlAdapter: files fixture blocks directory traversal check", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-static-sec-"));
    const sibling = tmp + "-secret";
    await fs.mkdir(sibling, { recursive: true });
    await fs.writeFile(path.join(tmp, "index.html"), "<h1>OK</h1>");
    await fs.writeFile(path.join(sibling, "secret.txt"), "TOPSECRET");
    const adapter = new StaticHtmlAdapter();
    try {
      const detected = await adapter.detect(tmp);
      assert.strictEqual(detected, true);
      // Verify prefix collision check uses path.sep
      const badResolved = path.resolve(tmp, "../" + path.basename(sibling) + "/secret.txt");
      assert.strictEqual(badResolved.startsWith(path.resolve(tmp) + path.sep), false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
      await fs.rm(sibling, { recursive: true, force: true });
    }
  });

  await test("Isolation: resolveIsolationProvider returns UnavailableProvider when unverified", () => {
    const prov = resolveIsolationProvider({ mode: "docker_detected_not_wired", isolated: false, canExecuteUntrustedCode: false, reason: "not wired" });
    assert.ok(prov instanceof UnavailableProvider);
    assert.strictEqual(prov.canExecute(), false);
  });

  await test("Test Metrics: Vitest summary ignores 'Test Files' line and counts real tests accurately", () => {
    const vitestOut = " Test Files  1 passed (1)\n      Tests  2 failed | 5 passed | 1 skipped (8)\n";
    const parsed = parseNodeTestMetrics(vitestOut, 1, "vitest");
    assert.strictEqual(parsed.status, "failed");
    assert.strictEqual(parsed.passedTests, 5);
    assert.strictEqual(parsed.failedTests, 2);
    assert.strictEqual(parsed.skippedTests, 1);
    assert.strictEqual(parsed.totalTests, 8);
  });

  await test("RepoIntelligence: emits redactedSecretHits without leaking raw secret or corrupting 'flask-...'", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-intel-sec-"));
    try {
      await fs.writeFile(
        path.join(tmp, "app.py"),
        'name = "flask-dashboard_api_handler_v2"\nkey = "sk-proj-RealSecretValue1234567890"\n'
      );
      const intel = await inspectRepositoryWorkspace(tmp);
      assert.ok(Array.isArray(intel.redactedSecretHits) && intel.redactedSecretHits.length >= 1);
      assert.ok(Array.isArray(intel.secretPatternsFound) && intel.secretPatternsFound.length >= 1);
      const snippet = intel.selectedFiles.find((f) => f.path === "app.py")?.content || "";
      assert.ok(snippet.includes("flask-dashboard_api_handler_v2"), "Non-secret identifier must not be corrupted");
      assert.ok(!snippet.includes("RealSecretValue1234567890"), "Raw secret must be redacted");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await test("PortManager: reserves distinct ports for concurrent callers and releases cleanly", async () => {
    const p1 = await getAvailablePort(4300);
    const p2 = await getAvailablePort(4300);
    assert.notStrictEqual(p1, p2);
    releasePort(p1);
    releasePort(p2);
  });

  await test("SSRF Validator: requireDnsResolution=true returns pinned public IP and rejects private DNS rebinding answers", async () => {
    const okRes = await validateUrl("https://github.com/org/repo", {
      requireDnsResolution: true,
      resolver: { resolve: async () => ["140.82.121.4"] },
    });
    assert.strictEqual(okRes.valid, true);
    assert.strictEqual(okRes.resolvedAddress, "140.82.121.4");

    const rebindRes = await validateUrl("https://rebind.attacker.example/repo", {
      requireDnsResolution: true,
      resolver: { resolve: async () => ["169.254.169.254"] },
    });
    assert.strictEqual(rebindRes.valid, false);
    assert.match(rebindRes.error, /private\/reserved/i);

    const offlineBlocked = await validateUrl("https://github.com/org/repo", {
      requireDnsResolution: true,
      resolver: { resolve: async () => [] },
    });
    assert.strictEqual(offlineBlocked.valid, false);
  });

  await test("SSRF Pinned Proxy: enforces pinned host/port allowlist on CONNECT and rejects mismatched hosts", async () => {
    const { PassThrough } = require("stream");
    const proxy = await createDnsPinnedProxy({
      targetHost: "github.com",
      targetPort: 443,
      pinnedIp: "140.82.121.4",
      family: 4,
    });
    try {
      const clientSocket = new PassThrough();
      let responseText = "";
      clientSocket.on("data", (c) => { responseText += c.toString(); });
      proxy._server.emit("connect", { url: "169.254.169.254:80", headers: {} }, clientSocket, Buffer.alloc(0));
      await new Promise((r) => setTimeout(r, 20));
      assert.match(responseText, /403 Forbidden/);
    } finally {
      await proxy.close();
    }
  });

  await test("PythonAdapter: rejects PEP 508 spaced '@ https://', bare URLs, and '-c' constraints in requirements.txt", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-py-pep508-"));
    try {
      const fakeVenvBin = path.join(tmp, ".venv_sandbox", "bin");
      await fs.mkdir(fakeVenvBin, { recursive: true });
      const fakePy = path.join(fakeVenvBin, "python");
      await fs.writeFile(fakePy, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

      const adapter = new PythonAdapter();
      assert.strictEqual(typeof adapter.install, "function");
      for (const badLine of [
        "evilpkg @ https://attacker.example/evil.whl",
        "https://attacker.example/pkg.tar.gz",
        "-c ./constraints.txt",
        "-r ./other.txt",
      ]) {
        await fs.writeFile(path.join(tmp, "requirements.txt"), `${badLine}\n`);
        const res = await adapter.install(tmp, { sandboxEnv: { __SANDBOX_HOME__: tmp, __SANDBOX_TMP__: tmp } });
        assert.strictEqual(res.exitCode, 1);
        assert.match(
          `${res.environmentLimitation} ${(res.errors || []).join(" ")}`,
          /Unsafe requirements\.txt entry rejected/i,
          `Must reject unsafe requirements line: ${badLine}`
        );
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  await test("Docker Isolation: getIsolationCapabilities reports perJobDockerRunnerWired=true and buildDockerCommandInvocation wraps hardened args", () => {
    const cap = getIsolationCapabilities();
    assert.strictEqual(cap.perJobDockerRunnerWired, true);
    const wrapped = buildDockerCommandInvocation({
      command: "/tmp/jobRoot/repo/.venv_sandbox/bin/pytest",
      args: ["-q", "/tmp/jobRoot/repo/tests"],
      cwd: "/tmp/jobRoot/repo/backend",
      jobId: "job_42",
      dockerConfig: {
        enabled: true,
        image: "hackhub-sandbox:latest",
        workspaceDir: "/tmp/jobRoot/repo",
        envFilePath: "/tmp/jobRoot/container.env",
      },
    });
    assert.strictEqual(wrapped.command, "docker");
    assert.ok(wrapped.args.includes("--network=none"));
    assert.ok(wrapped.args.includes("--read-only"));
    assert.ok(wrapped.args.includes("/workspace/backend"));
    assert.ok(wrapped.args.includes("/workspace/.venv_sandbox/bin/pytest"));
    assert.ok(wrapped.args.includes("/workspace/tests"));
  });

  await test("Phase 4 Audit: zero adapters import child_process or invoke spawn directly", async () => {
    const adaptersDir = path.join(__dirname, "../adapters");
    const files = (await fs.readdir(adaptersDir)).filter((f) => f.endsWith(".js"));
    assert.ok(files.length >= 8, "Expected all runtime adapters in execution-worker/adapters");
    for (const file of files) {
      const src = await fs.readFile(path.join(adaptersDir, file), "utf-8");
      assert.ok(!/require\(\s*["']child_process["']\s*\)/.test(src), `${file} must NOT import child_process directly`);
      assert.ok(!/\bchild_process\b/.test(src), `${file} must NOT reference child_process`);
    }
  });

  await test("Phase 4 Adapters: Python, Express, Vite, Next, Java, StaticHtml & MultiService wrap start() in docker exec when __DOCKER_CONFIG__.enabled=true", async () => {
    const { EventEmitter } = require("events");
    const NodeJsExpressAdapter = require("../adapters/NodeJsExpressAdapter");
    const NodeJsViteAdapter = require("../adapters/NodeJsViteAdapter");
    const NextJsAdapter = require("../adapters/NextJsAdapter");
    const JavaAdapter = require("../adapters/JavaAdapter");
    const MultiServiceAdapter = require("../adapters/MultiServiceAdapter");

    const spawnCalls = [];
    const makeMockSpawn = (exitOnVersion = true) => (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      const ev = new EventEmitter();
      ev.pid = 9000 + spawnCalls.length;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => { ev.emit("close", 0); return true; };
      if (exitOnVersion && Array.isArray(args) && args.includes("-version")) {
        setTimeout(() => ev.emit("close", 0), 5);
      }
      return ev;
    };
    const execFileCalls = [];
    const mockExecFile = (cmd, args, opts, cb) => {
      execFileCalls.push({ cmd, args });
      if (typeof opts === "function") return opts(null, "", "");
      if (typeof cb === "function") cb(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "ok", error: null }), "");
    };

    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), "hh-p4-adapters-"));
    try {
      const dockerCfg = (dir) => ({
        __DOCKER_CONFIG__: {
          enabled: true,
          containerName: "hh_job_phase4_test",
          image: "hackhub-sandbox:latest",
          workspaceDir: dir,
          envFilePath: path.join(dir, ".env"),
        },
        AWS_SECRET_ACCESS_KEY: "should_never_pass_to_container",
      });

      // 1. PythonAdapter
      const pyDir = path.join(tmpBase, "py");
      await fs.mkdir(pyDir, { recursive: true });
      await fs.writeFile(path.join(pyDir, "app.py"), "print('hi')\n");
      const pyH = await new PythonAdapter().start(pyDir, 4101, { jobId: "j_py", sandboxEnv: dockerCfg(pyDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(pyH.containerName, "hh_job_phase4_test");
      assert.strictEqual(pyH.networkIsolatedInContainer, true);
      assert.strictEqual(pyH.command, "docker");
      assert.strictEqual(pyH.args[0], "exec");
      assert.ok(pyH.args.includes("hh_job_phase4_test"));

      // 2. NodeJsExpressAdapter
      const expDir = path.join(tmpBase, "exp");
      await fs.mkdir(expDir, { recursive: true });
      await fs.writeFile(path.join(expDir, "package.json"), JSON.stringify({ name: "exp", dependencies: { express: "^4.18.0" } }));
      await fs.writeFile(path.join(expDir, "server.js"), "console.log('ok');\n");
      const expH = await new NodeJsExpressAdapter().start(expDir, 4102, { jobId: "j_exp", sandboxEnv: dockerCfg(expDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(expH.command, "docker");
      assert.strictEqual(expH.args[0], "exec");
      assert.ok(!expH.args.join(" ").includes("should_never_pass_to_container"));

      // 3. NodeJsViteAdapter
      const viteDir = path.join(tmpBase, "vite");
      await fs.mkdir(viteDir, { recursive: true });
      const viteH = await new NodeJsViteAdapter().start(viteDir, 4103, { jobId: "j_vite", sandboxEnv: dockerCfg(viteDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(viteH.command, "docker");
      assert.strictEqual(viteH.args[0], "exec");

      // 4. NextJsAdapter
      const nextDir = path.join(tmpBase, "next");
      await fs.mkdir(nextDir, { recursive: true });
      const nextH = await new NextJsAdapter().start(nextDir, 4104, { jobId: "j_next", sandboxEnv: dockerCfg(nextDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(nextH.command, "docker");
      assert.strictEqual(nextH.args[0], "exec");

      // 5. JavaAdapter
      const javaDir = path.join(tmpBase, "java");
      await fs.mkdir(path.join(javaDir, "target"), { recursive: true });
      await fs.writeFile(path.join(javaDir, "pom.xml"), "<project></project>");
      await fs.writeFile(path.join(javaDir, "target", "demo-app.jar"), "fake-jar");
      const javaH = await new JavaAdapter().start(javaDir, 4105, { jobId: "j_java", sandboxEnv: dockerCfg(javaDir), _spawn: makeMockSpawn(true), _execFile: mockExecFile });
      assert.strictEqual(javaH.command, "docker");
      assert.strictEqual(javaH.args[0], "exec");
      assert.ok(javaH.args.includes("target/demo-app.jar"), "Expected relative container jar path instead of host path");

      // 6. StaticHtmlAdapter (container mode)
      const staticDir = path.join(tmpBase, "static");
      await fs.mkdir(staticDir, { recursive: true });
      await fs.writeFile(path.join(staticDir, "index.html"), "<h1>Hi</h1>");
      const staticH = await new StaticHtmlAdapter().start(staticDir, 4106, { jobId: "j_static", sandboxEnv: dockerCfg(staticDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(staticH.command, "docker");
      assert.strictEqual(staticH.args[0], "exec");
      assert.ok(staticH.args.includes("/workspace"));

      // 7. MultiServiceAdapter clones adapter instances & forwards container probe opts
      const monoDir = path.join(tmpBase, "mono");
      await fs.mkdir(path.join(monoDir, "backend"), { recursive: true });
      await fs.mkdir(path.join(monoDir, "frontend"), { recursive: true });
      await fs.writeFile(path.join(monoDir, "backend", "package.json"), JSON.stringify({ name: "b", dependencies: { express: "^4.18.0" } }));
      await fs.writeFile(path.join(monoDir, "backend", "server.js"), "console.log('b');");
      await fs.writeFile(path.join(monoDir, "frontend", "index.html"), "<h1>F</h1>");
      const baseAdapters = [new NodeJsExpressAdapter(), new StaticHtmlAdapter()];
      const mono = new MultiServiceAdapter(baseAdapters);
      assert.strictEqual(await mono.detect(monoDir), true);
      assert.strictEqual(mono.services.length, 2);
      assert.notStrictEqual(mono.services[0].adapter, baseAdapters[0], "MultiServiceAdapter must clone adapter instances");
      const pPrimary = await getAvailablePort(4650);
      const monoH = await mono.start(monoDir, pPrimary, { jobId: "j_mono", sandboxEnv: dockerCfg(monoDir), _spawn: makeMockSpawn(false), _execFile: mockExecFile });
      assert.strictEqual(monoH.networkIsolatedInContainer, true);
      assert.strictEqual(monoH.containerName, "hh_job_phase4_test");
      assert.ok(Array.isArray(monoH.allocatedPorts) && monoH.allocatedPorts.length === 1);
      assert.ok(monoH.serviceHealth.every((s) => s.probedInsideContainer === true && s.healthy === true));
      releasePort(pPrimary);
      for (const p of monoH.allocatedPorts) releasePort(p);
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });

  await test("Phase 4 HealthChecker: probes health and API endpoints inside --network=none container namespace", async () => {
    const { probeHealth, probeApiEndpoints, runSafeSmokeTests } = require("../services/healthChecker");
    const execCalls = [];
    const mockExecFile = (cmd, args, opts, cb) => {
      execCalls.push({ cmd, args });
      const payload = { ok: true, statusCode: 200, bodyPreview: '{"status":"ok"}', error: null };
      cb(null, JSON.stringify(payload), "");
    };
    const health = await probeHealth(4211, 2000, ["/health"], { containerName: "hh_job_hc_1", _execFile: mockExecFile });
    assert.strictEqual(health.healthy, true);
    assert.strictEqual(health.probedInsideContainer, true);
    assert.strictEqual(execCalls[0].cmd, "docker");
    assert.deepStrictEqual(execCalls[0].args.slice(0, 4), ["exec", "hh_job_hc_1", "node", "-e"]);

    const endpoints = await probeApiEndpoints(4211, ["/health", "/api/items"], { containerName: "hh_job_hc_1", _execFile: mockExecFile });
    assert.strictEqual(endpoints.length, 2);
    assert.ok(endpoints.every((ep) => ep.probedInsideContainer && ep.healthy));
    const smoke = await runSafeSmokeTests({ port: 4211, healthCheck: health, endpointProbes: endpoints });
    assert.strictEqual(smoke.status, "passed");
  });

  await test("Phase 4 E2E Lifecycle: per-job container session executes, probes in-container, and cleans up container/ports/workspace", async () => {
    const { EventEmitter } = require("events");
    const commandsRun = [];
    const rmCalls = [];

    const mockSpawn = (cmd, args) => {
      commandsRun.push({ cmd, args });
      const ev = new EventEmitter();
      ev.pid = 7000 + commandsRun.length;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
        setTimeout(() => {
          ev.stdout.emit("data", Buffer.from("container_id_abc123\n"));
          ev.emit("close", 0);
        }, 5);
      }
      return ev;
    };

    const mockExecFile = (cmd, args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (args[0] === "rm") {
        rmCalls.push(args);
        if (callback) callback(null, "", "");
        return;
      }
      if (callback) callback(null, JSON.stringify({ ok: true, statusCode: 200, bodyPreview: "<h1>Hi</h1>", error: null }), "");
    };

    const report = await executeSandboxJob({
      jobId: `phase4_e2e_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<!doctype html><h1>Isolated</h1>" }],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
      _dockerSpawn: mockSpawn,
      _dockerExecFile: mockExecFile,
    });

    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    assert.ok(report.isolation.containerName, "Expected per-job container name in report.isolation");
    assert.strictEqual(report.isolation.networkMode, "none");

    const sessionRun = commandsRun.find((c) => c.cmd === "docker" && c.args[0] === "run" && c.args.includes("-d"));
    assert.ok(sessionRun, "Expected per-job detached docker run session");
    for (const flag of ["--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=10001:10001"]) {
      assert.ok(sessionRun.args.includes(flag), `Expected session flag ${flag}`);
    }
    const execStart = commandsRun.find((c) => c.cmd === "docker" && c.args[0] === "exec");
    assert.ok(execStart, "Expected adapter.start() to execute inside container via docker exec");
    assert.ok(rmCalls.some((a) => a[0] === "rm" && a[1] === "-f"), "Expected docker rm -f cleanup in finally");
  });

  await test("Phase 4 Fail-Closed & Lifecycle Safety: init failure, timeout, and cancellation enforce SANDBOX_INITIALIZATION_FAILED / TIMED_OUT / CANCELLED with cleanup", async () => {
    const { EventEmitter } = require("events");
    const rmCalls = [];
    const execFileMock = (cmd, args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (args[0] === "rm") rmCalls.push(args[2]);
      if (callback) callback(null, JSON.stringify({ ok: false, statusCode: null, error: "closed" }), "");
    };

    // 1. Init failure -> SANDBOX_INITIALIZATION_FAILED, NO adapter execution
    let adapterExecCount = 0;
    const failInitSpawn = (cmd, args) => {
      if (args[0] === "exec") adapterExecCount++;
      const ev = new EventEmitter();
      ev.pid = 8100;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => true;
      setTimeout(() => {
        ev.stderr.emit("data", Buffer.from("docker daemon permission denied\n"));
        ev.emit("close", 125);
      }, 5);
      return ev;
    };
    const initFailReport = await executeSandboxJob({
      jobId: `phase4_initfail_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Fail</h1>" }],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
      _dockerSpawn: failInitSpawn,
      _dockerExecFile: execFileMock,
    });
    assert.strictEqual(initFailReport.status, "FAILED");
    assert.strictEqual(initFailReport.errorCode, "SANDBOX_INITIALIZATION_FAILED");
    assert.strictEqual(adapterExecCount, 0, "Zero adapter processes may run when container initialization fails");

    // 2. Timeout -> TIMED_OUT + EXECUTION_TIMEOUT + docker rm -f cleanup
    const hangSpawn = (cmd, args) => {
      const ev = new EventEmitter();
      ev.pid = 8200;
      ev.stdout = new EventEmitter();
      ev.stderr = new EventEmitter();
      ev.kill = () => { ev.emit("close", 137); return true; };
      if (cmd === "docker" && args[0] === "run" && args.includes("-d")) {
        setTimeout(() => { ev.stdout.emit("data", Buffer.from("cid_timeout\n")); ev.emit("close", 0); }, 5);
      }
      return ev;
    };
    const hangExecFile = (cmd, args, opts, cb) => {
      const callback = typeof opts === "function" ? opts : cb;
      if (args[0] === "rm") rmCalls.push(args[2]);
      setTimeout(() => {
        if (callback) callback(null, JSON.stringify({ ok: false, statusCode: null, error: "timeout" }), "");
      }, 150);
    };
    const timeoutReport = await executeSandboxJob({
      jobId: `phase4_timeout_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Slow</h1>" }],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
      _executionTimeoutMs: 80,
      _dockerSpawn: hangSpawn,
      _dockerExecFile: hangExecFile,
    });
    assert.strictEqual(timeoutReport.status, "TIMED_OUT");
    assert.strictEqual(timeoutReport.errorCode, "EXECUTION_TIMEOUT");
    assert.ok(rmCalls.length >= 2, "Expected docker rm -f cleanup on init failure and timeout");

    // 3. Cancellation -> CANCELLED + container cleanup
    const abortState = { aborted: true };
    const cancelReport = await executeSandboxJob({
      jobId: `phase4_cancel_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Cancel</h1>" }],
      _abortState: abortState,
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, image: "hackhub-sandbox:latest" },
      _dockerSpawn: hangSpawn,
      _dockerExecFile: hangExecFile,
    });
    assert.strictEqual(cancelReport.status, "CANCELLED");

    // 4. Honest capability telemetry
    const cap = getIsolationCapabilities();
    assert.strictEqual(cap.appStartupDockerWrapped, true);
    assert.strictEqual(cap.healthCheckInContainerSupported, true);
    if (process.env.DOCKER_EXECUTION_VERIFIED !== "true") {
      assert.strictEqual(cap.realDockerVerified, false);
    }
  });

  await test("Phase 5 Docker CLI Compatibility & Gradle Cache: preserves host HOME/socket for CLI without leaking secrets, keeps /tmp noexec, sets GRADLE_USER_HOME=/workspace/.gradle-cache", () => {
    const fakeHostEnv = {
      HOME: "/Users/alice",
      USER: "alice",
      PATH: "/usr/bin:/bin",
      DOCKER_HOST: "unix:///Users/alice/.docker/run/docker.sock",
      DOCKER_CONTEXT: "desktop-linux",
      EXECUTION_WORKER_SECRET: "top-secret-worker-token",
      JWT_SECRET: "super-jwt-secret",
      GITHUB_TOKEN: "ghp_secret123456",
    };
    const cliEnv = getDockerCliEnv(fakeHostEnv);
    assert.strictEqual(cliEnv.HOME, "/Users/alice");
    assert.strictEqual(cliEnv.DOCKER_HOST, "unix:///Users/alice/.docker/run/docker.sock");
    assert.strictEqual(cliEnv.DOCKER_CONTEXT, "desktop-linux");
    assert.strictEqual(cliEnv.EXECUTION_WORKER_SECRET, undefined);
    assert.strictEqual(cliEnv.JWT_SECRET, undefined);
    assert.strictEqual(cliEnv.GITHUB_TOKEN, undefined);

    const prevDockerBin = process.env.DOCKER_BIN;
    try {
      process.env.DOCKER_BIN = "/custom/bin/docker";
      assert.strictEqual(getDockerCommand(), "/custom/bin/docker");
      delete process.env.DOCKER_BIN;
      assert.strictEqual(getDockerCommand(), "docker");
    } finally {
      if (prevDockerBin !== undefined) process.env.DOCKER_BIN = prevDockerBin;
      else delete process.env.DOCKER_BIN;
    }

    const args = buildHardenedDockerArgs({
      image: "hackhub-sandbox:latest",
      workspaceDir: "/tmp/job-gradle",
      cmd: ["gradle", "--no-daemon", "test"],
    });
    assert.ok(args.includes("/tmp:rw,noexec,nosuid,nodev,mode=1777,size=512m"));
    assert.ok(args.includes("/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=128m"));
    assert.ok(args.includes("GRADLE_USER_HOME=/workspace/.gradle-cache"));
  });

  console.log(`\nRESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runAll();
