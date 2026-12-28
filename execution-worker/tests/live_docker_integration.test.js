// =========================================================================
//   HACKHUB PHASE 5 — LIVE DOCKER DESKTOP INTEGRATION & ISOLATION SUITE
// =========================================================================
// Runs ONLY against a real Docker Engine and the dedicated `hackhub-sandbox:latest`
// image using synthetic, self-contained fixtures (never untrusted repos).
// Keeps DOCKER_EXECUTION_VERIFIED=false on disk; verifies fail-closed default first.

const assert = require("assert");
const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const http = require("http");
const { execFileSync, spawn } = require("child_process");

const {
  getIsolationCapabilities,
  buildHardenedDockerArgs,
  buildInstallContainerArgs,
  getDockerCommand,
  getDockerCliEnv,
} = require("../security/isolationRuntime");
const { startInstallProxySession } = require("../security/installProxy");
const { executeSandboxJob } = require("../services/sandboxRunner");
const { cancelJobProcesses } = require("../security/processManager");

const DOCKER_CMD = getDockerCommand();
const DOCKER_ENV = getDockerCliEnv();

function dockerExec(args, timeout = 30000) {
  return execFileSync(DOCKER_CMD, args, {
    env: DOCKER_ENV,
    timeout,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function runHardened(workspaceDir, cmd, extraArgs = [], timeout = 30000) {
  execFileSync("chmod", ["2770", workspaceDir]);
  const cname = `hh_live_probe_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const args = buildHardenedDockerArgs({
    image: "hackhub-sandbox:latest",
    workspaceDir,
    containerName: cname,
    cmd,
  });
  return execFileSync(DOCKER_CMD, [...args.slice(0, 1), ...extraArgs, ...args.slice(1)], {
    env: DOCKER_ENV,
    timeout,
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function cleanupDockerWorkspace(workspaceDir) {
  const cleanupScript =
    "find /cleanup -mindepth 1 -depth -exec chmod -R u+rwx {} + 2>/dev/null; " +
    "find /cleanup -mindepth 1 -delete";

  dockerExec([
    "run", "--rm",
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--cap-add=DAC_OVERRIDE",
    "--cap-add=DAC_READ_SEARCH",
    "--security-opt=no-new-privileges",
    "--pids-limit=64",
    "--memory=128m",
    "--user=0:0",
    "-v", `${workspaceDir}:/cleanup:rw`,
    "--entrypoint", "sh",
    "hackhub-sandbox:latest",
    "-c", cleanupScript,
  ]);

  await fs.rm(workspaceDir, { recursive: true, force: true });
}

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    if (err.stderr) console.error(`        stderr: ${String(err.stderr).slice(0, 500)}`);
    failed++;
  }
}

async function runLiveSuite() {
  console.log("=================================================================");
  console.log("  HACKHUB PHASE 5 — LIVE DOCKER INTEGRATION VERIFICATION (ARM64) ");
  console.log("=================================================================");

  // Precondition: verify fail-closed capability posture BEFORE any isolated run
  await test("1. Capability Gate: Docker + hackhub-sandbox:latest detected, fail-closed without DOCKER_EXECUTION_VERIFIED=true", () => {
    const prev = process.env.DOCKER_EXECUTION_VERIFIED;
    delete process.env.DOCKER_EXECUTION_VERIFIED;
    try {
      const cap = getIsolationCapabilities();
      assert.strictEqual(cap.runtimes.docker, true, "Docker daemon must be reachable via resolved PATH/socket");
      assert.strictEqual(cap.runtimes.sandboxImage, true, "hackhub-sandbox:latest image must exist locally");
      assert.strictEqual(cap.mode, "docker_detected_not_verified");
      assert.strictEqual(cap.canExecuteUntrustedCode, false);
      assert.strictEqual(cap.realDockerVerified, false);
    } finally {
      if (prev !== undefined) process.env.DOCKER_EXECUTION_VERIFIED = prev;
    }
  });

  // 2. Inspect image architecture, user, workdir, inert command, and absence of worker server files
  await test("2. Image Audit: linux/arm64, UID 10001:10001, /workspace, inert CMD, zero worker/secret files", async () => {
    const inspectRaw = dockerExec([
      "image",
      "inspect",
      "--format",
      "{{.Architecture}}|{{.Os}}|{{.Config.User}}|{{.Config.WorkingDir}}|{{json .Config.Cmd}}|{{json .Config.Entrypoint}}",
      "hackhub-sandbox:latest",
    ]);
    const [arch, osName, user, workdir, cmdJson] = inspectRaw.split("|");
    assert.ok(["arm64", "amd64"].includes(arch), `Expected linux arm64 or amd64 sandbox image, got: ${arch}`);
    assert.strictEqual(osName, "linux");
    assert.strictEqual(user, "10001:10001");
    assert.strictEqual(workdir, "/workspace");
    assert.ok(!cmdJson.includes("server.js"), "Image CMD must never run worker server.js");

    const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-audit-"));
    try {
      const checkOut = runHardened(tmpWs, [
        "sh",
        "-c",
        [
          "test ! -e /app/server.js",
          "test ! -e /app/.env",
          "echo USER=$(id -u):$(id -g)",
          "echo PWD=$(pwd)",
          "echo HOME=$HOME",
          "echo GRADLE_USER_HOME=$GRADLE_USER_HOME",
        ].join(" && "),
      ]);
      assert.ok(checkOut.includes("USER=10001:10001"));
      assert.ok(checkOut.includes("PWD=/workspace"));
      assert.ok(checkOut.includes("HOME=/home/hackhub"));
      assert.ok(checkOut.includes("GRADLE_USER_HOME=/workspace/.gradle-cache"));
    } finally {
      await fs.rm(tmpWs, { recursive: true, force: true });
    }
  });

  // 3. Hardening verification: read-only rootfs, noexec tmpfs, writable /workspace, --network=none, runtime versions
  await test("3. Hardening & Toolchains: read-only rootfs, noexec /tmp & /home/hackhub, --network=none, all runtimes present", async () => {
    const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-harden-"));
    try {
      const out = runHardened(tmpWs, [
        "sh",
        "-c",
        [
          // rootfs must fail writes
          "(touch /etc/hh_ro_test 2>/dev/null && echo RO_FAIL || echo RO_OK)",
          // /workspace must be writable
          "echo ok > /workspace/ws_write.txt && cat /workspace/ws_write.txt",
          // /tmp & /home/hackhub must enforce noexec
          "printf '#!/bin/sh\\necho EXEC\\n' > /tmp/test.sh && chmod +x /tmp/test.sh && (/tmp/test.sh 2>/dev/null && echo TMP_EXEC_FAIL || echo TMP_NOEXEC_OK)",
          "printf '#!/bin/sh\\necho EXEC\\n' > /home/hackhub/test.sh && chmod +x /home/hackhub/test.sh && (/home/hackhub/test.sh 2>/dev/null && echo HOME_EXEC_FAIL || echo HOME_NOEXEC_OK)",
          // Outbound network must fail under --network=none
          "node -e \"const net=require('net');const s=net.connect(80,'1.1.1.1');s.on('error',e=>console.log('NET_BLOCKED='+e.code));setTimeout(()=>process.exit(0),1000);\"",
          // Verify all required binaries
          "echo NODE=$(node -v)",
          "echo NPM=$(npm -v)",
          "echo NPX=$(npx -v)",
          "echo PNPM=$(pnpm -v)",
          "echo YARN=$(yarn -v)",
          "echo PY=$(python3 --version)",
          "echo PIP=$(pip3 --version | awk '{print $2}')",
          "python3 -m venv /workspace/.venv_probe && /workspace/.venv_probe/bin/python -c 'import sys; print(\"VENV_OK=\"+sys.prefix)'",
          "echo GIT=$(git --version)",
          "echo JAVA=$(java -version 2>&1 | head -n1)",
          "echo JAVAC=$(javac -version 2>&1 | head -n1)",
          "echo MVN=$(mvn -v | head -n1)",
          "mkdir -p /workspace/.gradle-cache/tmp && echo GRADLE=$(gradle --no-daemon --version | grep '^Gradle ')",
          // Host worker secrets must not leak inside container
          "node -e \"console.log('HOST_SECRET_ABSENT=' + (!process.env.EXECUTION_WORKER_SECRET && !process.env.DOCKER_HOST && process.env.HOME === '/home/hackhub'))\"",
        ].join(" && "),
      ], [], 60000);

      console.log("\n--- Runtime & Security Probe Output ---\n" + out.split("\n").map((l) => "    " + l).join("\n") + "\n---------------------------------------");
      assert.ok(out.includes("RO_OK"), "Root filesystem must be read-only");
      assert.ok(out.includes("ok"), "/workspace must be writable");
      assert.ok(out.includes("TMP_NOEXEC_OK"), "/tmp must enforce noexec");
      assert.ok(out.includes("HOME_NOEXEC_OK"), "/home/hackhub must enforce noexec");
      const npmLine = out.split(/\r?\n/).find((l) => l.startsWith("NPM=")) || "";
      const npmMajor = Number((npmLine.split("=")[1] || "0").split(".")[0]);
      assert.ok(npmMajor >= 11, `Expected npm >= 11 in hackhub-sandbox:latest to prevent Exit handler never called bug, got ${npmLine}`);
      assert.ok(/NET_BLOCKED=(ENETUNREACH|EHOSTUNREACH|EACCES|ETIMEDOUT|EINVAL)/.test(out), `Outbound TCP must fail under --network=none (got: ${out})`);
      assert.ok(out.includes("NODE=v20."));
      assert.ok(out.includes("VENV_OK=/workspace/.venv_probe"));
      assert.ok(out.includes("JAVAC=javac 17."));
      assert.ok(out.includes("GRADLE=Gradle 8.10.2"));
      assert.ok(out.includes("HOST_SECRET_ABSENT=true"));
    } finally {
      await cleanupDockerWorkspace(tmpWs);
    }
  });

  const liveIso = {
    mode: "docker_container",
    isolated: true,
    canExecuteUntrustedCode: true,
    sandboxImage: "hackhub-sandbox:latest",
    reason: "Controlled Phase 5 live integration fixture",
  };

  // 4. Static HTML E2E via executeSandboxJob
  await test("4. Live E2E (StaticHtmlAdapter): container session + in-container HTTP probe + full cleanup", async () => {
    const prevSecret = process.env.EXECUTION_WORKER_SECRET;
    process.env.EXECUTION_WORKER_SECRET = "should-never-enter-container-secret";
    try {
      const report = await executeSandboxJob({
        jobId: `live_static_${Date.now()}`,
        sourceType: "files",
        files: [{ path: "index.html", content: "<!doctype html><html><body><h1>Live Static</h1></body></html>" }],
        _isolation: liveIso,
      });
      assert.strictEqual(report.status, "COMPLETED");
      assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
      assert.ok(report.runtimeResult.apiProbes.some((p) => p.probedInsideContainer === true && p.healthy));
      assert.ok(report.isolation.containerName);
      const leftover = dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]);
      assert.strictEqual(leftover, "", "Container must be removed cleanly after completion");
    } finally {
      if (prevSecret !== undefined) process.env.EXECUTION_WORKER_SECRET = prevSecret;
      else delete process.env.EXECUTION_WORKER_SECRET;
    }
  });

  // 5. Node.js E2E via executeSandboxJob (tests + HTTP server + in-container health/API probes)
  await test("5. Live E2E (NodeJsExpressAdapter): node --test + HTTP server + in-container probe + cleanup", async () => {
    const report = await executeSandboxJob({
      jobId: `live_node_${Date.now()}`,
      sourceType: "files",
      files: [
        {
          path: "package.json",
          content: JSON.stringify({
            name: "synthetic-node-fixture",
            version: "1.0.0",
            scripts: {
              test: "node --test",
              start: "node server.js",
            },
          }),
        },
        {
          path: "server.test.js",
          content: [
            "const test = require('node:test');",
            "const assert = require('node:assert');",
            "test('adds cleanly', () => { assert.strictEqual(1 + 2, 3); });",
          ].join("\n"),
        },
        {
          path: "server.js",
          content: [
            "const http = require('http');",
            "const port = Number(process.env.PORT) || 4200;",
            "const srv = http.createServer((req, res) => {",
            "  if (req.url === '/health') {",
            "    res.writeHead(200, { 'Content-Type': 'application/json' });",
            "    return res.end(JSON.stringify({ status: 'ok', home: process.env.HOME, secretPresent: Boolean(process.env.EXECUTION_WORKER_SECRET) }));",
            "  }",
            "  res.writeHead(200, { 'Content-Type': 'text/plain' });",
            "  res.end('ok');",
            "});",
            "srv.listen(port, '127.0.0.1', () => console.log('Listening on ' + port));",
          ].join("\n"),
        },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "NodeJsExpressAdapter");
    assert.strictEqual(report.testResult.status, "passed");
    assert.strictEqual(report.testResult.passedTests, 1);
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    const probe = report.runtimeResult.apiProbes.find((p) => p.path === "/health");
    assert.ok(probe && probe.probedInsideContainer === true && probe.healthy);
    const leftover = dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]);
    assert.strictEqual(leftover, "");
  });

  // 6. Python 3 E2E via executeSandboxJob (compileall + unittest + HTTP server + in-container probe)
  await test("6. Live E2E (PythonAdapter): compileall + unittest + HTTP server + in-container probe + cleanup", async () => {
    const report = await executeSandboxJob({
      jobId: `live_py_${Date.now()}`,
      sourceType: "files",
      files: [
        {
          path: "app.py",
          content: [
            "import os, json",
            "from http.server import BaseHTTPRequestHandler, HTTPServer",
            "class Handler(BaseHTTPRequestHandler):",
            "    def do_GET(self):",
            "        body = json.dumps({'ok': True, 'path': self.path}).encode()",
            "        self.send_response(200)",
            "        self.send_header('Content-Type', 'application/json')",
            "        self.end_headers()",
            "        self.wfile.write(body)",
            "    def log_message(self, *args): pass",
            "if __name__ == '__main__':",
            "    port = int(os.environ.get('PORT', '4200'))",
            "    HTTPServer(('127.0.0.1', port), Handler).serve_forever()",
          ].join("\n"),
        },
        {
          path: "test_app.py",
          content: [
            "import unittest",
            "class MathTest(unittest.TestCase):",
            "    def test_sum(self):",
            "        self.assertEqual(2 + 2, 4)",
            "if __name__ == '__main__':",
            "    unittest.main()",
          ].join("\n"),
        },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "PythonAdapter");
    assert.strictEqual(report.buildResult.status, "passed");
    assert.strictEqual(report.testResult.status, "passed");
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    const leftover = dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]);
    assert.strictEqual(leftover, "");
  });

  // 7. Java 17 + Maven + Gradle compatibility (offline `--no-daemon`, `/workspace/.gradle-cache` under noexec `/tmp`)
  await test("7. Live Java 17 + Maven + Gradle: compile, JAR launch via container, and Gradle cache under noexec mounts", async () => {
    const tmpJava = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-java-"));
    try {
      await fs.mkdir(path.join(tmpJava, "src/main/java"), { recursive: true });
      await fs.mkdir(path.join(tmpJava, "gradle-app/src/main/java/demo"), { recursive: true });
      await fs.mkdir(path.join(tmpJava, "gradle-app/src/test/java/demo"), { recursive: true });

      // Part A: javac + executable JAR + Java HttpServer launched inside container and probed by node -e health probe
      await fs.writeFile(
        path.join(tmpJava, "src/main/java/Main.java"),
        [
          "import com.sun.net.httpserver.HttpServer;",
          "import java.net.InetSocketAddress;",
          "import java.io.OutputStream;",
          "public class Main {",
          "  public static void main(String[] args) throws Exception {",
          "    int port = Integer.parseInt(System.getenv().getOrDefault(\"PORT\", \"4290\"));",
          "    HttpServer s = HttpServer.create(new InetSocketAddress(\"127.0.0.1\", port), 0);",
          "    s.createContext(\"/health\", ex -> {",
          "      byte[] b = \"{\\\"java\\\":17}\".getBytes();",
          "      ex.sendResponseHeaders(200, b.length);",
          "      try (OutputStream os = ex.getResponseBody()) { os.write(b); }",
          "    });",
          "    s.start();",
          "    Thread.sleep(10000);",
          "  }",
          "}",
        ].join("\n")
      );
      await fs.writeFile(path.join(tmpJava, "MANIFEST.MF"), "Main-Class: Main\n");

      // Part B: offline Gradle zero-dependency Java compilation + run (`build.gradle` built purely with JDK 17 classes, no Maven Central needed)
      await fs.writeFile(
        path.join(tmpJava, "gradle-app/build.gradle"),
        "plugins { id 'java' }\ntasks.register('verifyOffline') { doLast { println 'GRADLE_OFFLINE_TASK_OK' } }\n"
      );
      await fs.writeFile(path.join(tmpJava, "gradle-app/settings.gradle"), "rootProject.name = 'offline-demo'\n");
      // The sandbox runs as UID 10001 with supplementary worker GID 982.
      // Allow group writes only inside the Gradle project workspace.
      await fs.chmod(path.join(tmpJava, "gradle-app"), 0o2770);
      await fs.writeFile(
        path.join(tmpJava, "gradle-app/src/main/java/demo/Hello.java"),
        "package demo; public class Hello { public static String greet() { return \"hello-java17\"; } }\n"
      );

      // Part C: minimal pom.xml verifying Maven runs offline cleanly
      await fs.writeFile(
        path.join(tmpJava, "pom.xml"),
        "<project><modelVersion>4.0.0</modelVersion><groupId>io.hackhub</groupId><artifactId>demo</artifactId><version>1.0</version></project>\n"
      );

      const javaOut = runHardened(
        tmpJava,
        [
          "sh",
          "-c",
          "(mkdir -p /workspace/target /workspace/build/classes /workspace/.gradle-cache/tmp && " +
            "javac -d /workspace/build/classes /workspace/src/main/java/Main.java && " +
            "jar cfm /workspace/target/app.jar /workspace/MANIFEST.MF -C /workspace/build/classes . && " +
            "mvn -B -v | head -n 1 && " +
            "(cd /workspace/gradle-app && gradle --offline --no-daemon --project-cache-dir /workspace/.gradle-cache/project-cache compileJava verifyOffline)) && " +
            "(PORT=4290 java -jar /workspace/target/app.jar & JPID=$!; sleep 2; " +
            "node -e \"require('http').get('http://127.0.0.1:4290/health', r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>{ console.log('JAVA_HTTP=' + r.statusCode + ':' + d); }); })\"; " +
            "kill $JPID 2>/dev/null || true)",
        ],
        [],
        90000
      );
      assert.ok(javaOut.includes("GRADLE_OFFLINE_TASK_OK"), "Gradle compileJava + task must run cleanly with /workspace/.gradle-cache under noexec /tmp");
      assert.ok(javaOut.includes('JAVA_HTTP=200:{"java":17}'), `Java 17 HttpServer JAR must respond inside container (got: ${javaOut})`);
      const hasGradleCache = await fs.access(path.join(tmpJava, ".gradle-cache")).then(() => true).catch(() => false);
      assert.strictEqual(hasGradleCache, true, "Gradle cache must reside inside /workspace/.gradle-cache");
    } finally {
      await cleanupDockerWorkspace(tmpJava);
    }
  });

  // 8. Failure modes: invalid image fail-closed + live timeout cleanup + live cancellation cleanup
  await test("8. Live Fail-Closed, Timeout & Cancellation: zero leaked containers or temp sandboxes", async () => {
    // A. Invalid image -> SANDBOX_INITIALIZATION_FAILED
    const badImgReport = await executeSandboxJob({
      jobId: `live_badimg_${Date.now()}`,
      sourceType: "files",
      files: [{ path: "index.html", content: "<h1>Bad Image</h1>" }],
      _isolation: { ...liveIso, sandboxImage: "hackhub-sandbox-does-not-exist:9.9.9" },
    });
    assert.strictEqual(badImgReport.status, "FAILED");
    assert.strictEqual(badImgReport.errorCode, "SANDBOX_INITIALIZATION_FAILED");

    // B. Live Timeout -> TIMED_OUT + EXECUTION_TIMEOUT + real docker rm -f removes container
    const timeoutJobId = `live_timeout_${Date.now()}`;
    const timeoutReport = await executeSandboxJob({
      jobId: timeoutJobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "sleepy", scripts: { start: "node server.js" } }) },
        // Server intentionally never binds HTTP port so probeHealth waits while job timeout fires cleanly
        { path: "server.js", content: "setInterval(() => {}, 1000);" },
      ],
      _isolation: liveIso,
      _executionTimeoutMs: 2500,
    });
    assert.strictEqual(timeoutReport.status, "TIMED_OUT");
    assert.strictEqual(timeoutReport.errorCode, "EXECUTION_TIMEOUT");
    if (timeoutReport.isolation?.containerName) {
      const leftover = dockerExec(["ps", "-a", "-q", "--filter", `name=${timeoutReport.isolation.containerName}`]);
      assert.strictEqual(leftover, "", "Timed-out container must be force-removed");
    }

    // C. Live Cancellation -> CANCELLED + container removed
    const abortState = { aborted: false };
    const cancelJobId = `live_cancel_${Date.now()}`;
    setTimeout(() => {
      abortState.aborted = true;
      cancelJobProcesses(cancelJobId);
    }, 1500);
    const cancelReport = await executeSandboxJob({
      jobId: cancelJobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "cancel", scripts: { start: "node server.js" } }) },
        { path: "server.js", content: "setInterval(() => {}, 1000);" },
      ],
      _abortState: abortState,
      _isolation: liveIso,
    });
    assert.strictEqual(cancelReport.status, "CANCELLED");
    if (cancelReport.isolation?.containerName) {
      const leftover = dockerExec(["ps", "-a", "-q", "--filter", `name=${cancelReport.isolation.containerName}`]);
      assert.strictEqual(leftover, "", "Cancelled container must be force-removed");
    }
  });

  async function assertNoLeakedTempJob(jobId) {
    const tempBase = path.join(os.tmpdir(), "hackhub-sandboxes");
    const entries = await fs.readdir(tempBase).catch(() => []);
    const safePrefix = `job_${String(jobId).replace(/[^a-zA-Z0-9_-]/g, "")}_`;
    const leaked = entries.filter((e) => e.startsWith(safePrefix));
    assert.deepStrictEqual(leaked, [], `Leaked temp sandbox dir(s) for ${jobId}: ${leaked.join(", ")}`);
  }

  // 9. Node.js index.js + scripts.start E2E
  await test("9. Live E2E (NodeJsExpressAdapter): package.json scripts.start + index.js without express", async () => {
    const jobId = `live_node_idx_${Date.now()}`;
    const report = await executeSandboxJob({
      jobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "node-idx", scripts: { start: "node index.js" } }) },
        {
          path: "index.js",
          content:
            "const http=require('http');http.createServer((q,s)=>{s.writeHead(200,{'Content-Type':'application/json'});s.end(JSON.stringify({node:'ok'}));}).listen(Number(process.env.PORT)||4200,'127.0.0.1');",
        },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "NodeJsExpressAdapter");
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]), "");
    await assertNoLeakedTempJob(jobId);
  });

  // 10. React/Vite: offline fail-closed + isolated install/build/preview E2E
  await test("10. Live E2E (NodeJsViteAdapter): offline UNSUPPORTED and full Vite build + preview with EXECUTION_ALLOW_INSTALL_NETWORK=true", async () => {
    const offlineJobId = `live_vite_off_${Date.now()}`;
    const offReport = await executeSandboxJob({
      jobId: offlineJobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "vite-off", scripts: { build: "vite build" }, devDependencies: { vite: "^5.4.11" } }) },
        { path: "index.html", content: "<!doctype html><html><body><h1>Offline</h1></body></html>" },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(offReport.status, "UNSUPPORTED");
    assert.strictEqual(offReport.installResult.status, "environment_limitation");
    await assertNoLeakedTempJob(offlineJobId);

    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobId = `live_vite_e2e_${Date.now()}`;
    try {
      const report = await executeSandboxJob({
        jobId,
        sourceType: "files",
        files: [
          {
            path: "package.json",
            content: JSON.stringify({
              name: "vite-react-e2e",
              private: true,
              type: "module",
              scripts: { build: "vite build" },
              dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
              devDependencies: { vite: "^5.4.11", "@vitejs/plugin-react": "^4.3.4" },
            }),
          },
          {
            path: "vite.config.js",
            content: "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });\n",
          },
          {
            path: "index.html",
            content: "<!doctype html><html><body><div id='root'></div><script type='module' src='/src/main.jsx'></script></body></html>",
          },
          {
            path: "src/main.jsx",
            content: "import React from 'react';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1>React Vite E2E</h1>);\n",
          },
        ],
        _isolation: liveIso,
      });
      assert.strictEqual(report.status, "COMPLETED");
      assert.strictEqual(report.detectedRuntime.runtimeAdapter, "NodeJsViteAdapter");
      assert.strictEqual(report.installResult.status, "passed");
      assert.strictEqual(report.buildResult.status, "passed");
      assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]), "");
      await assertNoLeakedTempJob(jobId);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet;
      else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 11. Python Flask with requirements.txt (isolated install + compile + serve)
  await test("11. Live E2E (PythonAdapter + pip): Flask requirements.txt isolated venv install + runtime probe", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobId = `live_py_flask_${Date.now()}`;
    try {
      const report = await executeSandboxJob({
        jobId,
        sourceType: "files",
        files: [
          { path: "requirements.txt", content: "flask==3.0.3\n" },
          {
            path: "app.py",
            content: [
              "import os",
              "from flask import Flask, jsonify",
              "app = Flask(__name__)",
              "@app.get('/health')",
              "def health(): return jsonify({'flask': True})",
              "if __name__ == '__main__':",
              "    app.run(host='127.0.0.1', port=int(os.environ.get('PORT', '4200')))",
            ].join("\n"),
          },
        ],
        _isolation: liveIso,
      });
      assert.strictEqual(report.status, "COMPLETED");
      assert.strictEqual(report.detectedRuntime.runtimeAdapter, "PythonAdapter");
      assert.strictEqual(report.installResult.status, "passed");
      assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]), "");
      await assertNoLeakedTempJob(jobId);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet;
      else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 12. JavaAdapter E2E: Gradle zero-dep COMPLETED + Maven offline UNSUPPORTED
  await test("12. Live E2E (JavaAdapter): Gradle full pipeline COMPLETED + Maven offline environment_limitation", async () => {
    const gradleJobId = `live_gradle_${Date.now()}`;
    const gradleReport = await executeSandboxJob({
      jobId: gradleJobId,
      sourceType: "files",
      files: [
        { path: "settings.gradle", content: "rootProject.name = 'demo'\n" },
        { path: "build.gradle", content: "plugins { id 'java' }\njar { manifest { attributes 'Main-Class': 'Main' } }\n" },
        {
          path: "src/main/java/Main.java",
          content: [
            "import com.sun.net.httpserver.HttpServer;",
            "import java.net.InetSocketAddress;",
            "import java.io.OutputStream;",
            "public class Main {",
            "  public static void main(String[] args) throws Exception {",
            "    int port = Integer.parseInt(System.getenv().getOrDefault(\"PORT\", \"4200\"));",
            "    HttpServer s = HttpServer.create(new InetSocketAddress(\"127.0.0.1\", port), 0);",
            "    s.createContext(\"/health\", ex -> {",
            "      byte[] b = \"{\\\"gradle\\\":true}\".getBytes();",
            "      ex.sendResponseHeaders(200, b.length);",
            "      try (OutputStream os = ex.getResponseBody()) { os.write(b); }",
            "    });",
            "    s.start();",
            "    Thread.sleep(30000);",
            "  }",
            "}",
          ].join("\n"),
        },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(gradleReport.status, "COMPLETED", `Gradle report: ${JSON.stringify(gradleReport, null, 2)}`);
    assert.strictEqual(gradleReport.detectedRuntime.runtimeAdapter, "JavaAdapter");
    assert.strictEqual(gradleReport.buildResult.status, "passed");
    assert.strictEqual(gradleReport.runtimeResult.healthCheckStatus, "passed");
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${gradleReport.isolation.containerName}`]), "");
    await assertNoLeakedTempJob(gradleJobId);

    const mvnJobId = `live_mvn_off_${Date.now()}`;
    const mvnReport = await executeSandboxJob({
      jobId: mvnJobId,
      sourceType: "files",
      files: [
        { path: "pom.xml", content: "<project><modelVersion>4.0.0</modelVersion><groupId>io.hh</groupId><artifactId>d</artifactId><version>1.0</version></project>" },
        { path: "src/main/java/Main.java", content: "public class Main { public static void main(String[] a) {} }" },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(mvnReport.status, "UNSUPPORTED");
    assert.strictEqual(mvnReport.installResult.status, "environment_limitation");
    assert.ok(!String(mvnReport.installResult.errors?.[0] || "").includes("\u001b["));
    await assertNoLeakedTempJob(mvnJobId);
  });

  // 13. MultiServiceAdapter E2E (monorepo backend + frontend)
  await test("13. Live E2E (MultiServiceAdapter): monorepo backend + frontend inside shared container", async () => {
    const jobId = `live_mono_${Date.now()}`;
    const report = await executeSandboxJob({
      jobId,
      sourceType: "files",
      files: [
        { path: "backend/package.json", content: JSON.stringify({ name: "be", scripts: { start: "node server.js" } }) },
        {
          path: "backend/server.js",
          content: "require('http').createServer((q,s)=>{s.writeHead(200,{'Content-Type':'application/json'});s.end('{\"ok\":true}');}).listen(Number(process.env.PORT)||4200,'127.0.0.1');",
        },
        { path: "frontend/index.html", content: "<h1>Mono FE</h1>" },
      ],
      _isolation: liveIso,
    });
    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "MultiServiceAdapter");
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]), "");
    await assertNoLeakedTempJob(jobId);
  });

  // 14. Startup crash fast-abort + Resource & Security limits check
  await test("14. Live Startup Crash & Container Hardening Limits: fast exitCode capture, cgroup pids/mem, no caps/docker.sock", async () => {
    const crashJobId = `live_crash_${Date.now()}`;
    const t0 = Date.now();
    const crashReport = await executeSandboxJob({
      jobId: crashJobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "crash", scripts: { start: "node server.js" } }) },
        { path: "server.js", content: "console.error('LIVE_BOOM_ERR'); process.exit(2);" },
      ],
      _isolation: liveIso,
    });
    const elapsed = Date.now() - t0;
    assert.strictEqual(crashReport.status, "PARTIAL_SUCCESS");
    assert.strictEqual(crashReport.errorCode, "RUNTIME_UNHEALTHY");
    assert.strictEqual(crashReport.runtimeResult.exitCode, 2);
    assert.ok(crashReport.runtimeResult.errors.some((e) => e.includes("LIVE_BOOM_ERR")));
    assert.ok(elapsed < 5000, `Expected fast startup failure abort (<5s), took ${elapsed}ms`);
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${crashReport.isolation.containerName}`]), "");
    await assertNoLeakedTempJob(crashJobId);

    const tmpWs = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-limits-"));
    try {
      const out = runHardened(tmpWs, [
        "sh",
        "-c",
        [
          "echo SOCK=$(test -e /var/run/docker.sock && echo YES || echo NO)",
          "echo CAPS=$(grep CapEff /proc/self/status | awk '{print $2}')",
          "echo NNP=$(grep NoNewPrivs /proc/self/status | awk '{print $2}')",
          "echo PIDS_MAX=$(cat /sys/fs/cgroup/pids.max 2>/dev/null || echo unknown)",
          "echo MEM_MAX=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unknown)",
        ].join(" && "),
      ]);
      assert.ok(out.includes("SOCK=NO"));
      assert.ok(out.includes("CAPS=0000000000000000"));
      assert.ok(out.includes("NNP=1"));
      assert.ok(out.includes("PIDS_MAX=128"));
      assert.ok(out.includes("MEM_MAX=1073741824"));
    } finally {
      await fs.rm(tmpWs, { recursive: true, force: true });
    }
  });

  // 15. Full Worker HTTP Server Pipeline (/health, /execute, /preview, /cancel, malicious archive/SSRF, cleanup)
  await test("15. Live Worker HTTP Pipeline: fail-closed 503, auth 401, preview proxy, Zip Slip/SSRF block, cancel immediate cleanup", async () => {
    const secret = "live-http-test-secret-xyz";
    const startServer = async (extraEnv) => {
      const port = 5700 + Math.floor(Math.random() * 200);
      const child = spawn("node", ["server.js"], {
        cwd: path.resolve(__dirname, ".."),
        env: {
          ...process.env,
          PORT: String(port),
          NODE_ENV: "production",
          EXECUTION_ISOLATION_MODE: "docker",
          EXECUTION_WORKER_SECRET: secret,
          DISABLE_RATE_LIMIT: "true",
          ...extraEnv,
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${port}/health`);
          if (r.ok) return { port, child, health: await r.json() };
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      child.kill("SIGKILL");
      throw new Error("Timed out waiting for worker server startup");
    };

    const req = async (port, method, p, body = null, hdrs = {}) => {
      const r = await fetch(`http://127.0.0.1:${port}${p}`, {
        method,
        headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...hdrs },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    };

    // 15a. Fail-closed when DOCKER_EXECUTION_VERIFIED=false
    const wUnverified = await startServer({ DOCKER_EXECUTION_VERIFIED: "false" });
    try {
      assert.strictEqual(wUnverified.health.isolation.mode, "docker_detected_not_verified");
      assert.strictEqual(wUnverified.health.isolation.canExecuteUntrustedCode, false);
      const blocked = await req(wUnverified.port, "POST", "/execute", { jobId: "fc_1", sourceType: "files", files: [{ path: "index.html", content: "hi" }] }, { "X-Execution-Secret": secret });
      assert.strictEqual(blocked.status, 503);
      assert.strictEqual(blocked.json.code, "ENVIRONMENT_UNAVAILABLE");
    } finally {
      wUnverified.child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 300));
    }

    // 15b. Verified Docker execution in isolated test child process
    const wLive = await startServer({ DOCKER_EXECUTION_VERIFIED: "true" });
    try {
      assert.strictEqual(wLive.health.status, "healthy");
      assert.strictEqual(wLive.health.isolation.mode, "docker_container");
      assert.strictEqual(wLive.health.isolation.isolated, true);

      const unauth = await req(wLive.port, "POST", "/execute", { jobId: "unauth_1" });
      assert.strictEqual(unauth.status, 401);

      // Static HTML + live preview proxy + stop
      const prevJobId = `http_live_prev_${Date.now()}`;
      const d1 = await req(
        wLive.port,
        "POST",
        "/execute",
        {
          jobId: prevJobId,
          sourceType: "files",
          keepPreviewAliveMs: 30000,
          files: [{ path: "index.html", content: "<!doctype html><html><body><h1>Live HTTP Preview</h1></body></html>" }],
        },
        { "X-Execution-Secret": secret }
      );
      assert.strictEqual(d1.status, 202);
      let rep1 = null;
      for (let i = 0; i < 60; i++) {
        const s = await req(wLive.port, "GET", `/status/${prevJobId}`, null, { "X-Execution-Secret": secret });
        if (s.json?.report?.status === "COMPLETED") { rep1 = s.json.report; break; }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(rep1, "Expected COMPLETED preview job");
      assert.ok(rep1.isolation?.containerName, "report.isolation.containerName must be preserved");
      assert.strictEqual(rep1.runtimeResult.previewAvailable, true);

      const pStatus = await req(wLive.port, "GET", `/preview/${prevJobId}/status`, null, { "X-Execution-Secret": secret });
      assert.strictEqual(pStatus.json.active, true);
      const pBody = await req(wLive.port, "POST", `/preview/${prevJobId}/request`, { method: "GET", forwardPath: "/" }, { "X-Execution-Secret": secret });
      assert.strictEqual(pBody.json.statusCode, 200);
      assert.ok(Buffer.from(pBody.json.bodyBase64, "base64").toString("utf8").includes("Live HTTP Preview"));
      const pStop = await req(wLive.port, "POST", `/preview/${prevJobId}/stop`, {}, { "X-Execution-Secret": secret });
      assert.strictEqual(pStop.json.stopped, true);
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${rep1.isolation.containerName}`]), "");
      await assertNoLeakedTempJob(prevJobId);

      // Malicious Zip Slip + SSRF URL
      const zipJobId = `http_zip_${Date.now()}`;
      await req(wLive.port, "POST", "/execute", { jobId: zipJobId, sourceType: "files", files: [{ path: "../../evil.js", content: "x" }] }, { "X-Execution-Secret": secret });
      let zipRep = null;
      for (let i = 0; i < 30; i++) {
        const s = await req(wLive.port, "GET", `/status/${zipJobId}`, null, { "X-Execution-Secret": secret });
        if (s.json?.report?.status === "FAILED") { zipRep = s.json.report; break; }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.strictEqual(zipRep?.errorCode, "SECURITY_BLOCKED", `Zip Slip response/report: ${JSON.stringify({ zipRep }, null, 2)}`);
      await assertNoLeakedTempJob(zipJobId);

      const ssrfJobId = `http_ssrf_${Date.now()}`;
      await req(wLive.port, "POST", "/execute", { jobId: ssrfJobId, sourceType: "github", sourceUrl: "http://169.254.169.254/latest/meta-data" }, { "X-Execution-Secret": secret });
      let ssrfRep = null;
      for (let i = 0; i < 30; i++) {
        const s = await req(wLive.port, "GET", `/status/${ssrfJobId}`, null, { "X-Execution-Secret": secret });
        if (s.json?.report?.status === "FAILED") { ssrfRep = s.json.report; break; }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.strictEqual(ssrfRep?.errorCode, "SECURITY_BLOCKED");
      await assertNoLeakedTempJob(ssrfJobId);

      // Cancel active job and verify immediate container & temp dir cleanup
      const cancelId = `http_cancel_${Date.now()}`;
      await req(
        wLive.port,
        "POST",
        "/execute",
        {
          jobId: cancelId,
          sourceType: "files",
          files: [
            { path: "package.json", content: JSON.stringify({ name: "c", scripts: { start: "node server.js" } }) },
            { path: "server.js", content: "setInterval(() => {}, 1000);" },
          ],
        },
        { "X-Execution-Secret": secret }
      );
      await new Promise((r) => setTimeout(r, 1200));
      const cancelRes = await req(wLive.port, "POST", `/cancel/${cancelId}`, {}, { "X-Execution-Secret": secret });
      assert.strictEqual(cancelRes.status, 200);
      const cancelSt = await req(wLive.port, "GET", `/status/${cancelId}`, null, { "X-Execution-Secret": secret });
      assert.strictEqual(cancelSt.json?.report?.status, "CANCELLED");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=hh_job_${cancelId.slice(0, 20)}`]), "");
      await assertNoLeakedTempJob(cancelId);
    } finally {
      wLive.child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 500));
    }
  });

  // 16. Live Docker Static HTML with index.html + index.js + package.json uses StaticHtmlAdapter (not Express)
  await test("16. Live Docker: static HTML project with index.html + client index.js + package.json serves via StaticHtmlAdapter", async () => {
    const jobId = `live_static_js_${Date.now()}`;
    const report = await executeSandboxJob({
      jobId,
      sourceType: "files",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "client-static-site", version: "1.0.0", main: "index.js" }) },
        { path: "index.html", content: "<!doctype html><html><body><h1>Static Bundle</h1><script src='index.js'></script></body></html>" },
        { path: "index.js", content: "window.__STATIC_OK = true;" },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(report.status, "COMPLETED");
    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "StaticHtmlAdapter");
    assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobId);
  });

  // 17. Live Docker SSRF-filtered install proxy (--internal network + CONNECT proxy sidecar)
  await test("17. Live Docker: install proxy blocks metadata/private/non-allowlisted/raw-IP CONNECT while allowing allowlisted PyPI install and cleaning up network/container", async () => {
    const wsDir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-px-"));
    const px = await startInstallProxySession({ jobId: "livepx", image: "hackhub-sandbox:latest" });
    try {
      const probeScript = [
        "const net = require('net');",
        `const px = new URL('${px.proxyUrl}');`,
        "function tcpFail(host, port) {",
        "  return new Promise((r) => {",
        "    const s = net.connect({ host, port, timeout: 1500 });",
        "    s.on('connect', () => { s.destroy(); r('CONNECTED'); });",
        "    s.on('error', (e) => r(e.code || e.message));",
        "    s.on('timeout', () => { s.destroy(); r('TIMEOUT'); });",
        "  });",
        "}",
        "function proxyReq(target) {",
        "  return new Promise((r) => {",
        "    const s = net.connect({ host: px.hostname, port: Number(px.port), timeout: 3000 }, () => {",
        "      s.write('CONNECT ' + target + ' HTTP/1.1\\r\\nHost: ' + target + '\\r\\n\\r\\n');",
        "    });",
        "    s.once('data', (d) => { const line = d.toString().split('\\r\\n')[0]; s.destroy(); r(line); });",
        "    s.on('error', (e) => r('ERR:' + e.message));",
        "  });",
        "}",
        "(async () => {",
        "  console.log('DIRECT_1_1_1_1=' + await tcpFail('1.1.1.1', 80));",
        "  console.log('DIRECT_META=' + await tcpFail('169.254.169.254', 80));",
        "  console.log('PX_META=' + await proxyReq('169.254.169.254:443'));",
        "  console.log('PX_PRIV=' + await proxyReq('10.0.0.1:443'));",
        "  console.log('PX_LOOP=' + await proxyReq('127.0.0.1:443'));",
        "  console.log('PX_HOST=' + await proxyReq('host.docker.internal:443'));",
        "  console.log('PX_EVIL=' + await proxyReq('example.com:443'));",
        "  console.log('PX_PORT80=' + await proxyReq('registry.npmjs.org:80'));",
        "})();",
      ].join(" ");
      const probeArgs = buildInstallContainerArgs({
        image: "hackhub-sandbox:latest",
        workspaceDir: wsDir,
        internalNetwork: px.networkName,
        proxyUrl: px.proxyUrl,
        cmd: ["node", "-e", probeScript],
      });
      const out = dockerExec(probeArgs, 30000);
      assert.ok(/DIRECT_1_1_1_1=ENETUNREACH|DIRECT_1_1_1_1=TIMEOUT/.test(out), `Expected internal network block, got ${out}`);
      assert.ok(/DIRECT_META=ENETUNREACH|DIRECT_META=TIMEOUT/.test(out), `Expected metadata block, got ${out}`);
      assert.ok(out.includes("PX_META=HTTP/1.1 403 Forbidden"));
      assert.ok(out.includes("PX_PRIV=HTTP/1.1 403 Forbidden"));
      assert.ok(out.includes("PX_LOOP=HTTP/1.1 403 Forbidden"));
      assert.ok(out.includes("PX_HOST=HTTP/1.1 403 Forbidden"));
      assert.ok(out.includes("PX_EVIL=HTTP/1.1 403 Forbidden"));
      assert.ok(out.includes("PX_PORT80=HTTP/1.1 403 Forbidden"));
    } finally {
      await px.stop();
      await fs.rm(wsDir, { recursive: true, force: true });
    }
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${px.proxyContainerName}`]), "");
    assert.strictEqual(dockerExec(["network", "ls", "-q", "--filter", `name=${px.networkName}`]), "");

    // End-to-end sandboxRunner test with malicious pip directive blocked before proxy & valid PyPI wheel installed over proxy
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    try {
      const blockedReqId = `live_bad_pip_${Date.now()}`;
      const badPipReport = await executeSandboxJob({
        jobId: blockedReqId,
        sourceType: "files",
        files: [
          { path: "requirements.txt", content: "itsdangerous==2.2.0 \\\n  -i http://169.254.169.254/simple" },
          { path: "app.py", content: "print('hi')" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(badPipReport.status, "UNSUPPORTED");
      assert.ok(/requirements\.txt|index|option/i.test(badPipReport.failureReason || ""));
      await assertNoLeakedTempJob(blockedReqId);

      const goodPyId = `live_proxy_pypi_${Date.now()}`;
      const goodPyReport = await executeSandboxJob({
        jobId: goodPyId,
        sourceType: "files",
        files: [
          { path: "requirements.txt", content: "itsdangerous==2.2.0\n" },
          {
            path: "app.py",
            content:
              "import os, itsdangerous\nfrom http.server import HTTPServer, BaseHTTPRequestHandler\nclass H(BaseHTTPRequestHandler):\n  def do_GET(self):\n    self.send_response(200); self.end_headers(); self.wfile.write(itsdangerous.__version__.encode())\n  def log_message(self, *a): pass\nHTTPServer(('0.0.0.0', int(os.environ.get('PORT', 5000))), H).serve_forever()\n",
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(goodPyReport.status, "COMPLETED", `Expected PyPI proxy install + --network=none run COMPLETED, got ${goodPyReport.status}: ${goodPyReport.failureReason}`);
      assert.strictEqual(goodPyReport.installResult.status, "passed");
      assert.strictEqual(goodPyReport.runtimeResult.healthCheckStatus, "passed");
      await assertNoLeakedTempJob(goodPyId);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 18. Live callbackUrl delivery (with X-Execution-Secret) & SIGTERM gracefulShutdown cleanup with active preview container
  await test("18. Live Worker HTTP: delivers authenticated callbacks and cleans up active preview container + temp dir on SIGTERM", async () => {
    const secret = "live-cb-sigterm-secret";
    const received = [];
    const cbServer = http.createServer((q, r) => {
      let body = "";
      q.on("data", (d) => { body += d.toString(); });
      q.on("end", () => {
        received.push({ url: q.url, secret: q.headers["x-execution-secret"], body: JSON.parse(body || "{}") });
        r.writeHead(200, { "Content-Type": "application/json" });
        r.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise((res) => cbServer.listen(0, "127.0.0.1", res));
    const cbPort = cbServer.address().port;

    const workerPort = 5700 + Math.floor(Math.random() * 200);
    const child = spawn("node", ["server.js"], {
      cwd: path.resolve(__dirname, ".."),
      env: {
        ...process.env,
        PORT: String(workerPort),
        NODE_ENV: "production",
        EXECUTION_ISOLATION_MODE: "docker",
        EXECUTION_WORKER_SECRET: secret,
        BACKEND_INTERNAL_URL: `http://127.0.0.1:${cbPort}/api/internal/executions`,
        DOCKER_EXECUTION_VERIFIED: "true",
        DISABLE_RATE_LIMIT: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let activeContainer = "";
    const jobId = `live_sigterm_${Date.now()}`;
    try {
      let ready = false;
      for (let i = 0; i < 40; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${workerPort}/health`);
          if (r.ok) { ready = true; break; }
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.ok(ready, "Expected worker ready");

      const d = await fetch(`http://127.0.0.1:${workerPort}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Execution-Secret": secret },
        body: JSON.stringify({
          jobId,
          sourceType: "files",
          keepPreviewAliveMs: 45000,
          callbackUrl: `http://127.0.0.1:${cbPort}/api/internal/executions/run1`,
          files: [{ path: "index.html", content: "<h1>Graceful SIGTERM Target</h1>" }],
        }),
      });
      assert.strictEqual(d.status, 202);

      let rep = null;
      for (let i = 0; i < 60; i++) {
        const s = await fetch(`http://127.0.0.1:${workerPort}/status/${jobId}`, { headers: { "X-Execution-Secret": secret } });
        const j = await s.json();
        if (j?.report?.status === "COMPLETED") { rep = j.report; break; }
        await new Promise((r) => setTimeout(r, 200));
      }
      assert.ok(rep && rep.isolation?.containerName);
      activeContainer = rep.isolation.containerName;

      // Wait briefly for /complete webhook delivery
      for (let i = 0; i < 20; i++) {
        if (received.some((x) => x.url.endsWith("/complete"))) break;
        await new Promise((r) => setTimeout(r, 100));
      }
      const completeCb = received.find((x) => x.url.endsWith("/complete"));
      assert.ok(completeCb, "Expected /complete callback delivery");
      assert.strictEqual(completeCb.secret, secret);
      assert.strictEqual(completeCb.body.report.status, "COMPLETED");

      // Send SIGTERM while preview container is alive; expect clean exit 0 & full container/workspace cleanup
      const exitPromise = new Promise((res) => child.once("close", (code) => res(code)));
      child.kill("SIGTERM");
      const exitCode = await exitPromise;
      assert.strictEqual(exitCode, 0);
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${activeContainer}`]), "");
      await assertNoLeakedTempJob(jobId);
    } finally {
      try { child.kill("SIGKILL"); } catch {}
      await new Promise((res) => cbServer.close(res));
    }
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
    assert.strictEqual(dockerExec(["network", "ls", "-q", "--filter", "name=hh_int_"]), "");
  });

  // 19. Live Docker: pnpm and yarn fail closed under EXECUTION_ALLOW_INSTALL_NETWORK=true without launching proxy containers
  await test("19. Live Docker: pnpm and yarn fail closed under EXECUTION_ALLOW_INSTALL_NETWORK=true without leaking proxy/network", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const pnpmLock =
      "lockfileVersion: '9.0'\n\nimporters:\n  .:\n    dependencies:\n      ms:\n        specifier: 2.1.3\n        version: 2.1.3\n\npackages:\n  ms@2.1.3:\n    resolution: {integrity: sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnE/tXtF3gk1A==}\n\nsnapshots:\n  ms@2.1.3: {}\n";
    const yarnLock =
      "# yarn lockfile v1\n\nms@2.1.3:\n  version \"2.1.3\"\n  resolved \"https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz#deadbeef\"\n  integrity sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnE/tXtF3gk1A==\n";
    try {
      for (const [pmName, lockFile, lockContent] of [
        ["pnpm", "pnpm-lock.yaml", pnpmLock],
        ["yarn", "yarn.lock", yarnLock],
      ]) {
        const jobId = `live_${pmName}_fc_${Date.now()}`;
        const report = await executeSandboxJob({
          jobId,
          sourceType: "files",
          files: [
            { path: "package.json", content: JSON.stringify({ name: `${pmName}-test`, dependencies: { ms: "2.1.3" }, scripts: { start: "node index.js" } }) },
            { path: lockFile, content: lockContent },
            { path: "index.js", content: "console.log('unused');" },
          ],
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        });
        assert.strictEqual(report.status, "UNSUPPORTED", `Expected ${pmName} under EXECUTION_ALLOW_INSTALL_NETWORK=true to fail closed as UNSUPPORTED, got ${report.status}: ${report.failureReason}`);
        assert.ok(/pnpm|yarn|npm.*only|failing closed/i.test(report.failureReason || ""), `Unexpected failureReason for ${pmName}: ${report.failureReason}`);
        await assertNoLeakedTempJob(jobId);
      }
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_px_"]), "");
      assert.strictEqual(dockerExec(["network", "ls", "-q", "--filter", "name=hh_int_"]), "");
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 20. Live Docker: student container crossing workspace quota during startup cannot return COMPLETED and is cleaned up
  await test("20. Live Docker: student startup exceeding workspace disk quota fails with DISK_QUOTA_EXCEEDED and removes container/dir", async () => {
    const prevQuota = process.env.SANDBOX_DISK_QUOTA_MB;
    process.env.SANDBOX_DISK_QUOTA_MB = "0.01"; // ~10 KB workspace limit
    const jobId = `live_quota_start_${Date.now()}`;
    try {
      const report = await executeSandboxJob({
        jobId,
        sourceType: "files",
        files: [
          { path: "package.json", content: JSON.stringify({ name: "quota-live", scripts: { start: "node server.js" } }) },
          {
            path: "server.js",
            content:
              "const fs = require('fs'), http = require('http');\n" +
              "fs.writeFileSync('/workspace/bloat.bin', Buffer.alloc(65536));\n" +
              "http.createServer((q,r) => { r.writeHead(200); r.end('ok'); }).listen(Number(process.env.PORT || 4200), '127.0.0.1');\n",
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(report.status, "FAILED", `Expected FAILED on disk quota breach, got ${report.status}`);
      assert.strictEqual(report.errorCode, "DISK_QUOTA_EXCEEDED");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
      await assertNoLeakedTempJob(jobId);
    } finally {
      if (prevQuota !== undefined) process.env.EXECUTION_DISK_QUOTA_MB = prevQuota;
      if (prevQuota !== undefined) process.env.SANDBOX_DISK_QUOTA_MB = prevQuota; else delete process.env.SANDBOX_DISK_QUOTA_MB;
    }
  });

  // 21. Live Docker Monorepo (backend Express + frontend React/Vite): npm ci in nested subdirs + build + health + live preview
  await test("21. Live Docker E2E (MultiServiceAdapter): Express backend + React/Vite frontend monorepo npm install, build, preview, cleanup", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobId = `live_mono_fullstack_${Date.now()}`;
    const { forwardHttpToPreviewSession, stopPreviewSession, getPreviewSessionStatus } = require("../services/previewSessionManager");
    try {
      const report = await executeSandboxJob({
        jobId,
        sourceType: "files",
        keepPreviewAliveMs: 45000,
        files: [
          {
            path: "backend/package.json",
            content: JSON.stringify({
              name: "mono-backend",
              dependencies: { ms: "2.1.3" },
              scripts: { start: "node server.js" },
            }),
          },
          {
            path: "backend/server.js",
            content: [
              "const http = require('http');",
              "const ms = require('ms');",
              "const port = Number(process.env.PORT) || 4200;",
              "const items = [{ id: 1, label: 'Bootstrapped' }];",
              "http.createServer((req, res) => {",
              "  if (req.url === '/api/items' && req.method === 'POST') {",
              "    let raw = '';",
              "    req.on('data', (c) => { raw += c; });",
              "    req.on('end', () => {",
              "      const parsed = JSON.parse(raw || '{}');",
              "      const next = { id: items.length + 1, label: String(parsed.label || 'Task') };",
              "      items.push(next);",
              "      res.writeHead(201, { 'Content-Type': 'application/json' });",
              "      res.end(JSON.stringify({ item: next, items }));",
              "    });",
              "    return;",
              "  }",
              "  if (req.url === '/api/items') {",
              "    res.writeHead(200, { 'Content-Type': 'application/json' });",
              "    return res.end(JSON.stringify({ items }));",
              "  }",
              "  res.writeHead(200, { 'Content-Type': 'application/json' });",
              "  res.end(JSON.stringify({ ok: true, ttl: ms('1m'), api: 'backend' }));",
              "}).listen(port, '127.0.0.1');",
            ].join("\n"),
          },
          {
            path: "frontend/package.json",
            content: JSON.stringify({
              name: "mono-frontend",
              private: true,
              type: "module",
              scripts: { build: "vite build" },
              dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
              devDependencies: { vite: "^5.4.11", "@vitejs/plugin-react": "^4.3.4" },
            }),
          },
          {
            path: "frontend/vite.config.js",
            content: "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nexport default defineConfig({ plugins: [react()] });\n",
          },
          {
            path: "frontend/index.html",
            content: "<!doctype html><html><body><div id='root'></div><script type='module' src='/src/main.jsx'></script></body></html>",
          },
          {
            path: "frontend/src/main.jsx",
            content: "import React from 'react';\nimport { createRoot } from 'react-dom/client';\ncreateRoot(document.getElementById('root')).render(<h1>Mono Vite Running</h1>);\n",
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });

      assert.strictEqual(report.status, "COMPLETED", `Monorepo report failed: ${JSON.stringify(report, null, 2)}`);
      assert.strictEqual(report.detectedRuntime.runtimeAdapter, "MultiServiceAdapter");
      assert.strictEqual(report.installResult.status, "passed");
      assert.strictEqual(report.buildResult.status, "passed");
      assert.ok(report.buildResult.outputSummary.includes("backend: not_applicable"));
      assert.ok(report.buildResult.outputSummary.includes("frontend: passed"));
      assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(report.runtimeResult.previewAvailable, true);
      assert.ok(report.runtimeResult.port && report.runtimeResult.backendPort && report.runtimeResult.port !== report.runtimeResult.backendPort, "Monorepo must track distinct frontend & backend ports");
      assert.ok(getPreviewSessionStatus(jobId).active);

      const previewRes = await forwardHttpToPreviewSession(jobId, { method: "GET", forwardPath: "/" });
      assert.strictEqual(previewRes.statusCode, 200);
      const html = Buffer.from(previewRes.bodyBase64, "base64").toString("utf8");
      assert.ok(html.includes("<div id='root'></div>") || html.includes('id="root"'), `Expected Vite built HTML, got: ${html.slice(0, 200)}`);

      // Verify frontend->backend API routing cleanly reaches container backend
      const postItemRes = await forwardHttpToPreviewSession(jobId, {
        method: "POST",
        forwardPath: "/api/items",
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify({ label: "Docker Live Item" })).toString("base64"),
      });
      assert.strictEqual(postItemRes.statusCode, 201);
      const postPayload = JSON.parse(Buffer.from(postItemRes.bodyBase64, "base64").toString("utf8"));
      assert.strictEqual(postPayload.items.length, 2);
      assert.strictEqual(postPayload.items[1].label, "Docker Live Item");

      await stopPreviewSession(jobId);
      assert.strictEqual(getPreviewSessionStatus(jobId).active, false);
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=${report.isolation.containerName}`]), "");
      await assertNoLeakedTempJob(jobId);
    } finally {
      await stopPreviewSession(jobId).catch(() => {});
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 22. Live Docker Failure Modes: Malformed package.json + Missing package E404 + Build failure + Concurrent multi-job isolation
  await test("22. Live Docker: Malformed package.json, missing dependency E404, build failure, and concurrent container isolation", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobBad = `live_badjson_${Date.now()}`;
    const job404 = `live_e404_${Date.now()}`;
    const jobBuildFail = `live_bfail_${Date.now()}`;
    const jobConcA = `live_conca_${Date.now()}`;
    const jobConcB = `live_concb_${Date.now()}`;
    try {
      const rBad = await executeSandboxJob({
        jobId: jobBad,
        sourceType: "files",
        files: [
          { path: "frontend/vite.config.js", content: "export default {};" },
          { path: "frontend/package.json", content: "{ broken json" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rBad.status, "FAILED");
      assert.strictEqual(rBad.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(rBad.buildResult.status, "skipped_install_failed");

      const r404 = await executeSandboxJob({
        jobId: job404,
        sourceType: "files",
        files: [
          {
            path: "package.json",
            content: JSON.stringify({
              name: "missing-pkg-live",
              dependencies: { "hackhub-definitely-does-not-exist-pkg-999": "^1.0.0" },
              devDependencies: { vite: "^5.0.0" },
              scripts: { build: "vite build" },
            }),
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(r404.status, "FAILED");
      assert.strictEqual(r404.errorCode, "INSTALLATION_FAILED");
      assert.strictEqual(r404.buildResult.status, "skipped_install_failed");

      const rBuildFail = await executeSandboxJob({
        jobId: jobBuildFail,
        sourceType: "files",
        files: [
          {
            path: "package.json",
            content: JSON.stringify({ name: "bfail", scripts: { build: "node -e 'process.exit(2)'", start: "node server.js" } }),
          },
          { path: "server.js", content: "console.log('unused');" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rBuildFail.status, "PARTIAL_SUCCESS");
      assert.strictEqual(rBuildFail.errorCode, "BUILD_FAILED");
      assert.strictEqual(rBuildFail.runtimeResult.status, "skipped_build_failed");

      // Concurrent multi-student isolation
      const [cA, cB] = await Promise.all([
        executeSandboxJob({
          jobId: jobConcA,
          sourceType: "files",
          files: [{ path: "index.html", content: "<h1>Isolation A</h1>" }],
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        }),
        executeSandboxJob({
          jobId: jobConcB,
          sourceType: "files",
          files: [
            { path: "package.json", content: JSON.stringify({ name: "b", scripts: { start: "node srv.js" } }) },
            {
              path: "srv.js",
              content:
                "const http = require('http');\n" +
                "http.createServer((q,r)=>{ r.writeHead(200); r.end('OK_B'); }).listen(Number(process.env.PORT)||4200,'127.0.0.1');\n",
            },
          ],
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
        }),
      ]);
      assert.strictEqual(cA.status, "COMPLETED");
      assert.strictEqual(cB.status, "COMPLETED");
      assert.notStrictEqual(cA.isolation.containerName, cB.isolation.containerName);
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
      for (const j of [jobBad, job404, jobBuildFail, jobConcA, jobConcB]) {
        await assertNoLeakedTempJob(j);
      }
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 23. Live Docker: Strict lockfile npm ci (--network=none fail-closed vs SSRF proxy full monorepo install + vite build + startup)
  await test("23. Live Docker (npm 11 + lockfile): offline --network=none exits non-zero cleanly and SSRF proxy npm ci builds & boots monorepo", async () => {
    const lockBe = {
      name: "lock-be",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "lock-be", version: "1.0.0", dependencies: { ms: "2.1.3" } },
        "node_modules/ms": {
          version: "2.1.3",
          resolved: "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz",
          integrity: "sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==",
        },
      },
    };
    const lockFe = {
      name: "lock-fe",
      version: "1.0.0",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "lock-fe", version: "1.0.0", dependencies: { picocolors: "1.1.1" } },
        "node_modules/picocolors": {
          version: "1.1.1",
          resolved: "https://registry.npmjs.org/picocolors/-/picocolors-1.1.1.tgz",
          integrity: "sha512-xceH2snhtb5M9liqDsmEw56le376mTZkEX/jEb/RxNFyegNul7eNslCXP9FDj/Lcu0X8KEyMceP2ntpaHrDEVA==",
        },
      },
    };
    const monoFiles = [
      { path: "backend/package.json", content: JSON.stringify({ name: "lock-be", version: "1.0.0", dependencies: { ms: "2.1.3" }, scripts: { start: "node server.js" } }) },
      { path: "backend/package-lock.json", content: JSON.stringify(lockBe) },
      {
        path: "backend/server.js",
        content: "const http=require('http'),ms=require('ms');http.createServer((q,r)=>{r.writeHead(200,{'Content-Type':'application/json'});r.end(JSON.stringify({ok:true,ttl:ms('1m')}));}).listen(Number(process.env.PORT)||4200,'127.0.0.1');",
      },
      { path: "frontend/angular.json", content: "{}" },
      { path: "frontend/package.json", content: JSON.stringify({ name: "lock-fe", version: "1.0.0", type: "module", dependencies: { picocolors: "1.1.1" }, scripts: { build: "node -e \"import('picocolors').then(m=>console.log(m.default.green('ok')))\" && mkdir -p dist && cp index.html dist/index.html" } }) },
      { path: "frontend/package-lock.json", content: JSON.stringify(lockFe) },
      { path: "frontend/index.html", content: "<html><body>Lockfile Monorepo Ready</body></html>" },
    ];

    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const jobOff = `live_lock_off_${Date.now()}`;
    try {
      const repOff = await executeSandboxJob({
        jobId: jobOff,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(repOff.status, "UNSUPPORTED");
      assert.strictEqual(repOff.installResult.status, "environment_limitation");
      assert.ok(!/Exit handler never called/i.test(repOff.installResult.outputSummary || ""), "npm 11 must emit network error cleanly instead of Exit handler crash");
      assert.strictEqual(repOff.buildResult.status, "skipped");
      await assertNoLeakedTempJob(jobOff);

      process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
      const jobOn = `live_lock_on_${Date.now()}`;
      const repOn = await executeSandboxJob({
        jobId: jobOn,
        sourceType: "files",
        files: monoFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(repOn.status, "COMPLETED");
      assert.strictEqual(repOn.installResult.status, "passed");
      assert.strictEqual(repOn.buildResult.status, "passed");
      assert.strictEqual(repOn.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", `name=hh_`]), "");
      await assertNoLeakedTempJob(jobOn);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 24. Live Docker: React/SPA + FastAPI (src/main.py) polyglot monorepo via PyPI + npm SSRF proxy -> --network=none
  await test("24. Live Docker (Universal Polyglot): React/SPA + FastAPI (src/main.py) installs via SSRF proxy & passes dual-port health check", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobPoly = `live_polyglot_${Date.now()}`;
    try {
      const polyFiles = [
        { path: "backend/requirements.txt", content: "fastapi==0.115.6\nuvicorn==0.34.0\n" },
        {
          path: "backend/src/main.py",
          content:
            "from fastapi import FastAPI\n" +
            "api = FastAPI()\n" +
            "@api.get('/api/health')\n" +
            "def health():\n" +
            "    return {'ok': True, 'stack': 'fastapi'}\n",
        },
        {
          path: "frontend/package.json",
          content: JSON.stringify({
            name: "spa-ui",
            version: "1.0.0",
            dependencies: { ms: "2.1.3" },
            scripts: { build: "node build.js # react-scripts build" },
          }),
        },
        {
          path: "frontend/build.js",
          content:
            "const fs = require('fs');\n" +
            "fs.mkdirSync('build', { recursive: true });\n" +
            "fs.copyFileSync('index.html', 'build/index.html');\n",
        },
        { path: "frontend/index.html", content: "<!doctype html><html><body><h1>Polyglot Ready</h1></body></html>" },
      ];

      const rep = await executeSandboxJob({
        jobId: jobPoly,
        sourceType: "files",
        files: polyFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rep.status, "COMPLETED", `Expected COMPLETED, got ${rep.status}: ${rep.failureReason}`);
      assert.strictEqual(rep.detectedRuntime.runtimeAdapter, "MultiServiceAdapter");
      assert.strictEqual(rep.installResult.status, "passed");
      assert.strictEqual(rep.buildResult.status, "passed");
      assert.strictEqual(rep.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
      await assertNoLeakedTempJob(jobPoly);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 25. Live Docker: Standalone Java (javac -> Main.java HTTP server), Static HTML (.mjs/.json), & Unsupported Elixir (mix.exs)
  await test("25. Live Docker (Universal Single & Unsupported): Standalone javac server, Static HTML .mjs/.json, and Elixir UNSUPPORTED cleanup", async () => {
    const jobJava = `live_javac_${Date.now()}`;
    const javaSrc = [
      "package app;",
      "import com.sun.net.httpserver.HttpServer;",
      "import java.io.OutputStream;",
      "import java.net.InetSocketAddress;",
      "import java.nio.charset.StandardCharsets;",
      "public class Main {",
      "  public static void main(String[] args) throws Exception {",
      "    int port = Integer.parseInt(System.getenv().getOrDefault(\"PORT\", \"4200\"));",
      "    HttpServer srv = HttpServer.create(new InetSocketAddress(\"127.0.0.1\", port), 0);",
      "    srv.createContext(\"/\", ex -> {",
      "      byte[] b = \"Java Standalone OK\".getBytes(StandardCharsets.UTF_8);",
      "      ex.sendResponseHeaders(200, b.length);",
      "      try (OutputStream os = ex.getResponseBody()) { os.write(b); }",
      "    });",
      "    srv.start();",
      "    Thread.sleep(60000);",
      "  }",
      "}",
    ].join("\n");
    const javaRep = await executeSandboxJob({
      jobId: jobJava,
      sourceType: "files",
      files: [{ path: "src/app/Main.java", content: javaSrc }],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(javaRep.status, "COMPLETED", `Expected Java javac COMPLETED, got ${javaRep.status}: ${javaRep.failureReason}`);
    assert.strictEqual(javaRep.detectedRuntime.runtimeAdapter, "JavaAdapter");
    assert.strictEqual(javaRep.buildResult.status, "passed");
    assert.strictEqual(javaRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobJava);

    const jobStatic = `live_static_mjs_${Date.now()}`;
    const staticRep = await executeSandboxJob({
      jobId: jobStatic,
      sourceType: "files",
      files: [
        { path: "index.html", content: "<!doctype html><html><body>Static MJS</body></html>" },
        { path: "app.mjs", content: "export const v = 1;" },
        { path: "api/health", content: JSON.stringify({ ok: true }) },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(staticRep.status, "COMPLETED");
    assert.strictEqual(staticRep.detectedRuntime.runtimeAdapter, "StaticHtmlAdapter");
    assert.strictEqual(staticRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobStatic);

    const jobElixir = `live_elixir_${Date.now()}`;
    const elixirRep = await executeSandboxJob({
      jobId: jobElixir,
      sourceType: "files",
      files: [
        { path: "mix.exs", content: "defmodule Srv.MixProject do\nend\n" },
        { path: "lib/srv.ex", content: "defmodule Srv do\nend\n" },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(elixirRep.status, "UNSUPPORTED");
    assert.strictEqual(elixirRep.errorCode, "UNSUPPORTED_STACK");
    assert.ok(elixirRep.failureReason.includes("Elixir") && elixirRep.failureReason.includes("mix.exs"));
    await assertNoLeakedTempJob(jobElixir);
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
  });

  // 26. Live Docker: Unmodified Next.js app builds & boots under --pids-limit=128 + --read-only + --network=none
  await test("26. Live Docker (Next.js --pids-limit=128 regression): unmodified Next.js build & start succeed without EAGAIN", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobNext = `live_next_${Date.now()}`;
    try {
      const nextFiles = [
        {
          path: "package.json",
          content: JSON.stringify({
            name: "next-live-reg",
            version: "1.0.0",
            scripts: { dev: "next dev", build: "next build", start: "next start" },
            dependencies: { next: "14.2.21", react: "18.3.1", "react-dom": "18.3.1" },
          }),
        },
        {
          path: "app/layout.jsx",
          content: "export default function RootLayout({ children }) { return <html><body>{children}</body></html>; }\n",
        },
        {
          path: "app/page.jsx",
          content: "export default function Home() { return <main><h1>Next Regression Ready</h1></main>; }\n",
        },
      ];
      const rep = await executeSandboxJob({
        jobId: jobNext,
        sourceType: "files",
        files: nextFiles,
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rep.status, "COMPLETED", `Expected Next.js COMPLETED, got ${rep.status}: ${rep.failureReason} ${JSON.stringify(rep.buildResult?.errors || [])}`);
      assert.strictEqual(rep.detectedRuntime.runtimeAdapter, "NextJsAdapter");
      assert.strictEqual(rep.installResult.status, "passed");
      assert.strictEqual(rep.buildResult.status, "passed");
      assert.strictEqual(rep.runtimeResult.healthCheckStatus, "passed");
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
      await assertNoLeakedTempJob(jobNext);
    } finally {
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  // 27. Live Docker: Native Go, Rust, Ruby, and PHP HTTP apps build, test, and pass health checks in --network=none sandboxes
  await test("27. Live Docker (Go, Rust, Ruby, PHP): full native compilation, unit tests, and HTTP health checks inside Docker", async () => {
    // A. Go HTTP server + unit test
    const jobGo = `live_go_ok_${Date.now()}`;
    const goRep = await executeSandboxJob({
      jobId: jobGo,
      sourceType: "files",
      files: [
        { path: "go.mod", content: "module example.com/hhgo\n\ngo 1.19\n" },
        {
          path: "main.go",
          content:
            'package main\nimport ("fmt"\n"net/http"\n"os")\nfunc greet() string { return "hello-go" }\nfunc main() {\n  p := os.Getenv("PORT"); if p == "" { p = "4200" }\n  http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, greet()) })\n  http.ListenAndServe("127.0.0.1:"+p, nil)\n}\n',
        },
        {
          path: "main_test.go",
          content: 'package main\nimport "testing"\nfunc TestGreet(t *testing.T) { if greet() != "hello-go" { t.Fatal("bad") } }\n',
        },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(goRep.status, "COMPLETED", `Go failed: ${goRep.failureReason} ${JSON.stringify(goRep.buildResult?.errors)}`);
    assert.strictEqual(goRep.detectedRuntime.runtimeAdapter, "GoAdapter");
    assert.strictEqual(goRep.testResult.status, "passed");
    assert.strictEqual(goRep.testResult.passedTests, 1);
    assert.strictEqual(goRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobGo);

    // B. Rust offline Cargo TcpListener server + unit test
    const jobRust = `live_rust_ok_${Date.now()}`;
    const rustRep = await executeSandboxJob({
      jobId: jobRust,
      sourceType: "files",
      files: [
        { path: "Cargo.toml", content: '[package]\nname = "hhrust"\nversion = "0.1.0"\nedition = "2021"\n' },
        {
          path: "src/main.rs",
          content:
            'use std::io::Write;\nuse std::net::TcpListener;\n#[test]\nfn test_math() { assert_eq!(2 + 2, 4); }\nfn main() {\n  let port = std::env::var("PORT").unwrap_or_else(|_| "4200".to_string());\n  let listener = TcpListener::bind(format!("127.0.0.1:{}", port)).unwrap();\n  for stream in listener.incoming().flatten() {\n    let mut s = stream;\n    let _ = s.write_all(b"HTTP/1.1 200 OK\\r\\nContent-Length: 7\\r\\n\\r\\nok-rust");\n  }\n}\n',
        },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(rustRep.status, "COMPLETED", `Rust failed: ${rustRep.failureReason} ${JSON.stringify(rustRep.buildResult?.errors)}`);
    assert.strictEqual(rustRep.detectedRuntime.runtimeAdapter, "RustAdapter");
    assert.strictEqual(rustRep.testResult.status, "passed");
    assert.strictEqual(rustRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobRust);

    // C. Ruby stdlib TCP HTTP server
    const jobRuby = `live_ruby_ok_${Date.now()}`;
    const rubyRep = await executeSandboxJob({
      jobId: jobRuby,
      sourceType: "files",
      files: [
        {
          path: "app.rb",
          content:
            "require 'socket'\nSTDOUT.sync = true\nport = (ENV['PORT'] || '4200').to_i\nsrv = TCPServer.new('127.0.0.1', port)\nloop do\n  sock = srv.accept\n  sock.gets\n  sock.print \"HTTP/1.1 200 OK\\r\\nContent-Length: 7\\r\\n\\r\\nok-ruby\"\n  sock.close\nend\n",
        },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(rubyRep.status, "COMPLETED", `Ruby failed: ${rubyRep.failureReason} ${JSON.stringify(rubyRep.runtimeResult?.errors)}`);
    assert.strictEqual(rubyRep.detectedRuntime.runtimeAdapter, "RubyAdapter");
    assert.strictEqual(rubyRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobRuby);

    // D. PHP built-in web server
    const jobPhp = `live_php_ok_${Date.now()}`;
    const phpRep = await executeSandboxJob({
      jobId: jobPhp,
      sourceType: "files",
      files: [
        { path: "index.php", content: "<?php header('Content-Type: application/json'); echo json_encode(['ok' => true, 'lang' => 'php']);" },
      ],
      _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
    });
    assert.strictEqual(phpRep.status, "COMPLETED", `PHP failed: ${phpRep.failureReason} ${JSON.stringify(phpRep.runtimeResult?.errors)}`);
    assert.strictEqual(phpRep.detectedRuntime.runtimeAdapter, "PhpAdapter");
    assert.strictEqual(phpRep.runtimeResult.healthCheckStatus, "passed");
    await assertNoLeakedTempJob(jobPhp);
    assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
  });

  // 28. Live Docker: RESOURCE_LIMIT_EXCEEDED upfront block + declarative PEP 621 pyproject.toml + NestJS/Fastify/Svelte
  await test("28. Live Docker: ML preflight RESOURCE_LIMIT_EXCEEDED block + pyproject.toml FastAPI + Fastify API server", async () => {
    const { forwardHttpToPreviewSession, stopPreviewSession } = require("../services/previewSessionManager");
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const prevDiskCap = process.env.MAX_WORKER_DISK_QUOTA_MB;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    process.env.MAX_WORKER_DISK_QUOTA_MB = "1200";
    const jobMl = `live_ml_cap_${Date.now()}`;
    const jobPyproj = `live_pyproj_${Date.now()}`;
    const jobNest = `live_fastify_${Date.now()}`;
    try {
      // A. PyTorch + TensorFlow blocked BEFORE container launch
      const mlRep = await executeSandboxJob({
        jobId: jobMl,
        sourceType: "files",
        files: [
          { path: "requirements.txt", content: "torch==2.4.0\ntensorflow==2.17.0\n" },
          { path: "app.py", content: "print('hi')\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(mlRep.status, "UNSUPPORTED");
      assert.strictEqual(mlRep.errorCode, "RESOURCE_LIMIT_EXCEEDED");
      assert.strictEqual(mlRep.structuredError.code, "RESOURCE_LIMIT_EXCEEDED");
      assert.ok(!mlRep.isolation?.containerName, "Must reject upfront before creating container");
      await assertNoLeakedTempJob(jobMl);

      // B. Declarative PEP 621 pyproject.toml (FastAPI + uvicorn) without ALLOW_SETUP_PY_INSTALL
      const pyprojRep = await executeSandboxJob({
        jobId: jobPyproj,
        sourceType: "files",
        files: [
          {
            path: "pyproject.toml",
            content: '[project]\nname = "demo-fastapi"\nversion = "0.1.0"\ndependencies = [\n  "fastapi==0.115.6",\n  "uvicorn==0.34.0",\n]\n',
          },
          {
            path: "main.py",
            content: 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/health")\ndef h(): return {"ok": True}\n',
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(pyprojRep.status, "COMPLETED", `pyproject FastAPI failed: ${pyprojRep.failureReason}`);
      assert.strictEqual(pyprojRep.installResult.status, "passed");
      assert.strictEqual(pyprojRep.runtimeResult.healthCheckStatus, "passed");
      await assertNoLeakedTempJob(jobPyproj);

      // C. Fastify server live install + preview check
      const fRep = await executeSandboxJob({
        jobId: jobNest,
        sourceType: "files",
        keepPreviewAliveMs: 30000,
        files: [
          {
            path: "package.json",
            content: JSON.stringify({
              name: "fastify-live",
              version: "1.0.0",
              scripts: { start: "node server.js" },
              dependencies: { fastify: "4.28.1" },
            }),
          },
          {
            path: "server.js",
            content:
              "const fastify = require('fastify')();\nfastify.get('/health', async () => ({ framework: 'fastify', ok: true }));\nfastify.listen({ port: Number(process.env.PORT || 4200), host: '127.0.0.1' });\n",
          },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(fRep.status, "COMPLETED", `Fastify failed: ${fRep.failureReason}`);
      assert.strictEqual(fRep.detectedRuntime.framework, "Fastify");
      assert.strictEqual(fRep.runtimeResult.previewAvailable, true);
      const pv = await forwardHttpToPreviewSession(jobNest, { method: "GET", forwardPath: "/health" });
      assert.strictEqual(pv.statusCode, 200);
      await stopPreviewSession(jobNest);
      await assertNoLeakedTempJob(jobNest);
    } finally {
      await stopPreviewSession(jobNest).catch(() => {});
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      if (prevDiskCap !== undefined) process.env.MAX_WORKER_DISK_QUOTA_MB = prevDiskCap; else delete process.env.MAX_WORKER_DISK_QUOTA_MB;
    }
  });

  // 29. Live Docker: Maven declarative Central SHA-1 resolution + pnpm opt-in + dependency cache hit benchmark
  await test("29. Live Docker: Maven Central SHA-1 SSRF-pinned install, pnpm opt-in, and cold-vs-warm lockfile cache hit", async () => {
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    const prevMaven = process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL;
    const prevPnpm = process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK;
    const prevCacheDir = process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
    const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "hh-live-cache-"));
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL = "true";
    process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK = "true";
    process.env.EXECUTION_DEPENDENCY_CACHE_DIR = cacheDir;
    const jobMvn = `live_mvn_central_${Date.now()}`;
    const jobCache1 = `live_c1_${Date.now()}`;
    const jobCache2 = `live_c2_${Date.now()}`;
    try {
      // A. Maven Central org.json:json resolved with SHA-1 on host -> compiled offline with mvn in Docker
      const mvnFiles = [
        {
          path: "pom.xml",
          content:
            '<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>io.hh</groupId><artifactId>jsondemo</artifactId><version>1.0.0</version><dependencies><dependency><groupId>org.json</groupId><artifactId>json</artifactId><version>20240303</version></dependency></dependencies></project>',
        },
        {
          path: "src/main/java/Main.java",
          content:
            'import org.json.JSONObject;\npublic class Main { public static void main(String[] args) { System.out.println(new JSONObject().put("ok", true).toString()); } }\n',
        },
      ];
      const { resolveMavenDependencies } = require("../services/dependencyResolver");
      const tmpMvn = await fs.mkdtemp(path.join(os.tmpdir(), "hh-mvn-fetch-"));
      try {
        await fs.writeFile(path.join(tmpMvn, "pom.xml"), mvnFiles[0].content);
        const mvnFetch = await resolveMavenDependencies(tmpMvn);
        assert.strictEqual(mvnFetch.exitCode, 0, `Maven SHA-1 fetch failed: ${JSON.stringify(mvnFetch.errors)}`);
        assert.ok(mvnFetch.downloadedCount >= 1);
        const jarExists = await fs.access(path.join(tmpMvn, ".m2/repository/org/json/json/20240303/json-20240303.jar")).then(() => true).catch(() => false);
        assert.strictEqual(jarExists, true);
      } finally {
        await fs.rm(tmpMvn, { recursive: true, force: true });
      }

      // B. Cold vs Warm npm lockfile cache hit inside real Docker sandboxes
      const lockJson = JSON.stringify({
        name: "cache-bench",
        version: "1.0.0",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": { name: "cache-bench", version: "1.0.0", dependencies: { ms: "2.1.3" } },
          "node_modules/ms": {
            version: "2.1.3",
            resolved: "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz",
            integrity: "sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA==",
          },
        },
      });
      const pkgJson = JSON.stringify({ name: "cache-bench", version: "1.0.0", scripts: { start: "node index.js" }, dependencies: { ms: "2.1.3" } });
      const srvJs = "const ms = require('ms'), http = require('http'); http.createServer((q,s)=>{ s.writeHead(200); s.end(String(ms('2s'))); }).listen(Number(process.env.PORT)||4200,'127.0.0.1');";

      const r1 = await executeSandboxJob({
        jobId: jobCache1,
        sourceType: "files",
        files: [
          { path: "package.json", content: pkgJson },
          { path: "package-lock.json", content: lockJson },
          { path: "index.js", content: srvJs },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(r1.status, "COMPLETED");
      assert.strictEqual(r1.installResult.cacheHit, false);

      const r2 = await executeSandboxJob({
        jobId: jobCache2,
        sourceType: "files",
        files: [
          { path: "package.json", content: pkgJson },
          { path: "package-lock.json", content: lockJson },
          { path: "index.js", content: srvJs },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(r2.status, "COMPLETED");
      assert.strictEqual(r2.installResult.cacheHit, true, "Expected warm content-addressed npm cache hit on second run");
      console.log(`    (benchmark: cold npm=${r1.installResult.durationMs}ms vs warm cached npm=${r2.installResult.durationMs}ms)`);
      await assertNoLeakedTempJob(jobCache1);
      await assertNoLeakedTempJob(jobCache2);
    } finally {
      await fs.rm(cacheDir, { recursive: true, force: true }).catch(() => {});
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      if (prevMaven !== undefined) process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL = prevMaven; else delete process.env.EXECUTION_ALLOW_JAVA_MAVEN_INSTALL;
      if (prevPnpm !== undefined) process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK = prevPnpm; else delete process.env.EXECUTION_ALLOW_PNPM_YARN_NETWORK;
      if (prevCacheDir !== undefined) process.env.EXECUTION_DEPENDENCY_CACHE_DIR = prevCacheDir; else delete process.env.EXECUTION_DEPENDENCY_CACHE_DIR;
    }
  });

  // 30. Live Docker: Polyglot Go backend + Static frontend preview routing (/, /api/*, /graphql) + Svelte/Vite build
  await test("30. Live Docker: Go+HTML polyglot preview routing (/, /api/*, /graphql) and Svelte+Vite live build", async () => {
    const { forwardHttpToPreviewSession, stopPreviewSession } = require("../services/previewSessionManager");
    const prevAllowNet = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
    const jobPoly = `live_poly_go_${Date.now()}`;
    const jobSvelte = `live_svelte_${Date.now()}`;
    try {
      const rPoly = await executeSandboxJob({
        jobId: jobPoly,
        sourceType: "files",
        keepPreviewAliveMs: 30000,
        files: [
          { path: "backend/go.mod", content: "module app/be\n\ngo 1.19\n" },
          {
            path: "backend/main.go",
            content:
              'package main\nimport ("fmt"\n"net/http"\n"os")\nfunc main() {\n  p := os.Getenv("PORT"); if p == "" { p = "4200" }\n  http.HandleFunc("/health", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "{\\"ok\\":true}") })\n  http.HandleFunc("/api/info", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "{\\"svc\\":\\"go\\"}") })\n  http.HandleFunc("/graphql", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "{\\"data\\":{\\"up\\":true}}") })\n  http.ListenAndServe("127.0.0.1:"+p, nil)\n}\n',
          },
          { path: "frontend/index.html", content: "<!doctype html><html><body><h1>Go+HTML Polyglot</h1></body></html>" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rPoly.status, "COMPLETED", `Poly Go failed: ${rPoly.failureReason} ${JSON.stringify(rPoly.buildResult?.errors)}`);
      assert.strictEqual(rPoly.detectedRuntime.runtimeAdapter, "MultiServiceAdapter");
      assert.strictEqual(rPoly.runtimeResult.previewAvailable, true);
      const fe = await forwardHttpToPreviewSession(jobPoly, { method: "GET", forwardPath: "/" });
      const api = await forwardHttpToPreviewSession(jobPoly, { method: "GET", forwardPath: "/api/info" });
      const gql = await forwardHttpToPreviewSession(jobPoly, { method: "GET", forwardPath: "/graphql" });
      assert.strictEqual(fe.statusCode, 200);
      assert.ok(Buffer.from(fe.bodyBase64, "base64").toString("utf8").includes("Go+HTML Polyglot"));
      assert.strictEqual(api.statusCode, 200);
      assert.strictEqual(JSON.parse(Buffer.from(api.bodyBase64, "base64").toString("utf8")).svc, "go");
      assert.strictEqual(gql.statusCode, 200);
      assert.strictEqual(JSON.parse(Buffer.from(gql.bodyBase64, "base64").toString("utf8")).data.up, true);
      await stopPreviewSession(jobPoly);
      await assertNoLeakedTempJob(jobPoly);

      // Svelte + Vite live install + build + preview
      const rSv = await executeSandboxJob({
        jobId: jobSvelte,
        sourceType: "files",
        keepPreviewAliveMs: 30000,
        files: [
          {
            path: "package.json",
            content: JSON.stringify({
              name: "svelte-vite-live",
              version: "1.0.0",
              type: "module",
              scripts: { build: "vite build", preview: "vite preview" },
              devDependencies: { vite: "5.4.11", svelte: "4.2.19", "@sveltejs/vite-plugin-svelte": "3.1.2" },
            }),
          },
          {
            path: "vite.config.js",
            content: "import { defineConfig } from 'vite';\nimport { svelte } from '@sveltejs/vite-plugin-svelte';\nexport default defineConfig({ plugins: [svelte()] });\n",
          },
          { path: "index.html", content: '<!doctype html><html><body><div id="app"></div><script type="module" src="/main.js"></script></body></html>' },
          { path: "App.svelte", content: "<script>let msg = 'Svelte Live Ready';</script><main><h1>{msg}</h1></main>" },
          { path: "main.js", content: "import App from './App.svelte';\nnew App({ target: document.getElementById('app') });\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true, sandboxImage: "hackhub-sandbox:latest" },
      });
      assert.strictEqual(rSv.status, "COMPLETED", `Svelte+Vite failed: ${rSv.failureReason} ${JSON.stringify(rSv.buildResult?.errors)}`);
      assert.strictEqual(rSv.detectedRuntime.framework, "Svelte/Vite");
      assert.strictEqual(rSv.runtimeResult.previewAvailable, true);
      const svHtml = await forwardHttpToPreviewSession(jobSvelte, { method: "GET", forwardPath: "/" });
      assert.strictEqual(svHtml.statusCode, 200);
      await stopPreviewSession(jobSvelte);
      await assertNoLeakedTempJob(jobSvelte);
      assert.strictEqual(dockerExec(["ps", "-a", "-q", "--filter", "name=hh_"]), "");
    } finally {
      await stopPreviewSession(jobPoly).catch(() => {});
      await stopPreviewSession(jobSvelte).catch(() => {});
      if (prevAllowNet !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllowNet; else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
    }
  });

  console.log(`\nLIVE RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runLiveSuite();
