// =============================================
//   HackHub AI Execution Worker — Safe Host Dependency Cache
// =============================================
// Content-addressed, namespace-isolated, bounded LRU host cache for verified
// dependency downloads with SHA-256 integrity verification & TTL eviction.
// Security invariant: the host cache directory is NEVER mounted writable into
// student containers. Instead, verified artifacts are hashed by lockfile/manifest,
// verified by SHA-256 checksum, and copied cleanly into the job's isolated scratch dir.

const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const MAX_CACHE_ENTRY_RATIO = 0.6;
const DEFAULT_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getCacheRoot() {
  return process.env.EXECUTION_DEPENDENCY_CACHE_DIR
    ? path.resolve(process.env.EXECUTION_DEPENDENCY_CACHE_DIR)
    : path.join(os.tmpdir(), "hackhub-dep-cache");
}

function getCacheMaxBytes() {
  const mb = Math.max(10, Number(process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB) || 500);
  return Math.floor(mb * 1024 * 1024);
}

function getCacheTtlMs() {
  const ms = Number(process.env.EXECUTION_DEPENDENCY_CACHE_TTL_MS);
  return Number.isFinite(ms) && ms >= 1000 ? Math.floor(ms) : DEFAULT_CACHE_TTL_MS;
}

function isCacheEnabled() {
  return process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED !== "false";
}

function getMaxCacheableEntryBytes() {
  if (!isCacheEnabled()) return 0;
  return Math.floor(getCacheMaxBytes() * MAX_CACHE_ENTRY_RATIO);
}

function extractNamespaceFromKey(cacheKey, explicitNamespace = "") {
  const rawNs = String(explicitNamespace || String(cacheKey || "").split("_")[0] || "generic")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return rawNs || "generic";
}

function resolveCacheEntryDir(root, cacheKey, options = {}) {
  const safeKey = String(cacheKey || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const ns = extractNamespaceFromKey(safeKey, options.namespace || options.ecosystem || "");
  return { ns, safeKey, entryDir: path.join(root, ns, safeKey) };
}

function buildCacheKey({ ecosystem, packageManager = "", lockfileContent = "", manifestContent = "", arch = process.arch } = {}) {
  const cleanEco = String(ecosystem || "generic").replace(/[^a-z0-9_-]/gi, "");
  const hash = crypto
    .createHash("sha256")
    .update(cleanEco)
    .update("\0")
    .update(String(packageManager || ""))
    .update("\0")
    .update(String(arch || ""))
    .update("\0")
    .update(String(lockfileContent || ""))
    .update("\0")
    .update(String(manifestContent || ""))
    .digest("hex");
  return `${cleanEco}_${hash.slice(0, 32)}`;
}

async function computeFileSha256(filePath) {
  const data = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(data).digest("hex");
}

async function inspectDirWithChecksums(dirPath, rootBase = dirPath) {
  let totalBytes = 0;
  let symlinkDetected = false;
  const files = {};
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isSymbolicLink()) {
      symlinkDetected = true;
      continue;
    }
    const full = path.join(dirPath, e.name);
    if (e.isDirectory()) {
      const sub = await inspectDirWithChecksums(full, rootBase);
      totalBytes += sub.totalBytes;
      if (sub.symlinkDetected) symlinkDetected = true;
      Object.assign(files, sub.files);
    } else if (e.isFile()) {
      const st = await fs.lstat(full).catch(() => null);
      if (st) {
        totalBytes += st.size;
        const rel = path.relative(rootBase, full).split(path.sep).join("/");
        files[rel] = await computeFileSha256(full);
      }
    }
  }
  return { totalBytes, files, symlinkDetected };
}

async function copyTreeSafe(srcDir, dstDir, { dirMode = 0o2770, fileMode = 0o660 } = {}) {
  await fs.mkdir(dstDir, { recursive: true });
  await fs.chmod(dstDir, dirMode).catch(() => {});
  const entries = await fs.readdir(srcDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const src = path.join(srcDir, e.name);
    const dst = path.join(dstDir, e.name);
    if (e.isDirectory()) {
      await copyTreeSafe(src, dst, { dirMode, fileMode });
    } else if (e.isFile()) {
      await fs.copyFile(src, dst);
      const st = await fs.lstat(src).catch(() => null);
      const execBit = st && (st.mode & 0o111) ? 0o770 : fileMode;
      await fs.chmod(dst, execBit).catch(() => {});
    }
  }
}

