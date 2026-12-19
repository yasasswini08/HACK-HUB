// =========================================================================
//   HACKHUB AI — PHASE 10 MONGODB HARDENING & SECRET SAFETY REGRESSIONS
// =========================================================================
const assert = require("assert");
const crypto = require("crypto");
const path = require("path");
const { execFileSync } = require("child_process");
const mongoose = require("mongoose");

const connectDB = require("../config/db");
const { assertSafeStagingConfig } = require("../config/env");
const { resolveDbConfig, extractDbNameFromUri } = connectDB;
const {
  resolveSafeTestDbConfig,
  assertSafeNonProdConnection,
  assertDestructiveScriptAllowed,
} = require("../utils/testDbGuard");
const { app, startServer } = require("../server");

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

async function main() {
  console.log("=== PHASE 10 MONGODB HARDENING & SECRET SAFETY TESTS ===");

  await runTest("1. extractDbNameFromUri parses srv and standard URIs without exposing credentials", () => {
    assert.strictEqual(extractDbNameFromUri("mongodb+srv://u:p@cluster.example.net/?retryWrites=true"), "");
    assert.strictEqual(extractDbNameFromUri("mongodb+srv://u:p@cluster.example.net/hackhub_prod?retryWrites=true"), "hackhub_prod");
    assert.strictEqual(extractDbNameFromUri("mongodb://127.0.0.1:27017/hackhub_dev"), "hackhub_dev");
    assert.strictEqual(extractDbNameFromUri("mongodb://127.0.0.1:27017"), "");
  });

  await runTest("2. resolveDbConfig enforces explicit DB name and blocks 'test' in production", () => {
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "production" }),
      /MONGODB_URI is required/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "production", MONGODB_URI: "mongodb+srv://u:p@c.example.net/" }),
      /explicit MongoDB database name is required/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "production", MONGODB_URI: "mongodb+srv://u:p@c.example.net/test" }),
      /refusing to connect.*test/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "production", MONGODB_URI: "mongodb+srv://u:p@c.example.net/", MONGODB_DB_NAME: "test" }),
      /refusing to connect.*test/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "production", MONGODB_URI: "mongodb+srv://u:p@c.example.net/hackhub_prod", MONGODB_DB_NAME: "admin" }),
      /Conflicting|reserved/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "development", MONGODB_URI: "mongodb+srv://u:p@c.example.net/" }),
      /Explicit MongoDB database name is required/i
    );
    assert.throws(
      () => resolveDbConfig({ NODE_ENV: "test", MONGODB_URI: "mongodb+srv://u:p@c.example.net/hackhub_prod" }),
      /Refusing to run in NODE_ENV="test"/i
    );
    const prodCfg = resolveDbConfig({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://u:p@c.example.net/?retryWrites=true",
      MONGODB_DB_NAME: "hackhub_prod",
    });
    assert.strictEqual(prodCfg.dbName, "hackhub_prod");
    const devCfg = resolveDbConfig({
      NODE_ENV: "development",
      MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_dev",
    });
    assert.strictEqual(devCfg.dbName, "hackhub_dev");
  });

  await runTest("2b. resolveDbConfig allows production 'test' only with explicit dual opt-in and always blocks staging", () => {
    // Missing MONGODB_DB_NAME=test (URI path alone is insufficient)
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "production",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Startup aborted \(production\): refusing to connect.*test/i
    );
    // Missing or false ALLOW_PRODUCTION_TEST_DB_NAME
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "production",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "false",
        }),
      /Startup aborted \(production\): refusing to connect.*test/i
    );
    // Case-mismatched MONGODB_DB_NAME=TEST must stay blocked
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "production",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
          MONGODB_DB_NAME: "TEST",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Startup aborted \(production\): refusing to connect.*test/i
    );
    // Opt-in flag must not bypass empty, conflicting, or reserved DB checks
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "production",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /explicit MongoDB database name is required/i
    );
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "production",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/other_db",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Conflicting MongoDB database configuration/i
    );
    for (const reserved of ["admin", "local", "config"]) {
      assert.throws(
        () =>
          resolveDbConfig({
            NODE_ENV: "production",
            MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
            MONGODB_DB_NAME: reserved,
            ALLOW_PRODUCTION_TEST_DB_NAME: "true",
          }),
        /reserved MongoDB system database/i
      );
    }
    // Explicit dual opt-in succeeds in production (with or without matching /test URI path)
    const allowedNoPath = resolveDbConfig({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://u:p@c.example.net/?retryWrites=true",
      MONGODB_DB_NAME: "test",
      ALLOW_PRODUCTION_TEST_DB_NAME: "true",
    });
    assert.strictEqual(allowedNoPath.dbName, "test");
    assert.strictEqual(allowedNoPath.nodeEnv, "production");

    const allowedWithPath = resolveDbConfig({
      NODE_ENV: "production",
      MONGODB_URI: "mongodb+srv://u:p@c.example.net/test?retryWrites=true",
      MONGODB_DB_NAME: "test",
      ALLOW_PRODUCTION_TEST_DB_NAME: "true",
    });
    assert.strictEqual(allowedWithPath.dbName, "test");
    assert.strictEqual(allowedWithPath.nodeEnv, "production");

    // Staging MUST always reject 'test' even when both opt-in env vars are set
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "staging",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Startup aborted \(staging\): refusing to connect.*test/i
    );
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "staging",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/test",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Startup aborted \(staging\): refusing to connect.*test/i
    );
    assert.throws(
      () =>
        assertSafeStagingConfig({
          NODE_ENV: "staging",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Refusing to run staging against database "test"/i
    );
    // NODE_ENV=test MUST still reject 'test' even when both opt-in env vars are set
    assert.throws(
      () =>
        resolveDbConfig({
          NODE_ENV: "test",
          MONGODB_URI: "mongodb+srv://u:p@c.example.net/",
          MONGODB_DB_NAME: "test",
          ALLOW_PRODUCTION_TEST_DB_NAME: "true",
        }),
      /Refusing to run in NODE_ENV="test"/i
    );
  });

  await runTest("3. connectDB deduplicates concurrent init calls and masks credentials on failure", async () => {
    const origConnect = mongoose.connect;
    const origUri = process.env.MONGODB_URI;
    const origDb = process.env.MONGODB_DB_NAME;
    const origEnv = process.env.NODE_ENV;
    let calls = 0;
    try {
      process.env.NODE_ENV = "development";
      process.env.MONGODB_URI = "mongodb+srv://fakeuser:supersecretpass@c.example.net/hackhub_dev";
      delete process.env.MONGODB_DB_NAME;

      mongoose.connect = async (_uri, opts) => {
        calls++;
        await new Promise((r) => setTimeout(r, 25));
        return { connection: { host: "mock-host", name: opts.dbName, db: { databaseName: opts.dbName } } };
      };
      const [c1, c2, c3] = await Promise.all([connectDB(), connectDB(), connectDB()]);
      assert.strictEqual(calls, 1, `Expected single mongoose.connect call, got ${calls}`);
      assert.strictEqual(c1.name, "hackhub_dev");
      assert.strictEqual(c2.name, "hackhub_dev");
      assert.strictEqual(c3.name, "hackhub_dev");

      // Failure masking
      mongoose.connect = async () => {
        throw new Error("Failed mongodb+srv://fakeuser:supersecretpass@c.example.net/hackhub_dev timeout");
      };
      let caught = "";
      try {
        await connectDB();
      } catch (e) {
        caught = e.message;
      }
      assert.ok(!caught.includes("supersecretpass"), "URI password must be redacted in errors");
      assert.ok(caught.includes("<REDACTED>"));
    } finally {
      mongoose.connect = origConnect;
      if (origUri === undefined) delete process.env.MONGODB_URI; else process.env.MONGODB_URI = origUri;
      if (origDb === undefined) delete process.env.MONGODB_DB_NAME; else process.env.MONGODB_DB_NAME = origDb;
      if (origEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = origEnv;
    }
  });

  await runTest("4. startServer fails closed BEFORE calling app.listen when MongoDB is unavailable", async () => {
    const origListen = app.listen;
    let listenCalled = false;
    app.listen = () => {
      listenCalled = true;
      throw new Error("app.listen must not be called when DB fails");
    };
    try {
      await assert.rejects(
        () => startServer({
          connect: async () => { throw new Error("MongoDB unavailable"); },
        }),
        /MongoDB unavailable/
      );
      assert.strictEqual(listenCalled, false);
    } finally {
      app.listen = origListen;
    }
  });

  await runTest("5. testDbGuard blocks prod, default 'test', bare remote Atlas URIs, and unnamed DBs", () => {
    assert.throws(
      () => resolveSafeTestDbConfig({ NODE_ENV: "production", TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_test" }),
      /production/i
    );
    assert.throws(
      () => resolveSafeTestDbConfig({ MONGODB_URI: "mongodb+srv://u:p@c.mongodb.net/" }),
      /explicit database name/i
    );
    assert.throws(
      () => resolveSafeTestDbConfig({ MONGODB_URI: "mongodb+srv://u:p@c.mongodb.net/test" }),
      /protected/i
    );
    assert.throws(
      () => resolveSafeTestDbConfig({ MONGODB_URI: "mongodb+srv://u:p@c.mongodb.net/hackhub_prod" }),
      /protected/i
    );
    assert.throws(
      () => resolveSafeTestDbConfig({ MONGODB_URI: "mongodb+srv://u:p@c.mongodb.net/hackhub_ci_test" }),
      /remote cluster target requires explicit/i
    );
    assert.throws(
      () => resolveSafeTestDbConfig({ TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/analytics" }),
      /non-production marker/i
    );

    const okRemote = resolveSafeTestDbConfig({
      MONGODB_URI: "mongodb+srv://u:p@c.mongodb.net/",
      TEST_MONGODB_DB_NAME: "hackhub_ci_test",
    });
    assert.strictEqual(okRemote.dbName, "hackhub_ci_test");

    const okLocal = resolveSafeTestDbConfig({
      MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_test",
    });
    assert.strictEqual(okLocal.dbName, "hackhub_test");
    assert.strictEqual(okLocal.isLoopback, true);

    assert.throws(() => assertSafeNonProdConnection({ name: "test" }), /protected/i);
    assert.throws(() => assertSafeNonProdConnection({ name: "hackhub_prod" }), /protected/i);
    assert.strictEqual(assertSafeNonProdConnection({ name: "hackhub_ci_test" }), "hackhub_ci_test");
  });

  await runTest("6. assertDestructiveScriptAllowed & resetDatabase.js refuse unsafe targets", () => {
    assert.throws(
      () => assertDestructiveScriptAllowed({
        argv: ["--execute", "--confirm=WRONG"],
        env: { TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_ci_test", ALLOW_DESTRUCTIVE_DB_SCRIPT: "true" },
      }),
      /confirm/i
    );
    assert.throws(
      () => assertDestructiveScriptAllowed({
        argv: ["--execute", "--confirm=RESET_HACKHUB_DATA"],
        env: { TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_ci_test" },
      }),
      /ALLOW_DESTRUCTIVE_DB_SCRIPT/i
    );
    assert.throws(
      () => assertDestructiveScriptAllowed({
        argv: ["--execute", "--confirm=RESET_HACKHUB_DATA"],
        env: { TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_prod", ALLOW_DESTRUCTIVE_DB_SCRIPT: "true" },
      }),
      /protected/i
    );
    const allowed = assertDestructiveScriptAllowed({
      argv: ["--execute", "--confirm=RESET_HACKHUB_DATA"],
      env: { TEST_MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_ci_test", ALLOW_DESTRUCTIVE_DB_SCRIPT: "true" },
    });
    assert.strictEqual(allowed.isExecute, true);
    assert.strictEqual(allowed.dbName, "hackhub_ci_test");

    // Verify real scripts/resetDatabase.js aborts BEFORE connecting when targeting hackhub_prod
    const scriptPath = path.resolve(__dirname, "../scripts/resetDatabase.js");
    let failedExit = false;
    try {
      execFileSync(process.execPath, [scriptPath, "--dry-run"], {
        env: {
          ...process.env,
          MONGODB_URI: "mongodb://127.0.0.1:27017/hackhub_prod",
          MONGODB_DB_NAME: "hackhub_prod",
          TEST_MONGODB_DB_NAME: "",
        },
        stdio: "pipe",
      });
    } catch (e) {
      failedExit = e.status !== 0;
    }
    assert.strictEqual(failedExit, true, "resetDatabase.js must abort with non-zero exit on hackhub_prod");
  });

  await runTest("7. Synthetic Razorpay webhook HMAC accepts valid signature and rejects tampered payload/sig", () => {
    const secret = crypto.randomBytes(24).toString("hex");
    const payload = JSON.stringify({ event: "payment.captured", id: "evt_p10_synthetic" });
    const goodSig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
    const verify = (body, sig) => {
      const exp = crypto.createHmac("sha256", secret).update(body).digest("hex");
      const a = Buffer.from(exp, "utf8");
      const b = Buffer.from(sig, "utf8");
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    };
    assert.strictEqual(verify(payload, goodSig), true);
    assert.strictEqual(verify(payload.replace("evt_p10_synthetic", "evt_tampered"), goodSig), false);
    assert.strictEqual(verify(payload, "0".repeat(goodSig.length)), false);
  });

  console.log(`\nPhase 10 Hardening Regressions: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
