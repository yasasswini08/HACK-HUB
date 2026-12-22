// =============================================
//   HackHub AI — Tigris S3-Compatible Storage
// =============================================
// Private object storage service backed by Tigris via
// AWS SDK for JavaScript v3 (@aws-sdk/client-s3).
//
// Security invariants:
//   - Private bucket only (never sets public ACLs)
//   - No presigned URLs exposed
//   - Never logs or leaks credentials, endpoints, or keys
//   - Validates object keys & refuses broad prefix deletes
//   - Compatible with AWS SDK v3 >= 3.729 on S3-compatible
//     stores via requestChecksumCalculation/responseChecksumValidation
// =============================================

const { Readable } = require("stream");
const { isHardenedEnv } = require("../config/env");

const REQUIRED_TIGRIS_ENV_KEYS = [
  "TIGRIS_BUCKET",
  "TIGRIS_ENDPOINT",
  "TIGRIS_REGION",
  "TIGRIS_ACCESS_KEY_ID",
  "TIGRIS_SECRET_ACCESS_KEY",
];

const DEFAULT_MAX_READ_BYTES = 25 * 1024 * 1024; // Safety guard when buffering objects in memory

function getMissingTigrisKeys(env = process.env) {
  return REQUIRED_TIGRIS_ENV_KEYS.filter((k) => !String(env[k] || "").trim());
}

function getStorageMode(env = process.env) {
  const explicit = String(env.STORAGE_PROVIDER || "").trim().toLowerCase();
  const missing = getMissingTigrisKeys(env);
  const hasAnyTigris = missing.length < REQUIRED_TIGRIS_ENV_KEYS.length;

  if (explicit === "tigris") {
    return "tigris";
  }
  if (explicit === "local") {
    return "local";
  }
  if (missing.length === 0) {
    return "tigris";
  }
  if (hasAnyTigris) {
    // Partially configured Tigris should fail closed rather than silently writing to disk
    return "tigris";
  }
  return isHardenedEnv(env) ? "tigris" : "local";
}

function isTigrisEnabled(env = process.env) {
  return getStorageMode(env) === "tigris";
}

function getTigrisConfig(env = process.env) {
  const missing = getMissingTigrisKeys(env);
  if (missing.length > 0) {
    const err = new Error(
      `Object storage is not fully configured (missing: ${missing.join(", ")}).`
    );
    err.statusCode = 503;
    err.code = "STORAGE_NOT_CONFIGURED";
    throw err;
  }

  const endpoint = String(env.TIGRIS_ENDPOINT || "").trim();
  let parsedEndpoint;
  try {
    parsedEndpoint = new URL(endpoint);
    if (parsedEndpoint.protocol !== "https:" && parsedEndpoint.protocol !== "http:") {
      throw new Error("Unsupported protocol");
    }
  } catch (_) {
    const err = new Error("Object storage endpoint URL is invalid.");
    err.statusCode = 503;
    err.code = "STORAGE_INVALID_ENDPOINT";
    throw err;
  }

  return {
    bucket: String(env.TIGRIS_BUCKET || "").trim(),
    endpoint: endpoint.replace(/\/+$/, ""),
    region: String(env.TIGRIS_REGION || "auto").trim() || "auto",
    accessKeyId: String(env.TIGRIS_ACCESS_KEY_ID || "").trim(),
    secretAccessKey: String(env.TIGRIS_SECRET_ACCESS_KEY || "").trim(),
    forcePathStyle: String(env.TIGRIS_FORCE_PATH_STYLE || "false").trim().toLowerCase() === "true",
  };
}

function assertSafeObjectKey(key) {
  const str = String(key || "").trim();
  if (!str || str.length > 512) {
    const err = new Error("Invalid storage object key.");
    err.statusCode = 400;
    throw err;
  }
  if (str.startsWith("/") || str.includes("\\") || str.includes("\0") || str.includes("..")) {
    const err = new Error("Unsafe storage object key rejected.");
    err.statusCode = 400;
    throw err;
  }
  if (!/^hackathons\/[a-zA-Z0-9_-]+\/teams\/[a-zA-Z0-9_-]+\/(presentations|supporting|mentor|previews)\/.+$/.test(str)) {
    const err = new Error("Storage object key violates namespace policy.");
    err.statusCode = 400;
    throw err;
  }
  return str;
}

