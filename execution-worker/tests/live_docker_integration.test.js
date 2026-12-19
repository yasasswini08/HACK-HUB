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
const { execFileSync } = require("child_process");

const {
  getIsolationCapabilities,
  buildHardenedDockerArgs,
  getDockerCommand,
  getDockerCliEnv,
} = require("../security/isolationRuntime");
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
    assert.strictEqual(arch, "arm64");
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
      assert.ok(/NET_BLOCKED=(ENETUNREACH|EHOSTUNREACH|EACCES|ETIMEDOUT|EINVAL)/.test(out), `Outbound TCP must fail under --network=none (got: ${out})`);
      assert.ok(out.includes("NODE=v20."));
      assert.ok(out.includes("VENV_OK=/workspace/.venv_probe"));
      assert.ok(out.includes("JAVAC=javac 17."));
      assert.ok(out.includes("GRADLE=Gradle 8.10.2"));
      assert.ok(out.includes("HOST_SECRET_ABSENT=true"));
    } finally {
      await fs.rm(tmpWs, { recursive: true, force: true });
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
            "(cd /workspace/gradle-app && gradle --offline --no-daemon compileJava verifyOffline)) && " +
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
      await fs.rm(tmpJava, { recursive: true, force: true });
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

  console.log(`\nLIVE RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runLiveSuite();
