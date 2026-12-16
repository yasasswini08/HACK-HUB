// =============================================
//   HackHub AI — Secure Submission File Storage
// =============================================
// Validates uploaded files by magic bytes (NOT merely
// filename extensions or client Content-Type headers),
// sanitizes display names, generates random opaque filenames,
// enforces path containment inside uploads/submissions, and
// supports safe cleanup of abandoned draft/temp uploads.
// =============================================

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const UPLOADS_ROOT = path.resolve(__dirname, "..", "uploads", "submissions");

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

function getFileExtension(filename = "") {
  const ext = path.extname(String(filename || "")).toLowerCase().replace(/^\./, "");
  return ext;
}

/**
 * Inspect buffer magic bytes to determine real file format.
 * Returns normalized detected type ("pdf" | "pptx" | "ppt" | "png" | "jpg" | "webp" | "zip" | "unknown").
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

  // ZIP-based OOXML (PPTX): starts with PK\x03\x04 (or empty/spanned PK)
  if (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06)
  ) {
    // Verify OOXML presentation signature entries inside zip buffer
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
 * Validate presentation file content, extension, MIME, and configurable size/type limits.
 */
function validatePresentationUpload(file, config = {}) {
  const maxFileSizeMb = Number(config.maxFileSizeMb) || 25;
  const maxBytes = maxFileSizeMb * 1024 * 1024;
  const allowedTypes = Array.isArray(config.allowedFileTypes) && config.allowedFileTypes.length > 0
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

  // Prevent spoofed mismatched extension (e.g., PDF renamed to .pptx or PPTX renamed to .pdf)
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
 * Validate optional supporting document uploads (architecture diagrams, technical design, research docs).
 */
function validateSupportingUpload(file, config = {}) {
  const maxFileSizeMb = Number(config.maxSupportingFileSizeMb) || 15;
  const maxBytes = maxFileSizeMb * 1024 * 1024;
  const allowedSupporting = ["pdf", "docx", "ppt", "pptx", "png", "jpg", "webp"];

  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: "No supporting document file was provided or file is empty." };
  }

  if (file.buffer.length > maxBytes) {
    return {
      valid: false,
      statusCode: 413,
      message: `Supporting document exceeds the maximum allowed size of ${maxFileSizeMb} MB.`,
    };
  }

  const ext = getFileExtension(file.originalname);
  const detected = detectFileSignature(file.buffer);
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
 * Validate mentor Round 2 attachment uploads (PDF or DOCX only).
 */
function validateMentorAttachmentUpload(file, config = {}) {
  const maxFileSizeMb = Number(config.maxMentorFileSizeMb) || 15;
  const maxBytes = maxFileSizeMb * 1024 * 1024;
  const allowedMentor = ["pdf", "docx"];

  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    return { valid: false, statusCode: 400, message: "No mentor attachment file was provided or file is empty." };
  }

  if (file.buffer.length > maxBytes) {
    return {
      valid: false,
      statusCode: 413,
      message: `Mentor attachment exceeds maximum allowed size of ${maxFileSizeMb} MB.`,
    };
  }

  const ext = getFileExtension(file.originalname);
  const detected = detectFileSignature(file.buffer);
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

async function storeSubmissionFile(hackathonId, teamId, fileType, buffer) {
  const fileId = crypto.randomBytes(16).toString("hex");
  const storedName = `${fileId}.${fileType}`;
  const { targetDir, fullPath } = resolveContainedStoragePath(
    hackathonId,
    teamId,
    storedName
  );
  await fsp.mkdir(targetDir, { recursive: true });
  await fsp.writeFile(fullPath, buffer, { mode: 0o640 });
  return { fileId, storedName };
}

async function readSubmissionFileBuffer(hackathonId, teamId, storedName) {
  if (!storedName) return null;
  const { fullPath } = resolveContainedStoragePath(hackathonId, teamId, storedName);
  try {
    return await fsp.readFile(fullPath);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

async function deleteStoredFileIfExists(hackathonId, teamId, storedName) {
  if (!storedName) return;
  try {
    const { fullPath } = resolveContainedStoragePath(hackathonId, teamId, storedName);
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

async function storePresentationPreviewAssets(
  hackathonId,
  teamId,
  fileId,
  docVersion,
  { manifest, slideAssets = [], pdfBuffer = null }
) {
  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  // Clear prior preview artifacts for this exact fileId+version before writing fresh slides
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

async function readPresentationPreviewManifest(hackathonId, teamId, fileId, docVersion) {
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
  assetName
) {
  const { targetDir } = resolveContainedPreviewDir(hackathonId, teamId, fileId, docVersion);
  const safeName = assertSafePreviewAssetName(assetName);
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

async function deletePresentationPreviewAssets(hackathonId, teamId, fileId, docVersion) {
  if (!fileId) return;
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
  sanitizeDisplayFilename,
  detectFileSignature,
  validatePresentationUpload,
  validateSupportingUpload,
  validateMentorAttachmentUpload,
  resolveContainedStoragePath,
  storeSubmissionFile,
  readSubmissionFileBuffer,
  deleteStoredFileIfExists,
  resolveContainedPreviewDir,
  storePresentationPreviewAssets,
  readPresentationPreviewManifest,
  readPresentationPreviewAssetBuffer,
  deletePresentationPreviewAssets,
  MIME_BY_TYPE,
};