function assertSafePrefix(prefix) {
  const str = String(prefix || "").trim();
  if (!str || str.startsWith("/") || str.includes("\\") || str.includes("\0") || str.includes("..")) {
    const err = new Error("Unsafe storage prefix rejected.");
    err.statusCode = 400;
    throw err;
  }
  // Require scoped prefix under a specific hackathon + team + previews directory
  if (!/^hackathons\/[a-zA-Z0-9_-]+\/teams\/[a-zA-Z0-9_-]+\/previews\/[a-zA-Z0-9_-]+_v\d+\/$/.test(str)) {
    const err = new Error("Storage prefix violates deletion scope policy.");
    err.statusCode = 400;
    throw err;
  }
  return str;
}

function sanitizeStorageError(err, fallbackMsg = "Object storage operation failed.") {
  const rawCode = String(err?.name || err?.Code || err?.code || "").trim();
  const httpStatus = Number(err?.$metadata?.httpStatusCode || err?.statusCode || 0);

  if (
    rawCode === "NoSuchKey" ||
    rawCode === "NotFound" ||
    httpStatus === 404
  ) {
    const mapped = new Error("Stored file content could not be located.");
    mapped.statusCode = 404;
    mapped.code = "OBJECT_NOT_FOUND";
    return mapped;
  }

  if (
    rawCode === "AccessDenied" ||
    rawCode === "InvalidAccessKeyId" ||
    rawCode === "SignatureDoesNotMatch" ||
    httpStatus === 401 ||
    httpStatus === 403
  ) {
    const mapped = new Error("Object storage authorization error. Please contact an administrator.");
    mapped.statusCode = 502;
    mapped.code = "STORAGE_AUTH_ERROR";
    return mapped;
  }

  if (
    rawCode === "TimeoutError" ||
    rawCode === "RequestTimeout" ||
    rawCode === "AbortError" ||
    rawCode === "ETIMEDOUT" ||
    rawCode === "ECONNABORTED"
  ) {
    const mapped = new Error("Object storage request timed out. Please try again.");
    mapped.statusCode = 504;
    mapped.code = "STORAGE_TIMEOUT";
    return mapped;
  }

  if (err?.code === "STORAGE_NOT_CONFIGURED" || err?.code === "STORAGE_INVALID_ENDPOINT") {
    return err;
  }

  if (err?.statusCode === 400 || err?.statusCode === 413) {
    return err;
  }

  // Strip any accidental URLs/credentials from unexpected SDK error text
  const mapped = new Error(fallbackMsg);
  mapped.statusCode = httpStatus >= 500 ? 502 : 502;
  mapped.code = rawCode || "STORAGE_ERROR";
  return mapped;
}

function isNotFoundError(err) {
  const rawCode = String(err?.name || err?.Code || err?.code || "").trim();
  const httpStatus = Number(err?.$metadata?.httpStatusCode || err?.statusCode || 0);
  return rawCode === "NoSuchKey" || rawCode === "NotFound" || rawCode === "OBJECT_NOT_FOUND" || httpStatus === 404;
}

function toNodeReadable(body) {
  if (!body) return null;
  if (typeof body.pipe === "function") {
    return body;
  }
  if (typeof body.transformToWebStream === "function") {
    return Readable.fromWeb(body.transformToWebStream());
  }
  if (typeof body.getReader === "function") {
    return Readable.fromWeb(body);
  }
  if (Buffer.isBuffer(body) || body instanceof Uint8Array || typeof body === "string") {
    return Readable.from([Buffer.from(body)]);
  }
  return null;
}