async function readIndex(root) {
  const indexPath = path.join(root, "cache-index.json");
  try {
    const parsed = JSON.parse(await fs.readFile(indexPath, "utf-8"));
    return parsed && typeof parsed === "object" && parsed.entries ? parsed : { entries: {} };
  } catch (_) {
    return { entries: {} };
  }
}

async function writeIndex(root, idx) {
  await fs.mkdir(root, { recursive: true });
  const tmpPath = path.join(root, `cache-index.${process.pid}.${Date.now()}.tmp`);
  await fs.writeFile(tmpPath, JSON.stringify(idx, null, 2), { mode: 0o600 });
  await fs.rename(tmpPath, path.join(root, "cache-index.json"));
}

async function evictLruIfNeeded(root, idx, maxBytes) {
  const now = Date.now();
  const ttlMs = getCacheTtlMs();
  // First prune expired entries
  for (const [k, v] of Object.entries(idx.entries || {})) {
    const updatedMs = Number(v?.createdAtMs || v?.lastAccess || 0);
    if (updatedMs > 0 && now - updatedMs > ttlMs) {
      const targetDir = v?.entryPath || resolveCacheEntryDir(root, k, { namespace: v?.namespace }).entryDir;
      await fs.rm(targetDir, { recursive: true, force: true }).catch(() => {});
      delete idx.entries[k];
    }
  }

  const items = Object.entries(idx.entries || {}).map(([k, v]) => ({
    key: k,
    bytes: Number(v.bytes) || 0,
    lastAccess: Number(v.lastAccess) || 0,
    namespace: v.namespace || "",
    entryPath: v.entryPath || "",
  }));
  let totalBytes = items.reduce((acc, it) => acc + it.bytes, 0);
  if (totalBytes <= maxBytes) return;

  items.sort((a, b) => a.lastAccess - b.lastAccess);
  for (const item of items) {
    if (totalBytes <= maxBytes * 0.85) break;
    const entryDir = item.entryPath || resolveCacheEntryDir(root, item.key, { namespace: item.namespace }).entryDir;
    await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    delete idx.entries[item.key];
    totalBytes -= item.bytes;
  }
}

async function hydrateFromCache(cacheKey, targetDir, options = {}) {
  if (!isCacheEnabled() || !cacheKey) return { hit: false };
  const root = getCacheRoot();
  const { ns, safeKey, entryDir } = resolveCacheEntryDir(root, cacheKey, options);
  const st = await fs.lstat(entryDir).catch(() => null);
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return { hit: false };

  const metaPath = path.join(entryDir, "meta.json");
  const payloadDir = path.join(entryDir, "payload");
  const removeCorruptedOrExpired = async (reason) => {
    await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    const idx = await readIndex(root);
    delete idx.entries[safeKey];
    await writeIndex(root, idx).catch(() => {});
    return { hit: false, [reason]: true };
  };

  let meta = null;
  try {
    meta = JSON.parse(await fs.readFile(metaPath, "utf-8"));
  } catch (_) {
    return await removeCorruptedOrExpired("corrupted");
  }

  if (!meta || meta.cacheKey !== safeKey || meta.namespace !== ns || typeof meta.files !== "object") {
    return await removeCorruptedOrExpired("corrupted");
  }
  if (options.expectedNamespace && String(options.expectedNamespace).toLowerCase() !== ns) {
    return { hit: false, namespaceMismatch: true };
  }
  const ttlMs = getCacheTtlMs();
  if (Number(meta.createdAtMs || 0) > 0 && Date.now() - Number(meta.createdAtMs) > ttlMs) {
    return await removeCorruptedOrExpired("expired");
  }

  const pStat = await fs.lstat(payloadDir).catch(() => null);
  if (!pStat || pStat.isSymbolicLink() || !pStat.isDirectory()) {
    return await removeCorruptedOrExpired("corrupted");
  }

  const actual = await inspectDirWithChecksums(payloadDir);
  if (actual.symlinkDetected || actual.totalBytes <= 0 || actual.totalBytes !== meta.totalBytes) {
    return await removeCorruptedOrExpired("corrupted");
  }
  const expectedKeys = Object.keys(meta.files).sort();
  const actualKeys = Object.keys(actual.files).sort();
  if (expectedKeys.length !== actualKeys.length) {
    return await removeCorruptedOrExpired("corrupted");
  }
  for (let i = 0; i < expectedKeys.length; i++) {
    if (expectedKeys[i] !== actualKeys[i] || meta.files[expectedKeys[i]] !== actual.files[actualKeys[i]]) {
      return await removeCorruptedOrExpired("corrupted");
    }
  }

  await copyTreeSafe(payloadDir, targetDir, {
    dirMode: options.dirMode || 0o2770,
    fileMode: options.fileMode || 0o660,
  });

  const idx = await readIndex(root);
  if (!idx.entries[safeKey]) idx.entries[safeKey] = { bytes: actual.totalBytes, namespace: ns, entryPath: entryDir, createdAtMs: meta.createdAtMs || Date.now() };
  idx.entries[safeKey].lastAccess = Date.now();
  await writeIndex(root, idx).catch(() => {});
  return { hit: true, bytes: actual.totalBytes, cacheKey: safeKey, namespace: ns };
}

