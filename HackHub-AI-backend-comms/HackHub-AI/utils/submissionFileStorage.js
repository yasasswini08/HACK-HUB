// =============================================
//   HackHub AI — Secure Submission File Storage
// =============================================
// Validates uploaded files by magic bytes (NOT merely
// filename extensions or client Content-Type headers),
// sanitizes display names, generates opaque safe keys,
// stores files in private Tigris S3-compatible storage
// (with local disk fallback only for local dev/legacy reads),
// streams downloads without unnecessary heap buffering, and
// centralizes response sanitization of internal storage fields.
// =============================================

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");
const objectStorage = require("../services/objectStorageService");

const UPLOADS_ROOT = path.resolve(__dirname, "..", "uploads", "submissions");
const MAX_PRESENTATION_SIZE_MB = 20;
const MAX_PRESENTATION_BYTES = MAX_PRESENTATION_SIZE_MB * 1024 * 1024;
const ALLOWED_STORAGE_SCOPES = new Set(["presentations", "supporting", "mentor"]);

const INTERNAL_STORAGE_FIELDS = [
  "storedName",
  "storageKey",
  "storageBucket",
  "storageRegion",
  "storageProvider",
  "previewStoragePrefix",
  "etag",
  "storageStatus",
];

const MIME_BY_TYPE = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

function sanitizeDisplayFilename(rawName = "upload") {
  const base = path.basename(String(rawName || "upload"));
  const cleaned = base
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned ? cleaned.slice(0, 180) : "presentation";
}

function sanitizeInternalFileMeta(fileMeta) {
  if (!fileMeta) return null;
  const plain = typeof fileMeta.toObject === "function" ? fileMeta.toObject() : fileMeta;
  if (!plain || typeof plain !== "object") return null;
  const safe = { ...plain };
  for (const field of INTERNAL_STORAGE_FIELDS) {
    delete safe[field];
  }
  return safe;
}

function getFileExtension(filename = "") {
  const ext = path.extname(String(filename || "")).toLowerCase().replace(/^\./, "");
  return ext;
}

/**
 * Inspect buffer magic bytes to determine real file format.
 */
function detectFileSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return "unknown";
  }

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return "pdf";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpg";
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "webp";
  }

  // Legacy PPT (OLE2 CFBF): D0 CF 11 E0 A1 B1 1A E1
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0 &&
    buffer[4] === 0xa1 &&
    buffer[5] === 0xb1 &&
    buffer[6] === 0x1a &&
    buffer[7] === 0xe1
  ) {
    return "ppt";
  }

  // ZIP-based OOXML (PPTX/DOCX)
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06)
  ) {
    const asciiPreview = buffer.toString("latin1");
    const hasContentTypes = asciiPreview.includes("[Content_Types].xml");
    const hasPptFolder = asciiPreview.includes("ppt/");
    if (hasContentTypes && hasPptFolder) {
      return "pptx";
    }
    const hasWordFolder = asciiPreview.includes("word/");
    if (hasContentTypes && hasWordFolder) {
      return "docx";
    }
    return "zip";
  }

  return "unknown";
}

/**
 * Validate presentation file content, extension, MIME, and strict 20 MB ceiling.
 */
