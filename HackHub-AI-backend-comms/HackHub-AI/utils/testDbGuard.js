// =============================================
//   HackHub AI — Test & Script Database Guard
// =============================================
// Prevents automated tests, verification scripts, and destructive
// utilities from accidentally connecting to or mutating production
// or the implicit default `test` database.
// Never logs URIs, passwords, tokens, or secrets.
// =============================================

const { extractDbNameFromUri } = require("../config/db");

const RESERVED_DB_NAMES = new Set(["admin", "local", "config"]);
const BLOCKED_PROD_OR_DEFAULT_PATTERN = /^(test|prod|production|hackhub[_-]?prod)$/i;
const PROD_SUBSTRING_PATTERN = /(^|[_-])prod(uction)?([_-]|$)/i;
const SAFE_NON_PROD_TOKEN_PATTERN = /(test|ci|sandbox|staging|qa|dev|local|verify|ephemeral)/i;

function isLoopbackMongoUri(uri) {
  if (!uri || typeof uri !== "string") return false;
  return /^mongodb:\/\/(?:[^@/]+@)?(127\.0\.0\.1|localhost)(:\d+)?(\/|\?|$)/i.test(uri.trim());
}

/**
 * Validates that a target URI + database name are strictly non-production and explicitly named.
 * @param {NodeJS.ProcessEnv} [env]
 * @param {object} [options]
 * @param {string} [options.purpose="test"] - "test" | "script" | "destructive"
 * @returns {{ uri: string, dbName: string, isLoopback: boolean }}
 */
function resolveSafeTestDbConfig(env = process.env, options = {}) {
  const { purpose = "test" } = options;
  const nodeEnv = String(env.NODE_ENV || "").trim().toLowerCase();

  if (nodeEnv === "production") {
    throw new Error(`DB Guard blocked ${purpose}: NODE_ENV is "production".`);
  }

  const explicitTestUri = String(env.TEST_MONGODB_URI || "").trim();
  const baseUri = explicitTestUri || String(env.MONGODB_URI || env.MONGO_URI || "").trim();
  if (!baseUri) {
    throw new Error(
      `DB Guard blocked ${purpose}: set TEST_MONGODB_URI (or MONGODB_URI with explicit non-prod TEST_MONGODB_DB_NAME).`
    );
  }

  const explicitDbName = String(env.TEST_MONGODB_DB_NAME || env.MONGODB_DB_NAME || "").trim();
  const uriDbName = extractDbNameFromUri(baseUri);

  if (explicitDbName && uriDbName && explicitDbName !== uriDbName && !explicitTestUri) {
    // Allow overriding a base URI's DB path ONLY via TEST_MONGODB_DB_NAME if base URI isn't prod
    if (!env.TEST_MONGODB_DB_NAME) {
      throw new Error(
        `DB Guard blocked ${purpose}: conflicting database names ("${explicitDbName}" vs "${uriDbName}").`
      );
    }
  }

  const dbName = explicitDbName || uriDbName;
  const isLoopback = isLoopbackMongoUri(baseUri);

  if (!dbName) {
    throw new Error(
      `DB Guard blocked ${purpose}: explicit database name required. Set TEST_MONGODB_DB_NAME (e.g. hackhub_ci_test) or include /<testDbName> in TEST_MONGODB_URI.`
    );
  }

  if (RESERVED_DB_NAMES.has(dbName.toLowerCase())) {
    throw new Error(`DB Guard blocked ${purpose}: reserved system database "${dbName}" is forbidden.`);
  }

  if (BLOCKED_PROD_OR_DEFAULT_PATTERN.test(dbName) || PROD_SUBSTRING_PATTERN.test(dbName)) {
    throw new Error(
      `DB Guard blocked ${purpose}: database "${dbName}" is protected (production or implicit default "test").`
    );
  }

  if (!SAFE_NON_PROD_TOKEN_PATTERN.test(dbName)) {
    throw new Error(
      `DB Guard blocked ${purpose}: database "${dbName}" must include a non-production marker (test, ci, sandbox, staging, qa, dev, local, verify, ephemeral).`
    );
  }

  // On remote/Atlas clusters, require explicit opt-in via TEST_MONGODB_URI or TEST_MONGODB_DB_NAME
  if (!isLoopback && !explicitTestUri && !String(env.TEST_MONGODB_DB_NAME || "").trim()) {
    throw new Error(
      `DB Guard blocked ${purpose}: remote cluster target requires explicit TEST_MONGODB_URI or TEST_MONGODB_DB_NAME so tests never touch a shared/production database.`
    );
  }

  return { uri: baseUri, dbName, isLoopback };
}

