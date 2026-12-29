// =========================================================================
//   HACKHUB AI — PHASE 1 UNIVERSAL EXECUTION PLATFORM CONTRACT TESTS
// =========================================================================
// Verifies:
//   1. Unified BaseAdapter lifecycle contract (detect, validate, estimateResources,
//      prepare, install, build, test, start, preview, cleanup) across all adapters
//   2. JavaAdapter, NodeAdapter, FrontendAdapter, PythonAdapter, StaticHtmlAdapter,
//      and MultiServiceAdapter exports & domain security validation hooks
//   3. Generic React bundler detection without stealing StaticHtmlAdapter sites
//   4. Static runtimeMetadata extraction (runtimeVersion, buildSystem, framework)
//      without executing student scripts & rejecting symlink escapes
//   5. End-to-end sandboxRunner detectedRuntime enrichment

const assert = require("assert");
const fs = require("fs").promises;
const os = require("os");
const path = require("path");

const {
  registeredAdapters,
  singleAdapters,
  detectAdapter,
  BaseAdapter,
  JavaAdapter,
  NodeAdapter,
  FrontendAdapter,
  PythonAdapter,
  StaticHtmlAdapter,
  MultiServiceAdapter,
  NodeJsExpressAdapter,
  NodeJsViteAdapter,
  NextJsAdapter,
  FrontendSpaAdapter,
  GoAdapter,
  RustAdapter,
  RubyAdapter,
  PhpAdapter,
  DockerAdapter,
} = require("../adapters");
const { inspectRuntimeMetadata } = require("../services/runtimeMetadata");
const { executeSandboxJob } = require("../services/sandboxRunner");

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name}\n  `, err && err.stack ? err.stack : err);
    failed++;
  }
}

async function withTempDir(prefix, fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function writeFiles(baseDir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(baseDir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content);
  }
}

async function main() {
  const REQUIRED_LIFECYCLE_METHODS = [
    "detect",
    "validate",
    "estimateResources",
    "prepare",
    "install",
    "build",
    "test",
    "start",
    "preview",
    "cleanup",
  ];

  await runTest("1. Every universal adapter exposes complete 10-method BaseAdapter contract", async () => {
    const exportedClasses = [
      JavaAdapter,
      NodeAdapter,
      FrontendAdapter,
      PythonAdapter,
      StaticHtmlAdapter,
      MultiServiceAdapter,
      NodeJsExpressAdapter,
      NodeJsViteAdapter,
      NextJsAdapter,
      FrontendSpaAdapter,
      GoAdapter,
      RustAdapter,
      RubyAdapter,
      PhpAdapter,
      DockerAdapter,
    ];
    for (const Cls of exportedClasses) {
      const inst = new Cls();
      assert.ok(inst instanceof BaseAdapter, `${Cls.name} must extend BaseAdapter`);
      for (const m of REQUIRED_LIFECYCLE_METHODS) {
        assert.strictEqual(typeof inst[m], "function", `${Cls.name} missing lifecycle method '${m}()'`);
      }
    }
    assert.ok(Array.isArray(singleAdapters) && singleAdapters.length >= 10);
    assert.ok(Array.isArray(registeredAdapters) && registeredAdapters.length > singleAdapters.length);
  });

  await runTest("2. NodeAdapter & FrontendAdapter facades support detection, validation, and security gates", async () => {
    await withTempDir("hh_p1_node_fe_", async (root) => {
      const nodeDir = path.join(root, "node-api");
      await writeFiles(nodeDir, {
        "package.json": JSON.stringify({
          name: "api",
          engines: { node: ">=20" },
          dependencies: { express: "^4.18.2" },
          scripts: { start: "node server.js" },
        }),
        "server.js": "const express = require('express');",
      });

      const nodeAd = new NodeAdapter();
      assert.strictEqual(await nodeAd.detect(nodeDir), true);
      const nodePrep = await nodeAd.prepare(nodeDir, { includeResourceEstimate: true });
      assert.strictEqual(nodePrep.ready, true);
      assert.strictEqual(nodePrep.validation.valid, true);
      assert.strictEqual(nodePrep.resourceEstimate.feasible, true);

      // Unsafe .npmrc rejected by NodeAdapter.validate()
      await writeFiles(nodeDir, { ".npmrc": "unsafe-perm=true\n" });
      const unsafeNodeVal = await nodeAd.validate(nodeDir);
      assert.strictEqual(unsafeNodeVal.valid, false);
      assert.ok(unsafeNodeVal.errors[0].includes("unsafe directives") || unsafeNodeVal.errors[0].includes(".npmrc"));

      // FrontendAdapter coordinates React + Vite and generic React Webpack projects cleanly
      const viteDir = path.join(root, "vite-app");
      await writeFiles(viteDir, {
        "package.json": JSON.stringify({
          name: "web",
          dependencies: { react: "^18.2.0", "react-dom": "^18.2.0" },
          devDependencies: { vite: "^5.2.0", "@vitejs/plugin-react": "^4.2.0" },
          scripts: { build: "vite build" },
        }),
        "vite.config.js": "export default {};",
      });
      const feAd = new FrontendAdapter();
      assert.strictEqual(await feAd.detect(viteDir), true);
      assert.strictEqual(feAd.framework, "React/Vite");
      const feVal = await feAd.validate(viteDir);
      assert.strictEqual(feVal.valid, true);

      const webpackReactDir = path.join(root, "webpack-react");
      await writeFiles(webpackReactDir, {
        "package.json": JSON.stringify({
          name: "custom-react",
          dependencies: { react: "^18.3.1", "react-dom": "^18.3.1" },
          devDependencies: { webpack: "^5.90.0" },
          scripts: { build: "webpack --mode production" },
        }),
      });
      const feWebpack = new FrontendAdapter();
      assert.strictEqual(await feWebpack.detect(webpackReactDir), true);
      assert.strictEqual(feWebpack.framework, "React (Webpack)");
      const detectedGlobal = await detectAdapter(webpackReactDir);
      assert.strictEqual(detectedGlobal.name, "FrontendSpaAdapter");

      // Ensure static HTML + client index.js still routes to StaticHtmlAdapter
      const staticDir = path.join(root, "static-site");
      await writeFiles(staticDir, {
        "index.html": "<html><body>Hello</body></html>",
        "package.json": JSON.stringify({ name: "static", main: "index.js" }),
        "index.js": "document.title = 'hi';",
      });
      const detectedStatic = await detectAdapter(staticDir);
      assert.strictEqual(detectedStatic.name, "StaticHtmlAdapter");
    });
  });

  await runTest("3. Domain validate(), prepare(), preview(), and cleanup() work across Java, Python, StaticHTML, and MultiService", async () => {
    await withTempDir("hh_p1_domains_", async (root) => {
      // Java
      const javaDir = path.join(root, "java-bad");
      await writeFiles(javaDir, {
        "pom.xml": `<project><repositories><repository><url>http://169.254.169.254/maven2</url></repository></repositories></project>`,
      });
      const javaAd = new JavaAdapter();
      assert.strictEqual(await javaAd.detect(javaDir), true);
      const jVal = await javaAd.validate(javaDir);
      assert.strictEqual(jVal.valid, false);
      assert.ok(jVal.errors[0].toLowerCase().includes("unsafe"));

      // Python preflight blocks torch via prepare({ includeResourceEstimate: true })
      const pyDir = path.join(root, "py-heavy");
      await writeFiles(pyDir, {
        "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
        "requirements.txt": "fastapi==0.115.0\ntorch==2.5.1\n",
      });
      const pyAd = new PythonAdapter();
      assert.strictEqual(await pyAd.detect(pyDir), true);
      const pyPrep = await pyAd.prepare(pyDir, { includeResourceEstimate: true });
      assert.strictEqual(pyPrep.ready, false);
      assert.strictEqual(pyPrep.resourceEstimate.errorCode, "RESOURCE_LIMIT_EXCEEDED");

      // Python validate blocks escaping --extra-index-url
      await writeFiles(pyDir, { "requirements.txt": "--extra-index-url http://127.0.0.1:9999/simple\nflask==3.0.0\n" });
      const pyBad = await pyAd.validate(pyDir);
      assert.strictEqual(pyBad.valid, false);

      // StaticHTML blocks symlink index.html escaping workspace
      const outsideHtml = path.join(root, "secret.html");
      await fs.writeFile(outsideHtml, "<html>secret</html>");
      const staticDir = path.join(root, "static-sym");
      await fs.mkdir(staticDir, { recursive: true });
      await fs.symlink(outsideHtml, path.join(staticDir, "index.html"));
      const stAd = new StaticHtmlAdapter();
      const stVal = await stAd.validate(staticDir);
      assert.strictEqual(stVal.valid, false);

      // MultiService validate, preview normalization, cleanup
      const msDir = path.join(root, "fullstack");
      await writeFiles(msDir, {
        "backend/main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
        "backend/requirements.txt": "fastapi==0.115.0\nuvicorn==0.30.0\n",
        "frontend/package.json": JSON.stringify({
          name: "web",
          dependencies: { react: "^18.2.0" },
          devDependencies: { vite: "^5.3.0" },
          scripts: { build: "vite build" },
        }),
      });
      const msAd = await detectAdapter(msDir);
      assert.strictEqual(msAd.name, "MultiServiceAdapter");
      const msPrep = await msAd.prepare(msDir, { includeResourceEstimate: true });
      assert.strictEqual(msPrep.ready, true);
      const pv = await msAd.preview(msDir, {
        port: 4201,
        backendPort: 4200,
        reachabilityUrl: "http://127.0.0.1:4201",
        apiReachabilityUrl: "http://127.0.0.1:4200",
        entryPoint: "uvicorn + vite",
      });
      assert.strictEqual(pv.supported, true);
      assert.strictEqual(pv.primaryPort, 4201);
      assert.strictEqual(pv.backendPort, 4200);
      assert.deepStrictEqual(pv.apiPrefixes, ["/api", "/graphql"]);

      let killed = false;
      const cl = await msAd.cleanup(msDir, {
        appHandle: { allHandles: [{ childProcess: { kill: () => { killed = true; } } }] },
      });
      assert.strictEqual(cl.cleaned, true);
      assert.strictEqual(killed, true);
    });
  });

  await runTest("4. Static runtimeMetadata extracts runtimeVersion, buildSystem, and framework without executing code", async () => {
    await withTempDir("hh_p1_meta_", async (root) => {
      // Java Spring Boot Maven
      const javaDir = path.join(root, "java-boot");
      await writeFiles(javaDir, {
        "pom.xml": `<project><properties><java.version>21</java.version></properties><dependencies><dependency><artifactId>spring-boot-starter-web</artifactId></dependency></dependencies></project>`,
      });
      const javaAd = await detectAdapter(javaDir);
      const javaMeta = await inspectRuntimeMetadata(javaDir, javaAd);
      assert.strictEqual(javaMeta.buildSystem, "Maven");
      assert.strictEqual(javaMeta.runtimeVersion, "Java 21");
      assert.strictEqual(javaMeta.framework, "Spring Boot (Maven)");

      // Python FastAPI with UTF-16LE BOM requirements.txt & .python-version
      const pyDir = path.join(root, "py-fastapi");
      await writeFiles(pyDir, {
        ".python-version": "3.11.9\n",
        "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
      });
      const utf16Content = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("fastapi==0.115.0\nuvicorn==0.30.0\n", "utf16le")]);
      await fs.writeFile(path.join(pyDir, "requirements.txt"), utf16Content);
      const pyAd = await detectAdapter(pyDir);
      const pyMeta = await inspectRuntimeMetadata(pyDir, pyAd);
      assert.strictEqual(pyMeta.framework, "FastAPI");
      assert.strictEqual(pyMeta.buildSystem, "pip");
      assert.ok(pyMeta.runtimeVersion.includes("3.11.9") && pyMeta.runtimeVersion.includes("FastAPI ==0.115.0"));

      // Symlink package.json escaping workspace must be ignored safely
      const outsidePkg = path.join(root, "outside.json");
      await fs.writeFile(outsidePkg, JSON.stringify({ engines: { node: ">=99.0.0" } }));
      const nextDir = path.join(root, "next-app");
      await fs.mkdir(nextDir, { recursive: true });
      await fs.symlink(outsidePkg, path.join(nextDir, "package.json"));
      const nextMeta = await inspectRuntimeMetadata(nextDir, new NextJsAdapter());
      assert.strictEqual(nextMeta.runtimeVersion, "");

      // MultiService monorepo (Python + React/Vite)
      const msDir = path.join(root, "mono");
      await writeFiles(msDir, {
        "backend/app.py": "from flask import Flask\napp = Flask(__name__)\n",
        "backend/requirements.txt": "flask==3.0.3\n",
        "frontend/package.json": JSON.stringify({
          engines: { node: "20.x" },
          dependencies: { react: "^18.2.0" },
          devDependencies: { vite: "^5.4.0" },
          scripts: { build: "vite build" },
        }),
      });
      const msAd = await detectAdapter(msDir);
      const msMeta = await inspectRuntimeMetadata(msDir, msAd);
      assert.strictEqual(msMeta.buildSystem, "pip + Vite");
      assert.ok(msMeta.runtimeVersion.includes("Flask ==3.0.3") && msMeta.runtimeVersion.includes("Node 20.x"));
    });
  });

  await runTest("5. Sandbox report populates detectedRuntime.runtimeVersion & buildSystem (StaticHtml)", async () => {
    const prevEnv = {
      NODE_ENV: process.env.NODE_ENV,
      ALLOW_UNISOLATED_LOCAL_EXECUTION: process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION,
      EXECUTION_ISOLATION_MODE: process.env.EXECUTION_ISOLATION_MODE,
      CONTAINER_ISOLATION_VERIFIED: process.env.CONTAINER_ISOLATION_VERIFIED,
    };
    process.env.NODE_ENV = "test";
    process.env.ALLOW_UNISOLATED_LOCAL_EXECUTION = "true";
    delete process.env.EXECUTION_ISOLATION_MODE;
    delete process.env.CONTAINER_ISOLATION_VERIFIED;

    try {
      const report = await executeSandboxJob({
        jobId: `phase1_meta_${Date.now()}`,
        sourceType: "artifact",
        files: [{ path: "index.html", content: "<!doctype html><html><body><h1>Phase 1</h1></body></html>" }],
        _isolation: {
          mode: "local_dev_unisolated",
          isolated: false,
          canExecuteUntrustedCode: true,
          reason: "Controlled local Phase 1 contract fixture.",
        },
      });
      if (report.runtimeResult.healthCheckStatus === "unverified_sandbox" || report.runtimeResult.status === "sandbox_restricted") {
        assert.strictEqual(report.status, "PARTIAL_SUCCESS");
      } else {
        assert.strictEqual(report.status, "COMPLETED");
        assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
      }
      assert.strictEqual(report.detectedRuntime.runtimeAdapter, "StaticHtmlAdapter");
      assert.strictEqual(report.detectedRuntime.buildSystem, "Static HTML/CSS/JS");
      assert.strictEqual(report.detectedRuntime.runtimeVersion, "HTML5");
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  console.log(`\nPHASE 1 UNIVERSAL PLATFORM CONTRACT TESTS: ${passed} passed, ${failed} failed out of ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Fatal test error:", err);
  process.exit(1);
});
