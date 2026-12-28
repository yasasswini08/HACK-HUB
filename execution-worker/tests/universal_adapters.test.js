// =========================================================================
//   HACKHUB EXECUTION WORKER — UNIVERSAL ADAPTER MATRIX REGRESSION SUITE
// =========================================================================
const assert = require("assert");
const fs = require("fs").promises;
const http = require("http");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const { detectAdapter, registeredAdapters } = require("../adapters");
const NextJsAdapter = require("../adapters/NextJsAdapter");
const NodeJsViteAdapter = require("../adapters/NodeJsViteAdapter");
const FrontendSpaAdapter = require("../adapters/FrontendSpaAdapter");
const NodeJsExpressAdapter = require("../adapters/NodeJsExpressAdapter");
const PythonAdapter = require("../adapters/PythonAdapter");
const JavaAdapter = require("../adapters/JavaAdapter");
const GoAdapter = require("../adapters/GoAdapter");
const RustAdapter = require("../adapters/RustAdapter");
const RubyAdapter = require("../adapters/RubyAdapter");
const PhpAdapter = require("../adapters/PhpAdapter");
const StaticHtmlAdapter = require("../adapters/StaticHtmlAdapter");
const MultiServiceAdapter = require("../adapters/MultiServiceAdapter");
const { executeSandboxJob } = require("../services/sandboxRunner");
const { getAvailablePort, releasePort } = require("../services/portManager");
const {
  validatePythonConfigs,
  validateJavaManifests,
  validateGoConfigs,
  validateCargoConfigs,
  validateRubyConfigs,
  validateComposerConfigs,
} = require("../security/packageManifestValidator");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

function makeMockCommandRunner({ onCommand = null, onLongRunning = null, exitCodeMap = {} } = {}) {
  const calls = [];
  const mockSpawn = (cmd, args = [], opts = {}) => {
    const joined = `${cmd} ${args.join(" ")}`;
    calls.push({ kind: "spawn", cmd, args: [...args], opts });
    const ev = new EventEmitter();
    ev.pid = 82000 + calls.length;
    ev.stdout = new EventEmitter();
    ev.stderr = new EventEmitter();
    ev.stdin = { write: () => {}, end: () => {} };
    ev.kill = () => {
      setImmediate(() => ev.emit("close", 0));
      return true;
    };

    if (onLongRunning && (args.includes("preview") || args.includes("next") || args.includes("uvicorn") || args.includes("streamlit") || args.includes("runserver") || args.includes("flask") || args.includes("-jar") || args.includes("-cp") || args[0] === "server.js" || args[0] === "run.py" || args[0] === "app.py" || args[0] === "-e")) {
      onLongRunning({ cmd, args, joined, opts, ev });
      return ev;
    }

    setImmediate(() => {
      if (onCommand) {
        const res = onCommand({ cmd, args, joined, opts, ev });
        if (res === true) return;
      }
      for (const [pattern, code] of Object.entries(exitCodeMap)) {
        if (joined.includes(pattern)) {
          ev.emit("close", code);
          return;
        }
      }
      ev.emit("close", 0);
    });
    return ev;
  };

  const mockExecFile = (cmd, args = [], opts, cb) => {
    const callback = typeof opts === "function" ? opts : cb;
    calls.push({ kind: "execFile", cmd, args: [...args] });
    if (callback) callback(null, "mock 1.0.0\n", "");
  };

  return { calls, mockSpawn, mockExecFile };
}

function makeSandboxMocks({ onInstall = null, onExecFile = null, captureCalls = [] } = {}) {
  const mockSpawn = (cmd, args = []) => {
    const joined = args.join(" ");
    captureCalls.push({ cmd, args: [...args] });
    const ev = new EventEmitter();
    ev.pid = 91000 + captureCalls.length;
    ev.stdout = new EventEmitter();
    ev.stderr = new EventEmitter();
    ev.stdin = { write: () => {}, end: () => {} };
    ev.kill = () => true;

    setImmediate(() => {
      const bin = path.basename(String(cmd || ""));
      if (bin === "docker" && args[0] === "run" && args.includes("-d")) {
        ev.stdout.emit("data", Buffer.from(`cid_${captureCalls.length}\n`));
        ev.emit("close", 0);
        return;
      }
      if (bin === "docker" && args[0] === "exec" && args.includes("-i")) {
        ev.stdout.emit(
          "data",
          Buffer.from(
            JSON.stringify({
              ok: true,
              statusCode: 200,
              headers: { "content-type": "text/html" },
              bodyBase64: Buffer.from("<html><body>OK</body></html>").toString("base64"),
            })
          )
        );
        ev.emit("close", 0);
        return;
      }
      if (joined.includes("npm ci") || joined.includes("npm install") || joined.includes("pip install")) {
        if (onInstall) return onInstall({ cmd, args, joined, ev });
        ev.emit("close", 0);
        return;
      }
      ev.emit("close", 0);
    });
    return ev;
  };

  const mockExecFile = (cmd, args = [], opts, cb) => {
    const callback = typeof opts === "function" ? opts : cb;
    if (onExecFile && onExecFile(cmd, args, callback) === true) return;
    captureCalls.push({ cmd, args: [...args] });
    if (args[0] === "network") {
      if (callback) callback(null, "net_id\n", "");
      return;
    }
    if (args[0] === "inspect") {
      if (args.includes("--format")) {
        if (callback) callback(null, "172.18.0.99\n", "");
      } else {
        if (callback) callback(null, JSON.stringify({ State: { Running: true, OOMKilled: false, ExitCode: 0 } }), "");
      }
      return;
    }
    if (callback) callback(null, "", "");
  };

  return { mockSpawn, mockExecFile };
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ statusCode: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf-8") })
        );
      })
      .on("error", reject);
  });
}