function validatePresentationUpload(file, config = {}) {
  const configuredMb = Number(config.maxFileSizeMb) || MAX_PRESENTATION_SIZE_MB;
  const maxFileSizeMb = Math.min(Math.max(1, configuredMb), MAX_PRESENTATION_SIZE_MB);
  const maxBytes = maxFileSizeMb * 1024 * 1024;
  const allowedTypes =
    Array.isArray(config.allowedFileTypes) && config.allowedFileTypes.length > 0
      ? config.allowedFileTypes.map((t) => String(t).toLowerCase().trim()).filter(Boolean)
      : ["ppt", "pptx", "pdf"];

  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: "No presentation file was provided or file is empty." };
  }

  if (file.buffer.length > maxBytes) {
    return {
      valid: false,
      statusCode: 413,
      message: `Presentation file exceeds the maximum allowed size of ${maxFileSizeMb} MB.`,
    };
  }

  const ext = getFileExtension(file.originalname);
  const detected = detectFileSignature(file.buffer);

  if (detected === "unknown" || detected === "zip") {
    return {
      valid: false,
      statusCode: 400,
      message: "Invalid or unsupported file content. Please upload a genuine PPT, PPTX, or PDF presentation.",
    };
  }

  if (!["ppt", "pptx", "pdf"].includes(detected)) {
    return {
      valid: false,
      statusCode: 400,
      message: `File content detected as .${detected}, which is not accepted for Idea Presentation uploads. Accepted: ${allowedTypes.map((t) => t.toUpperCase()).join(", ")}.`,
    };
  }

  if (!allowedTypes.includes(detected)) {
    return {
      valid: false,
      statusCode: 400,
      message: `File format .${detected.toUpperCase()} is not enabled for this hackathon. Allowed formats: ${allowedTypes.map((t) => t.toUpperCase()).join(", ")}.`,
    };
  }

  if (ext && ext !== detected && !(ext === "ppt" && detected === "ppt") && !(ext === "pptx" && detected === "pptx")) {
    return {
      valid: false,
      statusCode: 400,
      message: `File extension (.${ext}) does not match actual file content (.${detected}). Please upload an unmodified file.`,
    };
  }

  return {
    valid: true,
    fileType: detected,
    mimeType: MIME_BY_TYPE[detected] || file.mimetype,
    originalName: sanitizeDisplayFilename(file.originalname),
    sizeBytes: file.buffer.length,
    sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
  };
}

/**
 * Validate optional supporting document uploads.
 * PDF/PPT/PPTX are strictly capped at 20 MB even if organizer configures a higher limit.
 */
function validateSupportingUpload(file, config = {}) {
  const configuredMb = Number(config.maxSupportingFileSizeMb) || 15;
  const allowedSupporting = ["pdf", "docx", "ppt", "pptx", "png", "jpg", "webp"];

  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: "No supporting document file was provided or file is empty." };
  }

  const ext = getFileExtension(file.originalname);
  const detected = detectFileSignature(file.buffer);
  const isDeckOrPdf = ["pdf", "ppt", "pptx"].includes(detected);
  const maxFileSizeMb = isDeckOrPdf
    ? Math.min(Math.max(1, configuredMb), MAX_PRESENTATION_SIZE_MB)
    : Math.max(1, configuredMb);
  const maxBytes = maxFileSizeMb * 1024 * 1024;

  if (file.buffer.length > maxBytes) {
    return {
      valid: false,
      statusCode: 413,
      message: `Supporting document exceeds the maximum allowed size of ${maxFileSizeMb} MB.`,
    };
  }

  if (!allowedSupporting.includes(detected)) {
    return {
      valid: false,
      statusCode: 400,
      message: "Unsupported supporting file content. Accepted types: PDF, DOCX, PPT, PPTX, PNG, JPG, WEBP.",
    };
  }

  const normalizedExt = ext === "jpeg" ? "jpg" : ext;
  if (normalizedExt && normalizedExt !== detected) {
    return {
      valid: false,
      statusCode: 400,
      message: `Supporting file extension (.${ext}) does not match actual file content (.${detected}).`,
    };
  }

  return {
    valid: true,
    fileType: detected,
    mimeType: MIME_BY_TYPE[detected] || file.mimetype,
    originalName: sanitizeDisplayFilename(file.originalname),
    sizeBytes: file.buffer.length,
    sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
  };
}

/**
 * Validate mentor Round 2 attachment uploads (PDF or DOCX only; default 15 MB, PDF capped at 20 MB).
 */
function validateMentorAttachmentUpload(file, config = {}) {
  const maxFileSizeMb = Number(config.maxMentorFileSizeMb) || 15;
  const maxBytes = maxFileSizeMb * 1024 * 1024;
  const allowedMentor = ["pdf", "docx"];

  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: "No mentor attachment file was provided or file is empty." };
  }

  const ext = getFileExtension(file.originalname);
  const detected = detectFileSignature(file.buffer);
  const effectiveMaxBytes =
    detected === "pdf" ? Math.min(maxBytes, MAX_PRESENTATION_BYTES) : maxBytes;

  if (file.buffer.length > effectiveMaxBytes) {
    return {
      valid: false,
      statusCode: 413,
      message: `Mentor attachment exceeds maximum allowed size of ${Math.round(effectiveMaxBytes / (1024 * 1024))} MB.`,
    };
  }

  if (!allowedMentor.includes(detected)) {
    return {
      valid: false,
      statusCode: 400,
      message: "Unsupported mentor attachment type. Only genuine PDF and DOCX files are accepted.",
    };
  }

  if (ext && ext !== detected) {
    return {
      valid: false,
      statusCode: 400,
      message: `Attachment extension (.${ext}) does not match actual file content (.${detected}).`,
    };
  }

  return {
    valid: true,
    fileType: detected,
    mimeType: MIME_BY_TYPE[detected] || file.mimetype,
    originalName: sanitizeDisplayFilename(file.originalname),
    sizeBytes: file.buffer.length,
    sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
  };
}