async function storeInCache(cacheKey, sourceDir, options = {}) {
  if (!isCacheEnabled() || !cacheKey) return { stored: false };
  const root = getCacheRoot();
  const maxBytes = getCacheMaxBytes();
  const maxEntryBytes = getMaxCacheableEntryBytes();
  const { ns, safeKey, entryDir } = resolveCacheEntryDir(root, cacheKey, options);

  const inspected = await inspectDirWithChecksums(sourceDir);
  if (inspected.totalBytes <= 0 || inspected.totalBytes > maxEntryBytes) {
    return { stored: false, reason: "size_out_of_bounds" };
  }

  await fs.mkdir(path.join(root, ns), { recursive: true });
  const stageDir = path.join(root, ns, `.stage_${safeKey}_${Date.now()}`);
  const stagePayload = path.join(stageDir, "payload");
  try {
    await copyTreeSafe(sourceDir, stagePayload, { dirMode: 0o750, fileMode: 0o640 });
    // Compute integrity manifest strictly from staged non-symlink files
    const verified = await inspectDirWithChecksums(stagePayload);
    if (verified.symlinkDetected || verified.totalBytes <= 0) {
      await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
      return { stored: false, reason: "invalid_staged_payload" };
    }
    const createdAtMs = Date.now();
    const meta = {
      version: 1,
      cacheKey: safeKey,
      namespace: ns,
      totalBytes: verified.totalBytes,
      createdAtMs,
      files: verified.files,
    };
    await fs.writeFile(path.join(stageDir, "meta.json"), JSON.stringify(meta), { mode: 0o600 });
    await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    await fs.rename(stageDir, entryDir);

    const idx = await readIndex(root);
    idx.entries[safeKey] = {
      bytes: verified.totalBytes,
      namespace: ns,
      entryPath: entryDir,
      createdAtMs,
      lastAccess: createdAtMs,
      updatedAt: new Date(createdAtMs).toISOString(),
    };
    await evictLruIfNeeded(root, idx, maxBytes);
    await writeIndex(root, idx);
    return { stored: true, bytes: verified.totalBytes, cacheKey: safeKey, namespace: ns };
  } catch (err) {
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    return { stored: false, reason: err.message };
  }
}

module.exports = {
  MAX_CACHE_ENTRY_RATIO,
  DEFAULT_CACHE_TTL_MS,
  getCacheRoot,
  getCacheMaxBytes,
  getCacheTtlMs,
  getMaxCacheableEntryBytes,
  isCacheEnabled,
  extractNamespaceFromKey,
  buildCacheKey,
  hydrateFromCache,
  storeInCache,
};