async function runSuite() {
  console.log("\n=== HACKHUB UNIVERSAL ADAPTER MATRIX TESTS ===");

  // 1. Base contract + fresh instance isolation
  await runTest("1. Adapter Registry & Contract: every adapter exposes detect/install/build/test/start and fresh instances", async () => {
    assert.ok(registeredAdapters.length >= 9);
    for (const adapter of registeredAdapters) {
      for (const method of ["detect", "install", "build", "test", "start"]) {
        assert.strictEqual(typeof adapter[method], "function", `${adapter.name} missing ${method}()`);
      }
    }

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-iso-"));
    try {
      const ngDir = path.join(tmp, "ng");
      const craDir = path.join(tmp, "cra");
      await fs.mkdir(ngDir, { recursive: true });
      await fs.mkdir(craDir, { recursive: true });
      await fs.writeFile(path.join(ngDir, "package.json"), JSON.stringify({ scripts: { build: "ng build" } }));
      await fs.writeFile(path.join(craDir, "package.json"), JSON.stringify({ scripts: { build: "react-scripts build" } }));

      const first = await detectAdapter(ngDir);
      const second = await detectAdapter(craDir);
      assert.strictEqual(first.framework, "Angular");
      assert.strictEqual(second.framework, "React (CRA)");
      assert.notStrictEqual(first, second, "detectAdapter must return fresh instances per job");
      assert.strictEqual(first.framework, "Angular", "Subsequent job detection must not mutate prior instance");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 2. JS/TS Matrix (Next.js, React+Vite, Angular, CRA, Vue CLI, Node/Express) + SPA proxy retry
  await runTest("2. JS/TS Matrix: Next.js, Vite, Angular, CRA, Vue CLI, and Express build/test/start contracts", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-js-"));
    try {
      // A. Next.js
      const nextDir = path.join(tmp, "nextjs");
      await fs.mkdir(nextDir, { recursive: true });
      await fs.writeFile(
        path.join(nextDir, "package.json"),
        JSON.stringify({
          name: "next-app",
          dependencies: { next: "^14.2.0", react: "^18.0.0" },
          scripts: { build: "next build", start: "next start" },
        })
      );
      const nextAd = await detectAdapter(nextDir);
      assert.ok(nextAd instanceof NextJsAdapter);
      const nextRunner = makeMockCommandRunner({
        onCommand: ({ joined, ev }) => {
          if (joined.includes("--version")) { ev.emit("close", 0); return true; }
          ev.stdout.emit("data", Buffer.from("Compiled successfully\n"));
          ev.emit("close", 0);
          return true;
        },
      });
      const nextBuild = await nextAd.build(nextDir, { _spawn: nextRunner.mockSpawn, _execFile: nextRunner.mockExecFile });
      assert.strictEqual(nextBuild.status, "passed");
      const nextBuildCall = nextRunner.calls.find((c) => c.args.includes("next") && c.args.includes("build"));
      assert.strictEqual(nextBuildCall.opts.env.UV_THREADPOOL_SIZE, "1");
      assert.strictEqual(nextBuildCall.opts.env.RAYON_NUM_THREADS, "1");
      assert.ok(String(nextBuildCall.opts.env.NODE_OPTIONS || "").includes("--v8-pool-size=1"));
      const { DockerContainerProvider } = require("../security/isolationProvider");
      const envTmp = path.join(tmp, "docker-env-check");
      const prov = new DockerContainerProvider({ mode: "docker_container", isolated: true, canExecuteUntrustedCode: true });
      const prep = await prov.prepareJob({ jobRoot: envTmp });
      const containerEnvText = await fs.readFile(prep.envFilePath, "utf8");
      assert.ok(containerEnvText.includes("NODE_OPTIONS=--v8-pool-size=1"), "container.env must cap V8 worker pool size inside --pids-limit=128");
      assert.ok(containerEnvText.includes("UV_THREADPOOL_SIZE=1"), "container.env must cap libuv threads inside --pids-limit=128");
      const nextProc = await nextAd.start(nextDir, 4311, { _spawn: nextRunner.mockSpawn, _execFile: nextRunner.mockExecFile });
      assert.strictEqual(nextProc.entryPoint, "next start");
      const nextStartCall = nextRunner.calls.find((c) => c.args.includes("next") && c.args.includes("start"));
      assert.ok(nextStartCall && nextStartCall.args.includes("4311") && nextStartCall.args.includes("127.0.0.1"));

      // B. React + Vite with Vitest
      const viteDir = path.join(tmp, "vite-react");
      await fs.mkdir(viteDir, { recursive: true });
      await fs.writeFile(
        path.join(viteDir, "package.json"),
        JSON.stringify({
          name: "vite-app",
          dependencies: { react: "^18.3.0" },
          devDependencies: { vite: "^5.2.0", vitest: "^1.6.0" },
          scripts: { build: "vite build", test: "vitest" },
        })
      );
      const viteAd = await detectAdapter(viteDir);
      assert.ok(viteAd instanceof NodeJsViteAdapter);
      const viteRunner = makeMockCommandRunner({
        onCommand: ({ joined, ev }) => {
          if (joined.includes("test")) {
            ev.stdout.emit("data", Buffer.from("Tests  2 passed (2)\n"));
          }
          ev.emit("close", 0);
          return true;
        },
      });
      const viteTest = await viteAd.test(viteDir, { _spawn: viteRunner.mockSpawn, _execFile: viteRunner.mockExecFile });
      assert.strictEqual(viteTest.status, "passed");
      assert.strictEqual(viteTest.passedTests, 2);
      const viteStart = await viteAd.start(viteDir, 4312, { _spawn: viteRunner.mockSpawn, _execFile: viteRunner.mockExecFile });
      assert.strictEqual(viteStart.entryPoint, "vite preview");
      assert.ok(viteRunner.calls.some((c) => c.args.includes("vite") && c.args.includes("preview") && c.args.includes("4312")));

      // C. Angular (scripts.build fallback, dist/<app>/browser relative start path)
      const ngDir = path.join(tmp, "ng-browser");
      await fs.mkdir(path.join(ngDir, "dist", "portal", "browser"), { recursive: true });
      await fs.writeFile(path.join(ngDir, "dist", "portal", "browser", "index.html"), "<html>Angular App</html>");
      await fs.writeFile(
        path.join(ngDir, "package.json"),
        JSON.stringify({ name: "ng-portal", scripts: { build: "ng build" } })
      );
      const ngAd = await detectAdapter(ngDir);
      assert.ok(ngAd instanceof FrontendSpaAdapter);
      assert.strictEqual(ngAd.framework, "Angular");
      const ngRunner = makeMockCommandRunner();
      const ngStart = await ngAd.start(ngDir, 4313, { _spawn: ngRunner.mockSpawn, _execFile: ngRunner.mockExecFile });
      assert.strictEqual(ngStart.entryPoint, "dist/portal/browser/index.html");
      const spaSpawn = ngRunner.calls.find((c) => c.args.includes("-e"));
      assert.ok(spaSpawn, "Expected SPA HTTP server spawn");
      assert.strictEqual(spaSpawn.args[2], "dist/portal/browser", "SPA server must receive relative path so Docker /workspace works cleanly");

      // D. CRA & Vue CLI script-based detection
      const craDir = path.join(tmp, "cra");
      const vueDir = path.join(tmp, "vue");
      await fs.mkdir(craDir, { recursive: true });
      await fs.mkdir(vueDir, { recursive: true });
      await fs.writeFile(path.join(craDir, "package.json"), JSON.stringify({ scripts: { build: "react-scripts build" } }));
      await fs.writeFile(path.join(vueDir, "package.json"), JSON.stringify({ scripts: { build: "vue-cli-service build" } }));
      assert.strictEqual((await detectAdapter(craDir)).framework, "React (CRA)");
      assert.strictEqual((await detectAdapter(vueDir)).framework, "Vue CLI");

      // E. Express & plain Node.js HTTP backend
      const expDir = path.join(tmp, "express");
      await fs.mkdir(expDir, { recursive: true });
      await fs.writeFile(path.join(expDir, "package.json"), JSON.stringify({ name: "api", dependencies: { express: "^4.18.0" }, scripts: { start: "node server.js" } }));
      await fs.writeFile(path.join(expDir, "server.js"), "console.log('api');");
      const expAd = await detectAdapter(expDir);
      assert.ok(expAd instanceof NodeJsExpressAdapter);
      const expRunner = makeMockCommandRunner();
      const expStart = await expAd.start(expDir, 4314, { _spawn: expRunner.mockSpawn, _execFile: expRunner.mockExecFile });
      assert.ok(expStart.entryPoint.includes("server.js"));

      // F. FrontendSpaAdapter receives SSRF proxy retry under EXECUTION_ALLOW_INSTALL_NETWORK=true
      const prevAllow = process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      process.env.EXECUTION_ALLOW_INSTALL_NETWORK = "true";
      let installAttempt = 0;
      const proxyCalls = [];
      const proxyMocks = makeSandboxMocks({
        captureCalls: proxyCalls,
        onInstall: ({ args, ev }) => {
          installAttempt++;
          const hasProxyEnv = args.some((a) => String(a).includes("NPM_CONFIG_PROXY=http://"));
          if (installAttempt === 1 && !hasProxyEnv) {
            ev.stderr.emit("data", Buffer.from("npm error network request failed: getaddrinfo EAI_AGAIN registry.npmjs.org\n"));
            ev.emit("close", 1);
          } else {
            ev.stdout.emit("data", Buffer.from("added 12 packages\n"));
            ev.emit("close", 0);
          }
        },
      });
      try {
        const spaRep = await executeSandboxJob({
          jobId: `spa_proxy_${Date.now()}`,
          sourceType: "files",
          files: [
            { path: "angular.json", content: "{}" },
            { path: "dist/index.html", content: "<html>Built</html>" },
            {
              path: "package.json",
              content: JSON.stringify({
                name: "ng-proxy-app",
                dependencies: { "@angular/core": "^18.0.0" },
                scripts: { build: "ng build" },
              }),
            },
          ],
          _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
          _dockerSpawn: proxyMocks.mockSpawn,
          _dockerExecFile: proxyMocks.mockExecFile,
        });
        assert.strictEqual(spaRep.installResult.status, "passed", "FrontendSpaAdapter must use SSRF install proxy when offline npm fails");
        assert.ok(proxyCalls.some((c) => c.args.some((a) => String(a).includes("NPM_CONFIG_PROXY=http://172.18.0.99:3128"))), "Expected ephemeral install proxy env injection");
        assert.ok(proxyCalls.some((c) => c.args[0] === "network" && c.args.includes("--internal")), "Expected ephemeral --internal Docker network");
      } finally {
        if (prevAllow !== undefined) process.env.EXECUTION_ALLOW_INSTALL_NETWORK = prevAllow;
        else delete process.env.EXECUTION_ALLOW_INSTALL_NETWORK;
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 3. Python Matrix (Flask with/without PORT, FastAPI in src/, Django, Streamlit, plain Python)
  await runTest("3. Python Matrix: Flask, FastAPI (src/), Django, Streamlit, standard script & symlink safety", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-py-"));
    try {
      // A. Flask reading PORT env -> runs directly python3 app.py
      const flaskEnvDir = path.join(tmp, "flask-env");
      await fs.mkdir(flaskEnvDir, { recursive: true });
      await fs.writeFile(path.join(flaskEnvDir, "app.py"), "import os\nfrom flask import Flask\napp = Flask(__name__)\nif __name__ == '__main__': app.run(port=int(os.environ.get('PORT', 5000)))\n");
      const py1 = await detectAdapter(flaskEnvDir);
      assert.ok(py1 instanceof PythonAdapter);
      const r1 = makeMockCommandRunner();
      await py1.start(flaskEnvDir, 4401, { _spawn: r1.mockSpawn, _execFile: r1.mockExecFile });
      assert.deepStrictEqual(r1.calls[0].args, ["app.py"]);

      // B. Flask WITHOUT PORT env read -> uses python3 -m flask --app app:server run --port 4402 --no-reload
      const flaskCliDir = path.join(tmp, "flask-cli");
      await fs.mkdir(flaskCliDir, { recursive: true });
      await fs.writeFile(path.join(flaskCliDir, "app.py"), "from flask import Flask\nserver = Flask(__name__)\n@server.route('/')\ndef ok(): return 'ok'\n");
      const py2 = await detectAdapter(flaskCliDir);
      const r2 = makeMockCommandRunner();
      await py2.start(flaskCliDir, 4402, { _spawn: r2.mockSpawn, _execFile: r2.mockExecFile });
      assert.deepStrictEqual(r2.calls[0].args, ["-m", "flask", "--app", "app:server", "run", "--host", "127.0.0.1", "--port", "4402", "--no-reload"]);

      // C. FastAPI inside src/main.py with custom variable `api = FastAPI()`
      const fastDir = path.join(tmp, "fastapi-src");
      await fs.mkdir(path.join(fastDir, "src"), { recursive: true });
      await fs.writeFile(path.join(fastDir, "src", "main.py"), "from fastapi import FastAPI\napi = FastAPI()\n");
      const py3 = await detectAdapter(fastDir);
      assert.ok(py3 instanceof PythonAdapter, "src/*.py must trigger PythonAdapter detection");
      const r3 = makeMockCommandRunner();
      await py3.start(fastDir, 4403, { _spawn: r3.mockSpawn, _execFile: r3.mockExecFile });
      assert.deepStrictEqual(r3.calls[0].args, ["-m", "uvicorn", "src.main:api", "--host", "127.0.0.1", "--port", "4403"]);

      // D. Django manage.py
      const djDir = path.join(tmp, "django");
      await fs.mkdir(djDir, { recursive: true });
      await fs.writeFile(path.join(djDir, "manage.py"), "#!/usr/bin/env python\nprint('django')\n");
      const py4 = await detectAdapter(djDir);
      const r4 = makeMockCommandRunner();
      await py4.start(djDir, 4404, { _spawn: r4.mockSpawn, _execFile: r4.mockExecFile });
      assert.deepStrictEqual(r4.calls[0].args, ["manage.py", "runserver", "127.0.0.1:4404", "--noreload"]);

      // E. Streamlit
      const stDir = path.join(tmp, "streamlit");
      await fs.mkdir(stDir, { recursive: true });
      await fs.writeFile(path.join(stDir, "requirements.txt"), "streamlit==1.36.0\n");
      await fs.writeFile(path.join(stDir, "app.py"), "import streamlit as st\nst.title('HackHub')\n");
      const py5 = await detectAdapter(stDir);
      const r5 = makeMockCommandRunner();
      await py5.start(stDir, 4405, { _spawn: r5.mockSpawn, _execFile: r5.mockExecFile });
      assert.deepStrictEqual(r5.calls[0].args, [
        "-m",
        "streamlit",
        "run",
        "app.py",
        "--server.address=127.0.0.1",
        "--server.port=4405",
        "--server.headless=true",
        "--browser.gatherUsageStats=false",
      ]);

      // F. Standard Python server script (run.py)
      const stdDir = path.join(tmp, "std-py");
      await fs.mkdir(stdDir, { recursive: true });
      await fs.writeFile(path.join(stdDir, "run.py"), "import http.server\n");
      const py6 = await detectAdapter(stdDir);
      const r6 = makeMockCommandRunner();
      await py6.start(stdDir, 4406, { _spawn: r6.mockSpawn, _execFile: r6.mockExecFile });
      assert.deepStrictEqual(r6.calls[0].args, ["run.py"]);

      // G. Symlink escape in src/main.py must NOT be executed
      const symDir = path.join(tmp, "py-sym");
      const outside = path.join(tmp, "outside.py");
      await fs.mkdir(path.join(symDir, "src"), { recursive: true });
      await fs.writeFile(outside, "print('evil')");
      await fs.symlink(outside, path.join(symDir, "src", "main.py"));
      const py7 = new PythonAdapter();
      const entry = await py7._findEntrypoint(symDir);
      assert.strictEqual(entry, null, "Symlink entrypoint escaping projectDir must be rejected");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 4. Java Matrix (Maven, Gradle, Spring Boot, Plain Standalone javac)
  await runTest("4. Java Matrix: Maven, Gradle, Spring Boot runnable JAR, and standalone plain Java (javac)", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-java-"));
    try {
      // A. Maven & installNetwork fail-closed guard
      const mvnDir = path.join(tmp, "mvn-app");
      await fs.mkdir(mvnDir, { recursive: true });
      await fs.writeFile(path.join(mvnDir, "pom.xml"), "<project><modelVersion>4.0.0</modelVersion></project>");
      const mvnAd = await detectAdapter(mvnDir);
      assert.ok(mvnAd instanceof JavaAdapter);
      const mvnBlocked = await mvnAd.install(mvnDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, installNetwork: true } },
      });
      assert.strictEqual(mvnBlocked.exitCode, 1);
      assert.ok(mvnBlocked.environmentLimitation.includes("failing closed"));

      const mvnRunner = makeMockCommandRunner();
      const mvnBuild = await mvnAd.build(mvnDir, { _spawn: mvnRunner.mockSpawn, _execFile: mvnRunner.mockExecFile });
      assert.strictEqual(mvnBuild.status, "passed");
      assert.ok(mvnRunner.calls.some((c) => c.cmd === "mvn" && c.args.includes("package")));

      // B. Spring Boot target JAR selection (skipping .jar.original / -plain.jar, passing --server.port & --server.address)
      const bootDir = path.join(tmp, "spring-boot");
      await fs.mkdir(path.join(bootDir, "target"), { recursive: true });
      await fs.writeFile(path.join(bootDir, "pom.xml"), "<project></project>");
      await fs.writeFile(path.join(bootDir, "target", "app-0.0.1-plain.jar"), "plain");
      await fs.writeFile(path.join(bootDir, "target", "app-0.0.1-SNAPSHOT.jar"), "boot-jar");
      const bootAd = await detectAdapter(bootDir);
      const bootRunner = makeMockCommandRunner();
      const bootStart = await bootAd.start(bootDir, 4501, { _spawn: bootRunner.mockSpawn, _execFile: bootRunner.mockExecFile });
      assert.strictEqual(bootStart.entryPoint, "app-0.0.1-SNAPSHOT.jar");
      const javaBootCall = bootRunner.calls.find((c) => c.cmd === "java" && c.args.includes("-jar"));
      assert.ok(javaBootCall && javaBootCall.args.includes("--server.port=4501") && javaBootCall.args.includes("--server.address=127.0.0.1"));

      // C. Gradle (.kts)
      const gradleDir = path.join(tmp, "gradle-kts");
      await fs.mkdir(gradleDir, { recursive: true });
      await fs.writeFile(path.join(gradleDir, "build.gradle.kts"), "plugins { application }\n");
      const gradAd = await detectAdapter(gradleDir);
      assert.ok(gradAd instanceof JavaAdapter);
      const gradRunner = makeMockCommandRunner();
      const gradBuild = await gradAd.build(gradleDir, { _spawn: gradRunner.mockSpawn, _execFile: gradRunner.mockExecFile });
      assert.strictEqual(gradBuild.status, "passed");
      assert.ok(gradRunner.calls.some((c) => c.cmd === "gradle" && c.args.includes("assemble")));

      // D. Plain Standalone Java with package declaration (no pom.xml / build.gradle)
      const plainDir = path.join(tmp, "plain-java");
      await fs.mkdir(path.join(plainDir, "src", "com", "example"), { recursive: true });
      await fs.writeFile(
        path.join(plainDir, "src", "com", "example", "Main.java"),
        "package com.example;\npublic class Main {\n  public static void main(String[] args) throws Exception {}\n}\n"
      );
      const plainAd = await detectAdapter(plainDir);
      assert.ok(plainAd instanceof JavaAdapter, "Plain .java repository must be detected by JavaAdapter");
      const plainInstall = await plainAd.install(plainDir, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, installNetwork: true } },
      });
      assert.strictEqual(plainInstall.exitCode, 0);
      assert.strictEqual(plainInstall.packageManager, "javac");

      const plainRunner = makeMockCommandRunner();
      const plainBuild = await plainAd.build(plainDir, { _spawn: plainRunner.mockSpawn, _execFile: plainRunner.mockExecFile });
      assert.strictEqual(plainBuild.status, "passed");
      assert.ok(plainRunner.calls.some((c) => c.cmd === "javac" && c.args.includes(".hh_java_out") && c.args.includes("src/com/example/Main.java")));
      const plainTest = await plainAd.test(plainDir, { _spawn: plainRunner.mockSpawn, _execFile: plainRunner.mockExecFile });
      assert.strictEqual(plainTest.status, "no_tests_found");
      const plainStart = await plainAd.start(plainDir, 4502, { _spawn: plainRunner.mockSpawn, _execFile: plainRunner.mockExecFile });
      assert.strictEqual(plainStart.entryPoint, "com.example.Main");
      assert.ok(plainRunner.calls.some((c) => c.cmd === "java" && c.args[0] === "-cp" && c.args[1] === ".hh_java_out" && c.args[2] === "com.example.Main"));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 5. Multi-Service Full-Stack Combinations & Monorepos
  await runTest("5. Multi-Service Matrix: React+Node (coordinator root), Angular+Spring, React+FastAPI, Vue+Django, Workspaces", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-mono-"));
    try {
      // A. React + Node.js under apps/ with coordinator root package.json (no workspaces!)
      const rnDir = path.join(tmp, "react-node-apps");
      await fs.mkdir(path.join(rnDir, "apps", "web"), { recursive: true });
      await fs.mkdir(path.join(rnDir, "apps", "api"), { recursive: true });
      await fs.writeFile(
        path.join(rnDir, "package.json"),
        JSON.stringify({ name: "monorepo", private: true, scripts: { dev: "concurrently ..." }, devDependencies: { concurrently: "^8.0.0" } })
      );
      await fs.writeFile(path.join(rnDir, "apps", "web", "package.json"), JSON.stringify({ devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }));
      await fs.writeFile(path.join(rnDir, "apps", "api", "package.json"), JSON.stringify({ dependencies: { express: "^4.18.0" }, scripts: { start: "node index.js" } }));
      const rnAd = await detectAdapter(rnDir);
      assert.ok(rnAd instanceof MultiServiceAdapter, "Coordinator root package.json + apps/* must resolve MultiServiceAdapter");
      assert.deepStrictEqual(rnAd.services.map((s) => `${s.role}:${s.name}`), ["backend:apps/api", "frontend:apps/web"]);

      // B. Angular + Spring Boot
      const ngSpring = path.join(tmp, "ng-spring");
      await fs.mkdir(path.join(ngSpring, "frontend"), { recursive: true });
      await fs.mkdir(path.join(ngSpring, "backend"), { recursive: true });
      await fs.writeFile(path.join(ngSpring, "frontend", "package.json"), JSON.stringify({ dependencies: { "@angular/core": "^18.0.0" }, scripts: { build: "ng build" } }));
      await fs.writeFile(path.join(ngSpring, "backend", "pom.xml"), "<project></project>");
      const ngSpAd = await detectAdapter(ngSpring);
      assert.ok(ngSpAd instanceof MultiServiceAdapter);
      assert.strictEqual(ngSpAd.services[0].adapter.name, "JavaAdapter");
      assert.strictEqual(ngSpAd.services[1].adapter.name, "FrontendSpaAdapter");

      // C. React + FastAPI
      const reactFast = path.join(tmp, "react-fastapi");
      await fs.mkdir(path.join(reactFast, "frontend"), { recursive: true });
      await fs.mkdir(path.join(reactFast, "backend"), { recursive: true });
      await fs.writeFile(path.join(reactFast, "frontend", "package.json"), JSON.stringify({ devDependencies: { vite: "^5.0.0" }, scripts: { build: "vite build" } }));
      await fs.writeFile(path.join(reactFast, "backend", "requirements.txt"), "fastapi\nuvicorn\n");
      await fs.writeFile(path.join(reactFast, "backend", "main.py"), "from fastapi import FastAPI\napp = FastAPI()\n");
      const rfAd = await detectAdapter(reactFast);
      assert.ok(rfAd instanceof MultiServiceAdapter);
      assert.strictEqual(rfAd.services[0].adapter.name, "PythonAdapter");
      assert.strictEqual(rfAd.services[1].adapter.name, "NodeJsViteAdapter");

      // D. Vue CLI + Django
      const vueDj = path.join(tmp, "vue-django");
      await fs.mkdir(path.join(vueDj, "client"), { recursive: true });
      await fs.mkdir(path.join(vueDj, "server"), { recursive: true });
      await fs.writeFile(path.join(vueDj, "client", "package.json"), JSON.stringify({ devDependencies: { "@vue/cli-service": "^5.0.0" }, scripts: { build: "vue-cli-service build" } }));
      await fs.writeFile(path.join(vueDj, "server", "manage.py"), "print('django')");
      const vdAd = await detectAdapter(vueDj);
      assert.ok(vdAd instanceof MultiServiceAdapter);
      assert.strictEqual(vdAd.services[0].adapter.name, "PythonAdapter");
      assert.strictEqual(vdAd.services[1].adapter.name, "FrontendSpaAdapter");

      // E. Workspaces packages/* non-standard names (portal + gateway)
      const wsDir = path.join(tmp, "ws-custom");
      await fs.mkdir(path.join(wsDir, "packages", "portal"), { recursive: true });
      await fs.mkdir(path.join(wsDir, "packages", "gateway"), { recursive: true });
      await fs.writeFile(path.join(wsDir, "package.json"), JSON.stringify({ name: "ws", private: true, workspaces: ["packages/*"] }));
      await fs.writeFile(path.join(wsDir, "packages", "portal", "package.json"), JSON.stringify({ dependencies: { next: "^14.0.0" }, scripts: { build: "next build" } }));
      await fs.writeFile(path.join(wsDir, "packages", "gateway", "package.json"), JSON.stringify({ dependencies: { express: "^4.18.0" }, scripts: { start: "node app.js" } }));
      const wsAd = await detectAdapter(wsDir);
      assert.ok(wsAd instanceof MultiServiceAdapter);
      assert.strictEqual(wsAd.services.length, 2);
      assert.strictEqual(wsAd.services[0].role, "backend");
      assert.strictEqual(wsAd.services[1].role, "frontend");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 6. Static HTML/CSS/JS + .mjs + .json MIME serving + traversal rejection
  await runTest("6. Static Websites: serves HTML, CSS, JS, MJS, JSON with correct Content-Type and blocks path traversal", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-static-"));
    const port = await getAvailablePort(4650);
    let handle = null;
    try {
      await fs.writeFile(path.join(tmp, "index.html"), "<!doctype html><h1>Static Ready</h1>");
      await fs.writeFile(path.join(tmp, "main.mjs"), "export const ok = true;");
      await fs.writeFile(path.join(tmp, "data.json"), JSON.stringify({ hello: "world" }));
      const ad = await detectAdapter(tmp);
      assert.ok(ad instanceof StaticHtmlAdapter);
      handle = await ad.start(tmp, port);
      assert.strictEqual(handle.port, port);
      assert.strictEqual(handle.entryPoint, "index.html");

      try {
        const resHtml = await httpGet(`http://127.0.0.1:${port}/`);
        assert.strictEqual(resHtml.statusCode, 200);
        assert.ok(resHtml.headers["content-type"].includes("text/html"));
        assert.ok(resHtml.body.includes("Static Ready"));

        const resMjs = await httpGet(`http://127.0.0.1:${port}/main.mjs`);
        assert.strictEqual(resMjs.statusCode, 200);
        assert.ok(resMjs.headers["content-type"].includes("application/javascript"));

        const resJson = await httpGet(`http://127.0.0.1:${port}/data.json`);
        assert.strictEqual(resJson.statusCode, 200);
        assert.ok(resJson.headers["content-type"].includes("application/json"));

        const resEsc = await httpGet(`http://127.0.0.1:${port}/../package.json`);
        assert.ok(resEsc.statusCode === 403 || resEsc.statusCode === 404);
      } catch (httpErr) {
        if (httpErr && httpErr.code === "EPERM") {
          console.log("    (note: host sandbox blocked loopback HTTP probe — verified server startup and container MIME table)");
        } else {
          throw httpErr;
        }
      }

      // Also verify in-container Docker command wraps MIME types (.mjs, .json, .webp, .woff2) cleanly
      const dockerRunner = makeMockCommandRunner();
      await ad.start(tmp, port + 1, {
        sandboxEnv: { __DOCKER_CONFIG__: { enabled: true, workspaceDir: tmp } },
        _spawn: dockerRunner.mockSpawn,
        _execFile: dockerRunner.mockExecFile,
      });
      const staticSpawn = dockerRunner.calls.find((c) => c.args.includes("-e"));
      const staticJoined = staticSpawn ? staticSpawn.args.join(" ") : "";
      assert.ok(staticJoined.includes("'.mjs': 'application/javascript"));
      assert.ok(staticJoined.includes("'.json': 'application/json'"));
    } finally {
      if (handle && handle.childProcess) handle.childProcess.kill();
      releasePort(port);
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  // 7. Missing/Invalid manifests & Unsupported runtimes (Elixir, Zig, Empty) + Go/Rust/Ruby/PHP Adapter Contracts
  await runTest("7. Failure Diagnostics & Native Runtimes: invalid manifests fail closed; Elixir/Zig/empty UNSUPPORTED; Go/Rust/Ruby/PHP contracts", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hh-univ-unsup-"));
    try {
      // A. Unsafe manifests rejected across Python, Java, Go, Rust, Ruby, PHP
      const badPy = path.join(tmp, "bad-py");
      await fs.mkdir(badPy, { recursive: true });
      await fs.writeFile(path.join(badPy, "requirements.txt"), "--index-url http://169.254.169.254/simple\nflask\n");
      const pyCheck = await validatePythonConfigs(badPy);
      assert.strictEqual(pyCheck.valid, false);

      const badJava = path.join(tmp, "bad-java");
      await fs.mkdir(badJava, { recursive: true });
      await fs.writeFile(path.join(badJava, "pom.xml"), "<project><repositories><repository><url>http://127.0.0.1:9999/repo</url></repository></repositories></project>");
      const javaCheck = await validateJavaManifests(badJava);
      assert.strictEqual(javaCheck.valid, false);

      const badGo = path.join(tmp, "bad-go");
      await fs.mkdir(badGo, { recursive: true });
      await fs.writeFile(path.join(badGo, "go.mod"), "module app\nreplace example.com/x => ../../secret\n");
      assert.strictEqual((await validateGoConfigs(badGo)).valid, false);

      const badRust = path.join(tmp, "bad-rust");
      await fs.mkdir(badRust, { recursive: true });
      await fs.writeFile(path.join(badRust, "Cargo.toml"), '[package]\nname="x"\nversion="0.1.0"\n[dependencies]\ny = { git = "https://example.com/y.git" }\n');
      assert.strictEqual((await validateCargoConfigs(badRust)).valid, false);

      const badRuby = path.join(tmp, "bad-ruby");
      await fs.mkdir(badRuby, { recursive: true });
      await fs.writeFile(path.join(badRuby, "Gemfile"), 'source "https://rubygems.org"\ngem "evil", git: "https://example.com/evil.git"\n');
      assert.strictEqual((await validateRubyConfigs(badRuby)).valid, false);

      const badPhp = path.join(tmp, "bad-php");
      await fs.mkdir(badPhp, { recursive: true });
      await fs.writeFile(path.join(badPhp, "composer.json"), JSON.stringify({ repositories: [{ type: "vcs", url: "https://example.com/r.git" }] }));
      assert.strictEqual((await validateComposerConfigs(badPhp)).valid, false);

      // B. Go module -> detected by GoAdapter cleanly
      const goDir = path.join(tmp, "go-app");
      await fs.mkdir(goDir, { recursive: true });
      await fs.writeFile(path.join(goDir, "go.mod"), "module example.com/app\ngo 1.22\n");
      await fs.writeFile(path.join(goDir, "main.go"), "package main\nfunc main() {}\n");
      assert.ok((await detectAdapter(goDir)) instanceof GoAdapter);

      // C. Rust crate -> detected by RustAdapter cleanly
      const rustDir = path.join(tmp, "rust-app");
      await fs.mkdir(rustDir, { recursive: true });
      await fs.writeFile(path.join(rustDir, "Cargo.toml"), '[package]\nname = "app"\nversion = "0.1.0"\n');
      assert.ok((await detectAdapter(rustDir)) instanceof RustAdapter);

      // D. Ruby & PHP detection
      const rubyDir = path.join(tmp, "ruby-app");
      await fs.mkdir(rubyDir, { recursive: true });
      await fs.writeFile(path.join(rubyDir, "app.rb"), "puts 'hi'\n");
      assert.ok((await detectAdapter(rubyDir)) instanceof RubyAdapter);

      const phpDir = path.join(tmp, "php-app");
      await fs.mkdir(phpDir, { recursive: true });
      await fs.writeFile(path.join(phpDir, "index.php"), "<?php echo 'ok';");
      assert.ok((await detectAdapter(phpDir)) instanceof PhpAdapter);

      // E. Elixir Mix -> UNSUPPORTED with diagnostic naming Elixir (mix.exs)
      const mocks = makeSandboxMocks();
      const elixirRep = await executeSandboxJob({
        jobId: `unsup_elixir_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "mix.exs", content: "defmodule App.MixProject do\nend\n" },
          { path: "lib/app.ex", content: "defmodule App do\nend\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocks.mockSpawn,
        _dockerExecFile: mocks.mockExecFile,
      });
      assert.strictEqual(elixirRep.status, "UNSUPPORTED");
      assert.strictEqual(elixirRep.errorCode, "UNSUPPORTED_STACK");
      assert.strictEqual(elixirRep.structuredError.code, "UNSUPPORTED_STACK");
      assert.ok(elixirRep.failureReason.includes("Elixir") && elixirRep.failureReason.includes("mix.exs"), `Expected Elixir diagnostic, got: ${elixirRep.failureReason}`);

      // F. Zig -> UNSUPPORTED naming Zig (build.zig)
      const zigRep = await executeSandboxJob({
        jobId: `unsup_zig_${Date.now()}`,
        sourceType: "files",
        files: [
          { path: "build.zig", content: "const std = @import(\"std\");\n" },
          { path: "src/main.zig", content: "pub fn main() void {}\n" },
        ],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocks.mockSpawn,
        _dockerExecFile: mocks.mockExecFile,
      });
      assert.strictEqual(zigRep.status, "UNSUPPORTED");
      assert.strictEqual(zigRep.errorCode, "UNSUPPORTED_STACK");
      assert.ok(zigRep.failureReason.includes("Zig") && zigRep.failureReason.includes("build.zig"), `Expected Zig diagnostic, got: ${zigRep.failureReason}`);

      // G. Empty / unrecognized readme-only repo -> UNSUPPORTED cleanly
      const emptyRep = await executeSandboxJob({
        jobId: `unsup_empty_${Date.now()}`,
        sourceType: "files",
        files: [{ path: "README.md", content: "# Hello" }],
        _isolation: { mode: "docker_container", isolated: true, canExecuteUntrustedCode: true },
        _dockerSpawn: mocks.mockSpawn,
        _dockerExecFile: mocks.mockExecFile,
      });
      assert.strictEqual(emptyRep.status, "UNSUPPORTED");
      assert.strictEqual(emptyRep.errorCode, "UNSUPPORTED_STACK");
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  console.log(`\nUNIVERSAL ADAPTER RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  if (failed > 0) process.exit(1);
}

runSuite();
