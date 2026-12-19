// =============================================
//   HackHub AI Execution Worker — Unit & Adapter Tests
// =============================================
const assert = require("assert");
const path = require("path");
const fs = require("fs").promises;
const os = require("os");

const { validateUrl, isPrivateIp } = require("../security/ssrfValidator");
const { validateEntryPath, validateArchiveStats } = require("../security/archiveValidator");
const { getSanitizedEnv } = require("../security/envSanitizer");
const { detectAdapter } = require("../adapters");
const { executeSandboxJob } = require("../services/sandboxRunner");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}:`, err.message);
    failed++;
  }
}

async function runAll() {
  console.log("==========================================================");
  console.log("  HACKHUB AI EXECUTION WORKER — INTEGRITY & SECURITY SUITE ");
  console.log("==========================================================\n");

  // 1. SSRF Security
  await test("SSRF Validator: Blocks localhost and 127.0.0.1", async () => {
    const res1 = await validateUrl("http://localhost:3000/api");
    assert.strictEqual(res1.valid, false);

    const res2 = await validateUrl("http://127.0.0.1:8080");
    assert.strictEqual(res2.valid, false);
  });

  await test("SSRF Validator: Blocks cloud metadata IP (169.254.169.254)", async () => {
    const res = await validateUrl("http://169.254.169.254/latest/meta-data/");
    assert.strictEqual(res.valid, false);
  });

  await test("SSRF Validator: Blocks private subnets (10.0.0.1, 192.168.1.1, 172.20.0.1)", async () => {
    assert.strictEqual(isPrivateIp("10.0.0.1"), true);
    assert.strictEqual(isPrivateIp("192.168.1.5"), true);
    assert.strictEqual(isPrivateIp("172.25.0.1"), true);
    assert.strictEqual(isPrivateIp("8.8.8.8"), false);
  });

  await test("SSRF Validator: Allows valid public github repository URL", async () => {
    const res = await validateUrl("https://github.com/hackhub/sample-project");
    assert.strictEqual(res.valid, true);
  });

  // 2. Archive & Path Traversal (Zip Slip)
  await test("Archive Validator: Rejects directory traversal paths ('../', '..\\')", async () => {
    const targetDir = "/tmp/sandbox";
    const res1 = validateEntryPath("../../../etc/passwd", targetDir);
    assert.strictEqual(res1.safe, false);

    const res2 = validateEntryPath("sub/../../escape.js", targetDir);
    assert.strictEqual(res2.safe, false);

    const safeRes = validateEntryPath("src/components/App.tsx", targetDir);
    assert.strictEqual(safeRes.safe, true);
  });

  await test("Archive Validator: Enforces file count and decompression size bounds", async () => {
    const valid = validateArchiveStats([{ path: "a.js", size: 1000 }]);
    assert.strictEqual(valid.valid, true);

    const bomb = validateArchiveStats([{ path: "big.bin", size: 500 * 1024 * 1024 }]);
    assert.strictEqual(bomb.valid, false);
  });

  // 3. Environment Sanitization
  await test("Env Sanitizer: Strips sensitive host keys and preserves safe PATH", async () => {
    process.env.MONGODB_URI = "mongodb+srv://admin:pass@cluster.mongodb.net";
    process.env.JWT_SECRET = "super_secret_jwt_key";
    process.env.AWS_SECRET_ACCESS_KEY = "aws_secret";

    const clean = getSanitizedEnv({ PORT: 4500 });
    assert.strictEqual(clean.MONGODB_URI, undefined);
    assert.strictEqual(clean.JWT_SECRET, undefined);
    assert.strictEqual(clean.AWS_SECRET_ACCESS_KEY, undefined);
    assert.strictEqual(clean.PORT, "4500");
    assert.strictEqual(clean.CI, "true");
    assert.ok(clean.PATH);
  });

  // 4. Runtime Adapter Detection
  await test("Adapter Detection: Detects StaticHtmlAdapter on index.html fixture", async () => {
    const tmp = path.join(os.tmpdir(), `test_detect_${Date.now()}`);
    await fs.mkdir(tmp, { recursive: true });
    await fs.writeFile(path.join(tmp, "index.html"), "<h1>HackHub Test</h1>");

    const adapter = await detectAdapter(tmp);
    assert.ok(adapter);
    assert.strictEqual(adapter.name, "StaticHtmlAdapter");

    await fs.rm(tmp, { recursive: true });
  });

  await test("Adapter Detection: Detects NodeJsViteAdapter on vite package.json", async () => {
    const tmp = path.join(os.tmpdir(), `test_vite_${Date.now()}`);
    await fs.mkdir(tmp, { recursive: true });
    await fs.writeFile(
      path.join(tmp, "package.json"),
      JSON.stringify({
        name: "vite-app",
        devDependencies: { vite: "^5.0.0" },
      })
    );

    const adapter = await detectAdapter(tmp);
    assert.ok(adapter);
    assert.strictEqual(adapter.name, "NodeJsViteAdapter");

    await fs.rm(tmp, { recursive: true });
  });

  // 5. End-to-end Sandbox Execution on safe sample project
  await test("Sandbox Runner: Successfully executes static web project fixture", async () => {
    const sampleFiles = [
      {
        path: "index.html",
        content: "<!DOCTYPE html><html><body><h1>HackHub Prototype</h1></body></html>",
      },
    ];

    const report = await executeSandboxJob({
      jobId: `test_job_${Date.now()}`,
      sourceType: "files",
      files: sampleFiles,
      roundNumber: 2,
      _isolation: {
        mode: "local_dev_unisolated",
        isolated: false,
        canExecuteUntrustedCode: true,
        reason: "Controlled local static HTML unit test fixture (non-production).",
      },
    });

    assert.strictEqual(report.detectedRuntime.runtimeAdapter, "StaticHtmlAdapter");
    assert.strictEqual(report.testResult.status, "no_tests_found");
    assert.ok(report.durationMs > 0);
    assert.ok(report.evidence.integrity.sourceFingerprint.length > 0);

    // Honest sandbox semantics: if host Seatbelt blocks loopback (EPERM), report MUST be PARTIAL_SUCCESS / unverified_sandbox (never fake COMPLETED!)
    if (report.runtimeResult.healthCheckStatus === "unverified_sandbox" || report.runtimeResult.status === "sandbox_restricted") {
      assert.strictEqual(report.status, "PARTIAL_SUCCESS");
      console.log("    (note: host sandbox blocked loopback probe — verified honest PARTIAL_SUCCESS)");
    } else {
      assert.strictEqual(report.status, "COMPLETED");
      assert.strictEqual(report.runtimeResult.healthCheckStatus, "passed");
    }
  });

  console.log("\n----------------------------------------------------------");
  console.log(`  RESULTS: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
  console.log("----------------------------------------------------------\n");

  if (failed > 0) {
    process.exit(1);
  }
}

runAll();
