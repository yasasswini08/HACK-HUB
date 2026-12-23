// =============================================
//   HackHub AI Execution Worker — Archive Validator
// =============================================
// Prevents Zip Slip, directory traversal, decompression bombs,
// and unsafe archive contents.

const path = require("path");
const fs = require("fs");

const MAX_FILES = 2000;
const MAX_UNCOMPRESSED_BYTES = 250 * 1024 * 1024; // 250MB
const MAX_DIRECTORY_DEPTH = 15;

/**
 * Validates whether an archive entry path is safe for extraction into targetDir.
 * @param {string} entryPath - Path inside the archive
 * @param {string} targetDir - Destination directory
 * @returns {{ safe: boolean, error?: string, resolvedPath?: string }}
 */
function validateEntryPath(entryPath, targetDir) {
  if (!entryPath || typeof entryPath !== "string") {
    return { safe: false, error: "Empty entry path in archive." };
  }

  // Normalize and check for null bytes
  if (entryPath.includes("\0")) {
    return { safe: false, error: "Null byte detected in archive entry path." };
  }

  // Reject paths containing backslash tricks, relative parent references, or .git internals
  if (entryPath.includes("../") || entryPath.includes("..\\")) {
    return { safe: false, error: `Directory traversal (Zip Slip) attempt detected: '${entryPath}'.` };
  }
  if (/(?:^|[\\/])\.git(?:[\\/]|$)/.test(entryPath)) {
    return { safe: false, error: `Unsafe '.git' archive entry rejected: '${entryPath}'.` };
  }

  const resolved = path.resolve(targetDir, entryPath);
  const resolvedTarget = path.resolve(targetDir);

  if (!resolved.startsWith(resolvedTarget + path.sep)) {
    return { safe: false, error: `Archive entry '${entryPath}' escapes or targets destination root.` };
  }

  // Depth limit
  const rel = path.relative(resolvedTarget, resolved);
  const depth = rel.split(path.sep).length;
  if (depth > MAX_DIRECTORY_DEPTH) {
    return { safe: false, error: `Archive directory depth (${depth}) exceeds maximum allowed (${MAX_DIRECTORY_DEPTH}).` };
  }

  return { safe: true, resolvedPath: resolved };
}

/**
 * Validates total archive size and entry count limits.
 * @param {Array<{ path: string, size?: number }>} entries
 * @returns {{ valid: boolean, error?: string }}
 */
function validateArchiveStats(entries) {
  if (!Array.isArray(entries)) {
    return { valid: false, error: "Invalid archive entries list." };
  }

  if (entries.length > MAX_FILES) {
    return { valid: false, error: `Archive contains ${entries.length} files, exceeding limit of ${MAX_FILES}.` };
  }

  let totalBytes = 0;
  for (const entry of entries) {
    totalBytes += (entry.size || 0);
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      return {
        valid: false,
        error: `Uncompressed archive size exceeds limit of ${MAX_UNCOMPRESSED_BYTES / (1024 * 1024)}MB. Possible decompression bomb.`,
      };
    }
  }

  return { valid: true };
}

module.exports = {
  validateEntryPath,
  validateArchiveStats,
  MAX_FILES,
  MAX_UNCOMPRESSED_BYTES,
  MAX_DIRECTORY_DEPTH,
};
