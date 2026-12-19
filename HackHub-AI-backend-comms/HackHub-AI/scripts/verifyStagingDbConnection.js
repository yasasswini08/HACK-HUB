// =============================================
//   HackHub AI — Safe Staging MongoDB Connectivity Check
// =============================================
// Read-only verification script for `hackhub_staging` + `hackhub_staging_user`.
//   - Explicitly loads `.env.staging` only (never falls back to `.env` or `test`)
//   - Reuses `config/db.js` `resolveDbConfig()` validation
//   - Disables Mongoose `autoIndex` and `autoCreate` (zero writes / migrations / seeds)
//   - Never prints credentials, passwords, or full MongoDB URIs
// =============================================

const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const { resolveDbConfig } = require("../config/db");

const EXPECTED_DB = "hackhub_staging";
const EXPECTED_USER = "hackhub_staging_user";
const DEFAULT_ENV_FILE = path.resolve(__dirname, "..", ".env.staging");

function redactMongoUri(text) {
  return String(text || "").replace(/mongodb(\+srv)?:\/\/[^\s"'`]+/gi, "mongodb$1://<REDACTED>");
}

function extractUriUsername(uri) {
  if (!uri || typeof uri !== "string") return "";
  try {
    const parsed = new URL(uri.trim());
    return decodeURIComponent(parsed.username || "").trim();
  } catch (_) {
    const match = uri.trim().match(/^mongodb(?:\+srv)?:\/\/([^:@/?#]+)(?::[^@/?#]*)?@/i);
    if (!match || !match[1]) return "";
    try {
      return decodeURIComponent(match[1]).trim();
    } catch (__) {
      return match[1].trim();
    }
  }
}

async function main() {
  const envFile = process.env.STAGING_ENV_FILE
    ? path.resolve(process.env.STAGING_ENV_FILE)
    : DEFAULT_ENV_FILE;

  if (!fs.existsSync(envFile)) {
    console.error(`FAIL: Staging env file not found at ${envFile}`);
    console.error("Create it from the prepared template and replace placeholders locally.");
    process.exit(1);
  }

  // Clear inherited MongoDB variables so stale shell values cannot override `.env.staging`
  delete process.env.MONGODB_URI;
  delete process.env.MONGODB_DB_NAME;
  delete process.env.NODE_ENV;

  const loaded = dotenv.config({ path: envFile, override: true });
  if (loaded.error) {
    console.error(`FAIL: Could not load staging env file (${loaded.error.message})`);
    process.exit(1);
  }

  const rawUri = String(process.env.MONGODB_URI || "").trim();
  if (!rawUri || rawUri.includes("<URL_ENCODED_PASSWORD>") || rawUri.includes("<YOUR_ATLAS_CLUSTER_HOST>")) {
    console.error("FAIL: .env.staging still contains placeholder values in MONGODB_URI.");
    console.error("Replace <URL_ENCODED_PASSWORD> and <YOUR_ATLAS_CLUSTER_HOST> locally before running this test.");
    process.exit(1);
  }

  const { uri, dbName, nodeEnv } = resolveDbConfig(process.env);
  if (dbName !== EXPECTED_DB) {
    throw new Error(`Refusing to connect: expected database "${EXPECTED_DB}", resolved "${dbName}".`);
  }

  const username = extractUriUsername(uri);
  if (username !== EXPECTED_USER) {
    throw new Error(
      `Refusing to connect: expected MongoDB username "${EXPECTED_USER}", got "${username || "<missing>"}".`
    );
  }

  const timeoutMs = Math.max(1000, Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS) || 10000);

  try {
    await mongoose.connect(uri, {
      dbName: EXPECTED_DB,
      serverSelectionTimeoutMS: timeoutMs,
      autoIndex: false,
      autoCreate: false,
    });

    const activeDb = mongoose.connection.db;
    const activeDbName = activeDb?.databaseName || mongoose.connection.name;
    if (activeDbName !== EXPECTED_DB) {
      throw new Error(`Connected database mismatch: expected "${EXPECTED_DB}", got "${activeDbName}".`);
    }

    const pingResult = await activeDb.command({ ping: 1 });
    const collections = await activeDb.listCollections({}, { nameOnly: true }).toArray();

    let authUsers = [];
    let authRoles = [];
    try {
      const status = await activeDb.command({ connectionStatus: 1 });
      authUsers = (status.authInfo?.authenticatedUsers || []).map((u) => ({
        user: u.user,
        db: u.db,
      }));
      authRoles = (status.authInfo?.authenticatedUserRoles || []).map((r) => ({
        role: r.role,
        db: r.db,
      }));
    } catch (_) {
      // Non-fatal if role lacks connectionStatus privilege
    }

    const hasOverprivilegedRole = authRoles.some((r) =>
      /^(atlasAdmin|root|readWriteAnyDatabase|dbAdminAnyDatabase|clusterAdmin)$/i.test(r.role)
    );

    console.log("STAGING_DB_CHECK_RESULT:");
    console.log(JSON.stringify({
      ok: pingResult?.ok === 1 && activeDbName === EXPECTED_DB,
      nodeEnv,
      expectedDb: EXPECTED_DB,
      connectedDb: activeDbName,
      expectedUserMatched: username === EXPECTED_USER,
      pingOk: pingResult?.ok === 1,
      collectionsCount: collections.length,
      authenticatedUsers: authUsers,
      authenticatedRoles: authRoles,
      overprivilegedRoleDetected: hasOverprivilegedRole,
      autoIndex: false,
      autoCreate: false,
      writesPerformed: 0,
    }, null, 2));

    if (pingResult?.ok !== 1) {
      process.exitCode = 1;
    }
    if (hasOverprivilegedRole) {
      console.warn("WARNING: Authenticated user holds an overly broad role; scope it to hackhub_staging only.");
    }
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

main().catch((err) => {
  console.error(`FAIL: ${redactMongoUri(err?.message || err)}`);
  process.exit(1);
});
