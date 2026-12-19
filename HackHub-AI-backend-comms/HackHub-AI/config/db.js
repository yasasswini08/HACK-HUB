// =============================================
//         HackHub AI — Database Connection
// =============================================
// Centralized MongoDB connection module enforcing:
//   - Explicit database name (never implicit `test` in prod)
//   - Fail-closed startup on missing/unsafe config
//   - Duplicate connection prevention
//   - Credential-safe logging (host + dbName only)
// =============================================

const mongoose = require("mongoose");
const { isHardenedEnv } = require("./env");

const RESERVED_DB_NAMES = new Set(["admin", "local", "config"]);
const PROD_DB_PATTERN = /^(hackhub[_-]?prod|prod|production)$/i;

let inFlightConnectPromise = null;

/**
 * Extracts the database name path segment from a MongoDB URI without exposing credentials.
 * @param {string} uri
 * @returns {string}
 */
function extractDbNameFromUri(uri) {
  if (!uri || typeof uri !== "string") return "";
  const match = uri.trim().match(/^mongodb(?:\+srv)?:\/\/[^/]+\/([^?#]*)/i);
  if (!match || !match[1]) return "";
  try {
    return decodeURIComponent(match[1]).trim();
  } catch (_) {
    return match[1].trim();
  }
}

/**
 * Resolves and validates MongoDB URI + explicit database name for the current NODE_ENV.
 * Never logs or returns secrets inside error messages.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ uri: string, dbName: string, nodeEnv: string }}
 */
function resolveDbConfig(env = process.env) {
  const uri = String(env.MONGODB_URI || "").trim();
  if (!uri) {
    throw new Error("MONGODB_URI is required to connect to MongoDB.");
  }

  const nodeEnv = String(env.NODE_ENV || "development").trim().toLowerCase();
  const explicitEnvDb = String(env.MONGODB_DB_NAME || "").trim();
  const uriDb = extractDbNameFromUri(uri);

  if (explicitEnvDb && uriDb && explicitEnvDb !== uriDb) {
    throw new Error(
      `Conflicting MongoDB database configuration: MONGODB_DB_NAME ("${explicitEnvDb}") does not match URI path ("${uriDb}").`
    );
  }

  const dbName = explicitEnvDb || uriDb;

  if (!dbName) {
    if (isHardenedEnv({ NODE_ENV: nodeEnv })) {
      throw new Error(
        `Startup aborted (${nodeEnv}): explicit MongoDB database name is required (set MONGODB_DB_NAME or include /<dbName> in MONGODB_URI).`
      );
    }
    throw new Error(
      `Explicit MongoDB database name is required for NODE_ENV="${nodeEnv}" (set MONGODB_DB_NAME or include /<dbName> in MONGODB_URI).`
    );
  }

  if (RESERVED_DB_NAMES.has(dbName.toLowerCase())) {
    throw new Error(`Refusing to connect to reserved MongoDB system database "${dbName}".`);
  }

  const allowProductionTestDb =
    nodeEnv === "production" &&
    explicitEnvDb === "test" &&
    String(env.ALLOW_PRODUCTION_TEST_DB_NAME || "").trim().toLowerCase() === "true";

  if (isHardenedEnv({ NODE_ENV: nodeEnv }) && dbName.toLowerCase() === "test" && !allowProductionTestDb) {
    throw new Error(
      `Startup aborted (${nodeEnv}): refusing to connect to implicit/default MongoDB database "test".`
    );
  }

  if (
    nodeEnv === "test" &&
    (dbName.toLowerCase() === "test" || PROD_DB_PATTERN.test(dbName) || /[_-]prod(uction)?([_-]|$)/i.test(dbName))
  ) {
    throw new Error(
      `Refusing to run in NODE_ENV="test" against production or default database "${dbName}".`
    );
  }

  return { uri, dbName, nodeEnv };
}

/**
 * Establishes a single shared Mongoose connection.
 * Safe to invoke concurrently: reuses an active or in-flight connection promise.
 * @param {object} [options]
 * @param {boolean} [options.exitOnError=false]
 * @returns {Promise<typeof mongoose.connection>}
 */
const connectDB = async (options = {}) => {
  const { exitOnError = false } = options;

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }
  if (inFlightConnectPromise) {
    return inFlightConnectPromise;
  }

  inFlightConnectPromise = (async () => {
    try {
      const { uri, dbName, nodeEnv } = resolveDbConfig(process.env);
      const timeoutMs = Math.max(1000, Number(process.env.MONGODB_SERVER_SELECTION_TIMEOUT_MS) || 10000);

      const conn = await mongoose.connect(uri, {
        dbName,
        serverSelectionTimeoutMS: timeoutMs,
        autoIndex: !isHardenedEnv({ NODE_ENV: nodeEnv }),
      });

      const activeDbName = conn.connection?.db?.databaseName || conn.connection?.name || dbName;
      if (activeDbName !== dbName) {
        await mongoose.disconnect().catch(() => {});
        throw new Error(
          `Connected database mismatch: expected "${dbName}", got "${activeDbName}".`
        );
      }

      console.log(`✅ MongoDB Connected: host=${conn.connection.host} db=${activeDbName}`);
      return conn.connection;
    } catch (error) {
      // Mask any accidental URI/credential text if driver includes it in message
      const safeMessage = String(error?.message || "MongoDB connection failed").replace(
        /mongodb(\+srv)?:\/\/[^\s]+/gi,
        "mongodb$1://<REDACTED>"
      );
      console.error(`❌ MongoDB Connection Error: ${safeMessage}`);
      if (exitOnError) {
        process.exit(1);
      }
      throw new Error(safeMessage);
    } finally {
      inFlightConnectPromise = null;
    }
  })();

  return inFlightConnectPromise;
};

connectDB.resolveDbConfig = resolveDbConfig;
connectDB.extractDbNameFromUri = extractDbNameFromUri;

module.exports = connectDB;