async function readBodyToBuffer(body, maxBytes = DEFAULT_MAX_READ_BYTES) {
  if (!body) return Buffer.alloc(0);
  if (Buffer.isBuffer(body)) {
    if (body.length > maxBytes) {
      const err = new Error("Stored object exceeds maximum allowed read size.");
      err.statusCode = 413;
      throw err;
    }
    return body;
  }

  const stream = toNodeReadable(body);
  if (!stream) {
    if (typeof body.transformToByteArray === "function") {
      const arr = await body.transformToByteArray();
      if (arr.byteLength > maxBytes) {
        const err = new Error("Stored object exceeds maximum allowed read size.");
        err.statusCode = 413;
        throw err;
      }
      return Buffer.from(arr);
    }
    throw new Error("Unsupported storage response body type.");
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      if (typeof stream.destroy === "function") stream.destroy();
      const err = new Error("Stored object exceeds maximum allowed read size.");
      err.statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

function createObjectStorageService({ client: injectedClient = null, sdk = null, env = process.env } = {}) {
  let cachedClient = injectedClient;
  let cachedConfigKey = "";
  let cachedSdk = sdk;

  function loadSdk() {
    if (cachedSdk) return cachedSdk;
    cachedSdk = require("@aws-sdk/client-s3");
    return cachedSdk;
  }

  function getClientAndBucket(bucketOverride = null) {
    if (injectedClient) {
      const bucket = bucketOverride || String(env.TIGRIS_BUCKET || "test-bucket").trim();
      const region = String(env.TIGRIS_REGION || "auto").trim() || "auto";
      return { client: injectedClient, bucket, region };
    }

    const cfg = getTigrisConfig(env);
    const configKey = `${cfg.endpoint}|${cfg.region}|${cfg.bucket}|${cfg.forcePathStyle}`;
    if (!cachedClient || cachedConfigKey !== configKey) {
      const { S3Client } = loadSdk();
      cachedClient = new S3Client({
        endpoint: cfg.endpoint,
        region: cfg.region,
        forcePathStyle: cfg.forcePathStyle,
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
        // Ensure compatibility with S3-compatible stores (Tigris) on @aws-sdk/client-s3 >= 3.729
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
      });
      cachedConfigKey = configKey;
    }
    return {
      client: cachedClient,
      bucket: bucketOverride || cfg.bucket,
      region: cfg.region,
    };
  }

  function resolveAbortTimeoutMs() {
    const raw = env.TIGRIS_OBJECT_TIMEOUT_MS;
    if (injectedClient && raw == null) return null;
    if (injectedClient) return Math.max(25, Number(raw));
    return Math.max(5000, Number(raw || 60000));
  }

  async function sendWithTimeout(client, command) {
    const timeoutMs = resolveAbortTimeoutMs();
    const useSignal = timeoutMs !== null && typeof AbortController !== "undefined";
    const ctrl = useSignal ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;

    try {
      return ctrl
        ? await client.send(command, { abortSignal: ctrl.signal })
        : await client.send(command);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function putObject({ key, buffer, contentType = "application/octet-stream", metadata = {} }) {
    const safeKey = assertSafeObjectKey(key);
    const payload = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    const { PutObjectCommand } = loadSdk();
    const { client, bucket, region } = getClientAndBucket();

    // Only allow simple ASCII safe metadata values (never PII or secrets)
    const safeMeta = {};
    for (const [k, v] of Object.entries(metadata || {})) {
      if (!/^[a-z0-9_-]{1,40}$/i.test(k) || v == null) continue;
      const cleanVal = String(v).replace(/[^\x20-\x7e]/g, "").slice(0, 180);
      if (cleanVal) safeMeta[k.toLowerCase()] = cleanVal;
    }

    try {
      const cmd = new PutObjectCommand({
        Bucket: bucket,
        Key: safeKey,
        Body: payload,
        ContentType: contentType,
        ContentLength: payload.length,
        ...(Object.keys(safeMeta).length > 0 ? { Metadata: safeMeta } : {}),
      });
      const resp = await sendWithTimeout(client, cmd);
      return {
        provider: "tigris",
        bucket,
        region,
        key: safeKey,
        etag: resp?.ETag ? String(resp.ETag).replace(/"/g, "") : "",
        sizeBytes: payload.length,
      };
    } catch (err) {
      throw sanitizeStorageError(err, "Failed to upload file to object storage.");
    }
  }

  async function getObjectBuffer({ key, bucket: bucketOverride = null, maxBytes = DEFAULT_MAX_READ_BYTES }) {
    const safeKey = assertSafeObjectKey(key);
    const { GetObjectCommand } = loadSdk();
    const { client, bucket } = getClientAndBucket(bucketOverride);

    try {
      const cmd = new GetObjectCommand({
        Bucket: bucket,
        Key: safeKey,
      });
      const resp = await sendWithTimeout(client, cmd);
      return await readBodyToBuffer(resp.Body, maxBytes);
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw sanitizeStorageError(err, "Failed to retrieve file from object storage.");
    }
  }

  async function getObjectStream({ key, bucket: bucketOverride = null }) {
    const safeKey = assertSafeObjectKey(key);
    const { GetObjectCommand } = loadSdk();
    const { client, bucket } = getClientAndBucket(bucketOverride);

    try {
      const resp = await sendWithTimeout(
        client,
        new GetObjectCommand({
          Bucket: bucket,
          Key: safeKey,
        })
      );
      const stream = toNodeReadable(resp.Body);
      if (!stream) {
        throw new Error("Storage returned an unreadable stream.");
      }
      return {
        stream,
        contentLength: Number(resp.ContentLength || 0) || null,
        contentType: resp.ContentType || null,
        etag: resp.ETag ? String(resp.ETag).replace(/"/g, "") : "",
      };
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw sanitizeStorageError(err, "Failed to stream file from object storage.");
    }
  }

  async function headObject({ key, bucket: bucketOverride = null }) {
    const safeKey = assertSafeObjectKey(key);
    const { HeadObjectCommand } = loadSdk();
    const { client, bucket } = getClientAndBucket(bucketOverride);

    try {
      const resp = await sendWithTimeout(
        client,
        new HeadObjectCommand({
          Bucket: bucket,
          Key: safeKey,
        })
      );
      return {
        exists: true,
        contentLength: Number(resp.ContentLength || 0),
        contentType: resp.ContentType || "",
        etag: resp.ETag ? String(resp.ETag).replace(/"/g, "") : "",
      };
    } catch (err) {
      if (isNotFoundError(err)) return null;
      throw sanitizeStorageError(err, "Failed to inspect file metadata in object storage.");
    }
  }

  async function deleteObject({ key, bucket: bucketOverride = null }) {
    const safeKey = assertSafeObjectKey(key);
    const { DeleteObjectCommand } = loadSdk();
    const { client, bucket } = getClientAndBucket(bucketOverride);

    try {
      await sendWithTimeout(
        client,
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: safeKey,
        })
      );
      return { deleted: true, key: safeKey };
    } catch (err) {
      if (isNotFoundError(err)) return { deleted: false, key: safeKey };
      throw sanitizeStorageError(err, "Failed to delete file from object storage.");
    }
  }

  async function deleteByPrefix({ prefix, bucket: bucketOverride = null }) {
    const safePrefix = assertSafePrefix(prefix);
    const { ListObjectsV2Command, DeleteObjectsCommand } = loadSdk();
    const { client, bucket } = getClientAndBucket(bucketOverride);

    let deletedCount = 0;
    let continuationToken = undefined;

    try {
      do {
        const listed = await sendWithTimeout(
          client,
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: safePrefix,
            ContinuationToken: continuationToken,
          })
        );
        const contents = Array.isArray(listed?.Contents) ? listed.Contents : [];
        const keys = contents.map((item) => item?.Key).filter(Boolean);
        if (keys.length > 0) {
          // Delete in S3-safe chunks of 1000
          for (let i = 0; i < keys.length; i += 1000) {
            const batch = keys.slice(i, i + 1000).map((Key) => ({ Key }));
            await sendWithTimeout(
              client,
              new DeleteObjectsCommand({
                Bucket: bucket,
                Delete: { Objects: batch, Quiet: true },
              })
            );
            deletedCount += batch.length;
          }
        }
        continuationToken = listed?.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (continuationToken);

      return { deletedCount, prefix: safePrefix };
    } catch (err) {
      throw sanitizeStorageError(err, "Failed to clean up preview assets in object storage.");
    }
  }

  async function checkStorageHealth() {
    if (!isTigrisEnabled(env)) {
      return { ok: true, provider: "local", configured: false };
    }
    const missing = getMissingTigrisKeys(env);
    if (missing.length > 0) {
      return { ok: false, provider: "tigris", configured: false, missingKeys: missing };
    }
    try {
      const { HeadBucketCommand } = loadSdk();
      const { client, bucket } = getClientAndBucket();
      await sendWithTimeout(client, new HeadBucketCommand({ Bucket: bucket }));
      return { ok: true, provider: "tigris", configured: true };
    } catch (err) {
      const safeErr = sanitizeStorageError(err, "Object storage health check failed.");
      return { ok: false, provider: "tigris", configured: true, code: safeErr.code || "STORAGE_ERROR" };
    }
  }

  return {
    getStorageMode: () => getStorageMode(env),
    isTigrisEnabled: () => isTigrisEnabled(env),
    getMissingTigrisKeys: () => getMissingTigrisKeys(env),
    putObject,
    getObjectBuffer,
    getObjectStream,
    headObject,
    deleteObject,
    deleteByPrefix,
    checkStorageHealth,
  };
}

const defaultService = createObjectStorageService();

module.exports = {
  ...defaultService,
  createObjectStorageService,
  assertSafeObjectKey,
  assertSafePrefix,
  sanitizeStorageError,
  getMissingTigrisKeys,
  getStorageMode,
  isTigrisEnabled,
  REQUIRED_TIGRIS_ENV_KEYS,
};