function assertSafeId(value, label = "identifier") {
  const str = String(value || "").trim();
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(str)) {
    const err = new Error(`Invalid ${label}`);
    err.statusCode = 400;
    throw err;
  }
  return str;
}

function normalizeScope(scopeInput = "presentations") {
  const raw =
    typeof scopeInput === "object" && scopeInput !== null
      ? String(scopeInput.scope || "presentations")
      : String(scopeInput || "presentations");
  const lower = raw.trim().toLowerCase();
  if (ALLOWED_STORAGE_SCOPES.has(lower)) return lower;
  if (lower.startsWith("mentor")) return "mentor";
  if (lower.startsWith("support")) return "supporting";
  return "presentations";
}

function assertSafeFileType(fileType) {
  const ft = String(fileType || "").trim().toLowerCase();
  if (!/^[a-z0-9]{2,8}$/.test(ft) || !MIME_BY_TYPE[ft]) {
    const err = new Error("Unsupported file type.");
    err.statusCode = 400;
    throw err;
  }
  return ft;
}

function buildObjectKey(scope, hackathonId, teamId, storedName) {
  const hId = assertSafeId(hackathonId, "hackathonId");
  const tId = assertSafeId(teamId, "teamId");
  const safeScope = normalizeScope(scope);
  const safeStored = path.basename(String(storedName || ""));
  if (!safeStored || safeStored !== storedName || !/^[a-zA-Z0-9_-]{4,80}\.[a-z0-9]{2,8}$/.test(safeStored)) {
    const err = new Error("Invalid file storage key");
    err.statusCode = 400;
    throw err;
  }
  return `hackathons/${hId}/teams/${tId}/${safeScope}/${safeStored}`;
}

function buildPreviewPrefix(hackathonId, teamId, fileId, docVersion = 1) {
  const hId = assertSafeId(hackathonId, "hackathonId");
  const tId = assertSafeId(teamId, "teamId");
  const fId = assertSafeId(fileId, "fileId");
  const verNum = Math.max(1, Number.parseInt(String(docVersion || 1), 10) || 1);
  return `hackathons/${hId}/teams/${tId}/previews/${fId}_v${verNum}/`;
}

function resolveContainedStoragePath(hackathonId, teamId, storedName) {
  const hId = assertSafeId(hackathonId, "hackathonId");
  const tId = assertSafeId(teamId, "teamId");
  const safeStored = path.basename(String(storedName || ""));
  if (!safeStored || safeStored !== storedName) {
    const err = new Error("Invalid file storage key");
    err.statusCode = 400;
    throw err;
  }
  const targetDir = path.resolve(UPLOADS_ROOT, hId, tId);
  const fullPath = path.resolve(targetDir, safeStored);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    const err = new Error("Path traversal blocked");
    err.statusCode = 403;
    throw err;
  }
  return { targetDir, fullPath };
}

function normalizeFileRef(storedNameOrMeta) {
  if (storedNameOrMeta && typeof storedNameOrMeta === "object") {
    return {
      storedName: String(storedNameOrMeta.storedName || "").trim(),
      storageKey: String(storedNameOrMeta.storageKey || "").trim(),
      storageBucket: String(storedNameOrMeta.storageBucket || "").trim(),
      storageProvider: String(storedNameOrMeta.storageProvider || "").trim().toLowerCase(),
      previewStoragePrefix: String(storedNameOrMeta.previewStoragePrefix || "").trim(),
    };
  }
  return {
    storedName: String(storedNameOrMeta || "").trim(),
    storageKey: "",
    storageBucket: "",
    storageProvider: "",
    previewStoragePrefix: "",
  };
}

function resolveStorageAdapter(storageOverride) {
  return storageOverride || objectStorage;
}

