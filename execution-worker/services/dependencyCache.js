// =============================================
//   HackHub AI Execution Worker — Safe Host Dependency Cache
// =============================================
// Content-addressed, bounded LRU host cache for verified dependency downloads.
// Security invariant: the host cache directory is NEVER mounted writable into
// student containers. Instead, verified artifacts are hashed by lockfile/manifest
// and copied cleanly into the job's isolated per-job sandbox/scratch directory.

const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const MAX_CACHE_ENTRY_RATIO = 0.6;

function getCacheRoot() {
  return process.env.EXECUTION_DEPENDENCY_CACHE_DIR
    ? path.resolve(process.env.EXECUTION_DEPENDENCY_CACHE_DIR)
    : path.join(os.tmpdir(), "hackhub-dep-cache");
}

function getCacheMaxBytes() {
  const mb = Math.max(10, Number(process.env.EXECUTION_DEPENDENCY_CACHE_MAX_MB) || 500);
  return Math.floor(mb * 1024 * 1024);
}

function isCacheEnabled() {
  return process.env.EXECUTION_DEPENDENCY_CACHE_ENABLED !== "false";
}

function getMaxCacheableEntryBytes() {
  if (!isCacheEnabled()) return 0;
  return Math.floor(getCacheMaxBytes() * MAX_CACHE_ENTRY_RATIO);
}

function buildCacheKey({ ecosystem, lockfileContent = "", manifestContent = "", arch = process.arch } = {}) {
  const hash = crypto
    .createHash("sha256")
    .update(String(ecosystem || "generic"))
    .update("\0")
    .update(String(arch || ""))
    .update("\0")
    .update(String(lockfileContent || ""))
    .update("\0")
    .update(String(manifestContent || ""))
    .digest("hex");
  return `${String(ecosystem || "gen").replace(/[^a-z0-9_-]/gi, "")}_${hash.slice(0, 32)}`;
}

async function dirSizeNoSymlinks(dirPath) {
  let total = 0;
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const full = path.join(dirPath, e.name);
    if (e.isDirectory()) {
      total += await dirSizeNoSymlinks(full);
    } else if (e.isFile()) {
      const st = await fs.lstat(full).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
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
  const items = Object.entries(idx.entries || {}).map(([k, v]) => ({
    key: k,
    bytes: Number(v.bytes) || 0,
    lastAccess: Number(v.lastAccess) || 0,
  }));
  let totalBytes = items.reduce((acc, it) => acc + it.bytes, 0);
  if (totalBytes <= maxBytes) return;

  items.sort((a, b) => a.lastAccess - b.lastAccess);
  for (const item of items) {
    if (totalBytes <= maxBytes * 0.85) break;
    const entryDir = path.join(root, item.key);
    await fs.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    delete idx.entries[item.key];
    totalBytes -= item.bytes;
  }
}

async function hydrateFromCache(cacheKey, targetDir, options = {}) {
  if (!isCacheEnabled() || !cacheKey) return { hit: false };
  const root = getCacheRoot();
  const entryDir = path.join(root, cacheKey);
  const st = await fs.lstat(entryDir).catch(() => null);
  if (!st || !st.isDirectory()) return { hit: false };

  const bytes = await dirSizeNoSymlinks(entryDir);
  if (bytes <= 0) return { hit: false };

  await copyTreeSafe(entryDir, targetDir, {
    dirMode: options.dirMode || 0o2770,
    fileMode: options.fileMode || 0o660,
  });

  const idx = await readIndex(root);
  if (!idx.entries[cacheKey]) idx.entries[cacheKey] = { bytes };
  idx.entries[cacheKey].lastAccess = Date.now();
  await writeIndex(root, idx).catch(() => {});
  return { hit: true, bytes, cacheKey };
}

async function storeInCache(cacheKey, sourceDir) {
  if (!isCacheEnabled() || !cacheKey) return { stored: false };
  const root = getCacheRoot();
  const maxBytes = getCacheMaxBytes();
  const maxEntryBytes = getMaxCacheableEntryBytes();
  const bytes = await dirSizeNoSymlinks(sourceDir);
  if (bytes <= 0 || bytes > maxEntryBytes) {
    return { stored: false, reason: "size_out_of_bounds" };
  }

  await fs.mkdir(root, { recursive: true });
  const stageDir = path.join(root, `.stage_${cacheKey}_${Date.now()}`);
  const finalDir = path.join(root, cacheKey);
  try {
    await copyTreeSafe(sourceDir, stageDir, { dirMode: 0o750, fileMode: 0o640 });
    await fs.rm(finalDir, { recursive: true, force: true }).catch(() => {});
    await fs.rename(stageDir, finalDir);
    const idx = await readIndex(root);
    idx.entries[cacheKey] = {
      bytes,
      lastAccess: Date.now(),
      updatedAt: new Date().toISOString(),
    };
    await evictLruIfNeeded(root, idx, maxBytes);
    await writeIndex(root, idx);
    return { stored: true, bytes, cacheKey };
  } catch (err) {
    await fs.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    return { stored: false, reason: err.message };
  }
}

module.exports = {
  MAX_CACHE_ENTRY_RATIO,
  getCacheRoot,
  getCacheMaxBytes,
  getMaxCacheableEntryBytes,
  isCacheEnabled,
  buildCacheKey,
  hydrateFromCache,
  storeInCache,
};