/**
 * Verifies an active Mongoose connection points to a safe non-production database.
 * Call before destructive operations like deleteMany / dropDatabase.
 * @param {import("mongoose").Connection} conn
 * @param {object} [options]
 */
function assertSafeNonProdConnection(conn, options = {}) {
  const { purpose = "mutation" } = options;
  const dbName = String(conn?.db?.databaseName || conn?.name || "").trim();
  if (!dbName) {
    throw new Error(`DB Guard blocked ${purpose}: connected database name is empty.`);
  }
  if (
    RESERVED_DB_NAMES.has(dbName.toLowerCase()) ||
    BLOCKED_PROD_OR_DEFAULT_PATTERN.test(dbName) ||
    PROD_SUBSTRING_PATTERN.test(dbName)
  ) {
    throw new Error(
      `DB Guard blocked ${purpose}: active database "${dbName}" is protected (production or default "test").`
    );
  }
  if (!SAFE_NON_PROD_TOKEN_PATTERN.test(dbName)) {
    throw new Error(
      `DB Guard blocked ${purpose}: active database "${dbName}" lacks a non-production marker.`
    );
  }
  return dbName;
}

/**
 * Connects Mongoose strictly to a validated isolated non-production database.
 * @param {import("mongoose")} mongoose
 * @param {object} [options]
 * @returns {Promise<{ host: string, dbName: string }>}
 */
async function connectSafeTestDB(mongoose, options = {}) {
  const { purpose = "test", mongooseOptions = {}, env = process.env } = options;
  const { uri, dbName } = resolveSafeTestDbConfig(env, { purpose });
  const conn = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10000,
    ...mongooseOptions,
    dbName,
  });
  const activeDb = assertSafeNonProdConnection(conn.connection, { purpose });
  return { host: conn.connection.host, dbName: activeDb };
}

/**
 * Extra gate for destructive scripts (e.g. resetDatabase.js).
 * Requires safe non-prod DB AND, when executing, explicit CLI confirmation + env opt-in.
 */
function assertDestructiveScriptAllowed({
  argv = process.argv.slice(2),
  env = process.env,
  expectedConfirm = "RESET_HACKHUB_DATA",
  scriptName = "destructive script",
} = {}) {
  const isExecute = argv.includes("--execute");
  const confirmArg = argv.find((a) => a.startsWith("--confirm="));
  const confirmValue = confirmArg ? confirmArg.split("=").slice(1).join("=") : "";

  const config = resolveSafeTestDbConfig(env, { purpose: scriptName });

  if (isExecute) {
    if (confirmValue !== expectedConfirm) {
      throw new Error(
        `ABORTED ${scriptName}: missing or invalid --confirm=${expectedConfirm}.`
      );
    }
    if (String(env.ALLOW_DESTRUCTIVE_DB_SCRIPT || "").toLowerCase() !== "true") {
      throw new Error(
        `ABORTED ${scriptName}: set ALLOW_DESTRUCTIVE_DB_SCRIPT=true explicitly to permit destructive execution on non-production database "${config.dbName}".`
      );
    }
  }

  return { ...config, isExecute };
}

module.exports = {
  resolveSafeTestDbConfig,
  assertSafeNonProdConnection,
  connectSafeTestDB,
  assertDestructiveScriptAllowed,
  isLoopbackMongoUri,
};