async function storeSubmissionFile(hackathonId, teamId, fileType, buffer, scopeOrOptions = "presentations", storageOverride = null) {
  const storage = resolveStorageAdapter(storageOverride);
  const safeFileType = assertSafeFileType(fileType);
  const scope = normalizeScope(scopeOrOptions);
  const fileId = crypto.randomBytes(16).toString("hex");
  const storedName = `${fileId}.${safeFileType}`;
  const mimeType = MIME_BY_TYPE[safeFileType] || "application/octet-stream";

  if (storage.isTigrisEnabled()) {
    const objectKey = buildObjectKey(scope, hackathonId, teamId, storedName);
    const uploaded = await storage.putObject({
      key: objectKey,
      buffer,
      contentType: mimeType,
      metadata: {
        scope,
        filetype: safeFileType,
      },
    });
    return {
      fileId,
      storedName,
      storageProvider: "tigris",
      storageBucket: uploaded.bucket,
      storageRegion: uploaded.region,
      storageKey: uploaded.key,
      etag: uploaded.etag || "",
      storageStatus: "stored",
    };
  }

  const { targetDir, fullPath } = resolveContainedStoragePath(hackathonId, teamId, storedName);
  await fsp.mkdir(targetDir, { recursive: true });
  await fsp.writeFile(fullPath, buffer, { mode: 0o640 });
  return {
    fileId,
    storedName,
    storageProvider: "local",
    storageBucket: "",
    storageRegion: "",
    storageKey: "",
    etag: "",
    storageStatus: "stored",
  };
}

async function readSubmissionFileBuffer(hackathonId, teamId, storedNameOrMeta, storageOverride = null, options = {}) {
  const storage = resolveStorageAdapter(storageOverride);
  const ref = normalizeFileRef(storedNameOrMeta);
  const defaultMaxBytes = MAX_PRESENTATION_BYTES + 1024 * 1024;
  const maxBytes =
    options && Number.isFinite(Number(options.maxBytes)) && Number(options.maxBytes) > 0
      ? Number(options.maxBytes)
      : defaultMaxBytes;

  if (ref.storageProvider === "tigris" && ref.storageKey) {
    return await storage.getObjectBuffer({
      key: ref.storageKey,
      bucket: ref.storageBucket || undefined,
      maxBytes,
    });
  }

  if (!ref.storedName) return null;
  const { fullPath } = resolveContainedStoragePath(hackathonId, teamId, ref.storedName);
  try {
    const stat = await fsp.stat(fullPath);
    if (stat.size > maxBytes) {
      const err = new Error(`Stored file exceeds maximum allowed read size (${maxBytes} bytes).`);
      err.code = "FILE_TOO_LARGE";
      err.statusCode = 413;
      throw err;
    }
    return await fsp.readFile(fullPath);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function getSubmissionFileStream(hackathonId, teamId, storedNameOrMeta, storageOverride = null) {
  const storage = resolveStorageAdapter(storageOverride);
  const ref = normalizeFileRef(storedNameOrMeta);

  if (ref.storageProvider === "tigris" && ref.storageKey) {
    return await storage.getObjectStream({
      key: ref.storageKey,
      bucket: ref.storageBucket || undefined,
    });
  }

  if (!ref.storedName) return null;
  const { fullPath } = resolveContainedStoragePath(hackathonId, teamId, ref.storedName);
  try {
    const stat = await fsp.stat(fullPath);
    return {
      stream: fs.createReadStream(fullPath),
      contentLength: stat.size,
      contentType: null,
      etag: "",
    };
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function deleteStoredFileIfExists(hackathonId, teamId, storedNameOrMeta, storageOverride = null) {
  const storage = resolveStorageAdapter(storageOverride);
  const ref = normalizeFileRef(storedNameOrMeta);

  if (ref.storageProvider === "tigris" && ref.storageKey) {
    try {
      await storage.deleteObject({
        key: ref.storageKey,
        bucket: ref.storageBucket || undefined,
      });
    } catch (err) {
      console.warn("[submissionFileStorage] Object cleanup note:", err.message);
    }
    return;
  }

  if (!ref.storedName) return;
  try {
    const { fullPath } = resolveContainedStoragePath(hackathonId, teamId, ref.storedName);
    await fsp.unlink(fullPath);
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[submissionFileStorage] Cleanup note:", err.message);
    }
  }
}

function resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion = 1) {
  const hId = assertSafeId(hackathonId, "hackathonId");
  const tId = assertSafeId(teamId, "teamId");
  const fId = assertSafeId(fileId, "fileId");
  const verNum = Math.max(1, Number.parseInt(String(docVersion || 1), 10) || 1);
  const previewKey = `${fId}_v${verNum}`;
  const previewsRoot = path.resolve(UPLOADS_ROOT, hId, tId, "previews");
  const targetDir = path.resolve(previewsRoot, previewKey);
  if (!targetDir.startsWith(previewsRoot + path.sep)) {
    const err = new Error("Path traversal blocked");
    err.statusCode = 403;
    throw err;
  }
  return { previewsRoot, targetDir, previewKey, documentVersion: verNum };
}

function assertSafePreviewAssetName(assetName) {
  const safe = path.basename(String(assetName || "").trim());
  if (!safe || safe !== assetName) {
    const err = new Error("Invalid preview asset name");
    err.statusCode = 400;
    throw err;
  }
  if (!/^(manifest\.json|slide-\d{1,4}\.svg|preview\.pdf)$/.test(safe)) {
    const err = new Error("Invalid preview asset name");
    err.statusCode = 400;
    throw err;
  }
  return safe;
}

function previewMimeTypeForAsset(safeName) {
  if (safeName === "manifest.json") return "application/json; charset=utf-8";
  if (safeName === "preview.pdf") return "application/pdf";
  if (safeName.endsWith(".svg")) return "image/svg+xml; charset=utf-8";
  return "application/octet-stream";
}

function shouldUseTigrisForPreview(options, storage) {
  if (options?.storageProvider === "tigris") return true;
  if (options?.storageProvider === "local") return false;
  return storage.isTigrisEnabled();
}

async function storePresentationPreviewAssets(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  { manifest, slideAssets = [], pdfBuffer = null },
  options = {},
  storageOverride = null
) {
  const storage = resolveStorageAdapter(storageOverride);

  if (shouldUseTigrisForPreview(options, storage)) {
    const prefix = options?.previewStoragePrefix || buildPreviewPrefix(hackathonId, teamId, fileId, docVersion);
    const bucket = options?.storageBucket || undefined;
    // Best-effort clear of prior preview artifacts for this exact fileId+version
    await storage.deleteByPrefix({ prefix, bucket }).catch(() => {});

    for (const slide of slideAssets) {
      const safeName = assertSafePreviewAssetName(slide.assetName);
      const content = Buffer.isBuffer(slide.buffer)
        ? slide.buffer
        : Buffer.from(String(slide.svg || slide.content || ""), "utf8");
      await storage.putObject({
        key: `${prefix}${safeName}`,
        buffer: content,
        contentType: previewMimeTypeForAsset(safeName),
        metadata: { scope: "previews" },
      });
    }

    if (pdfBuffer && Buffer.isBuffer(pdfBuffer)) {
      await storage.putObject({
        key: `${prefix}preview.pdf`,
        buffer: pdfBuffer,
        contentType: "application/pdf",
        metadata: { scope: "previews" },
      });
    }

    const enrichedManifest = {
      ...manifest,
      previewStoragePrefix: prefix,
      storageProvider: "tigris",
    };
    await storage.putObject({
      key: `${prefix}manifest.json`,
      buffer: Buffer.from(JSON.stringify(enrichedManifest, null, 2), "utf8"),
      contentType: "application/json; charset=utf-8",
      metadata: { scope: "previews" },
    });
    return enrichedManifest;
  }

  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  await fsp.rm(targetDir, { recursive: true, force: true });
  await fsp.mkdir(targetDir, { recursive: true });

  for (const slide of slideAssets) {
    const safeName = assertSafePreviewAssetName(slide.assetName);
    const assetPath = path.resolve(targetDir, safeName);
    if (!assetPath.startsWith(targetDir + path.sep)) {
      const err = new Error("Path traversal blocked");
      err.statusCode = 403;
      throw err;
    }
    const content = Buffer.isBuffer(slide.buffer)
      ? slide.buffer
      : Buffer.from(String(slide.svg || slide.content || ""), "utf8");
    await fsp.writeFile(assetPath, content, { mode: 0o640 });
  }

  if (pdfBuffer && Buffer.isBuffer(pdfBuffer)) {
    const pdfPath = path.resolve(targetDir, "preview.pdf");
    await fsp.writeFile(pdfPath, pdfBuffer, { mode: 0o640 });
  }

  const manifestPath = path.resolve(targetDir, "manifest.json");
  await fsp.writeFile(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o640 });
  return manifest;
}

async function readPresentationPreviewManifest(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  options = {},
  storageOverride = null
) {
  const storage = resolveStorageAdapter(storageOverride);
  if (shouldUseTigrisForPreview(options, storage)) {
    const prefix = options?.previewStoragePrefix || buildPreviewPrefix(hackathonId, teamId, fileId, docVersion);
    const buf = await storage.getObjectBuffer({
      key: `${prefix}manifest.json`,
      bucket: options?.storageBucket || undefined,
      maxBytes: 2 * 1024 * 1024,
    });
    if (!buf) return null;
    try {
      return JSON.parse(buf.toString("utf8"));
    } catch (_) {
      return null;
    }
  }

  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  const manifestPath = path.resolve(targetDir, "manifest.json");
  try {
    const raw = await fsp.readFile(manifestPath, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function readPresentationPreviewAssetBuffer(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  assetName,
  options = {},
  storageOverride = null
) {
  const storage = resolveStorageAdapter(storageOverride);
  const safeName = assertSafePreviewAssetName(assetName);

  if (shouldUseTigrisForPreview(options, storage)) {
    const prefix = options?.previewStoragePrefix || buildPreviewPrefix(hackathonId, teamId, fileId, docVersion);
    return await storage.getObjectBuffer({
      key: `${prefix}${safeName}`,
      bucket: options?.storageBucket || undefined,
      maxBytes: MAX_PRESENTATION_BYTES + 1024 * 1024,
    });
  }

  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  const fullPath = path.resolve(targetDir, safeName);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    const err = new Error("Path traversal blocked");
    err.statusCode = 403;
    throw err;
  }
  try {
    return await fsp.readFile(fullPath);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function getPresentationPreviewAssetStream(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  assetName,
  options = {},
  storageOverride = null
) {
  const storage = resolveStorageAdapter(storageOverride);
  const safeName = assertSafePreviewAssetName(assetName);

  if (shouldUseTigrisForPreview(options, storage)) {
    const prefix = options?.previewStoragePrefix || buildPreviewPrefix(hackathonId, teamId, fileId, docVersion);
    return await storage.getObjectStream({
      key: `${prefix}${safeName}`,
      bucket: options?.storageBucket || undefined,
    });
  }

  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  const fullPath = path.resolve(targetDir, safeName);
  if (!fullPath.startsWith(targetDir + path.sep)) {
    const err = new Error("Path traversal blocked");
    err.statusCode = 403;
    throw err;
  }
  try {
    const stat = await fsp.stat(fullPath);
    return {
      stream: fs.createReadStream(fullPath),
      contentLength: stat.size,
      contentType: previewMimeTypeForAsset(safeName),
      etag: "",
    };
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function deletePresentationPreviewAssets(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  options = {},
  storageOverride = null
) {
  if (!fileId) return;
  const storage = resolveStorageAdapter(storageOverride);
  if (shouldUseTigrisForPreview(options, storage)) {
    try {
      const prefix = options?.previewStoragePrefix || buildPreviewPrefix(hackathonId, teamId, fileId, docVersion);
      await storage.deleteByPrefix({
        prefix,
        bucket: options?.storageBucket || undefined,
      });
    } catch (err) {
      console.warn("[submissionFileStorage] Preview object cleanup note:", err.message);
    }
    return;
  }

  try {
    const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
    await fsp.rm(targetDir, { recursive: true, force: true });
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.warn("[submissionFileStorage] Preview cleanup note:", err.message);
    }
  }
}

module.exports = {
  UPLOADS_ROOT,
  MAX_PRESENTATION_SIZE_MB,
  MAX_PRESENTATION_BYTES,
  INTERNAL_STORAGE_FIELDS,
  sanitizeDisplayFilename,
  sanitizeInternalFileMeta,
  detectFileSignature,
  validatePresentationUpload,
  validateSupportingUpload,
  validateMentorAttachmentUpload,
  assertSafeId,
  buildObjectKey,
  buildPreviewPrefix,
  resolveContainedStoragePath,
  storeSubmissionFile,
  readSubmissionFileBuffer,
  getSubmissionFileStream,
  deleteStoredFileIfExists,
  resolveContainedPreviewDir,
  storePresentationPreviewAssets,
  readPresentationPreviewManifest,
  readPresentationPreviewAssetBuffer,
  getPresentationPreviewAssetStream,
  deletePresentationPreviewAssets,
  MIME_BY_TYPE,
};
