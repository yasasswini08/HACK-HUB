// =============================================
//   HackHub AI — Presentation Document Processor
// =============================================
// Performs fast, safe, best-effort text & slide/page
// extraction for PPTX, PPT, and PDF uploads without
// relying on brittle external services. Never throws
// or auto-rejects valid presentations if extraction/OCR
// fails or OCR tools are unavailable.
// =============================================

const zlib = require("zlib");
const { execFile } = require("child_process");
const { promisify } = require("util");
const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");

const execFileAsync = promisify(execFile);

function decodeXmlEntities(str = "") {
  const safeCodePoint = (cp) => {
    if (!Number.isInteger(cp) || cp < 0 || cp > 0x10ffff) return "";
    try {
      return String.fromCodePoint(cp);
    } catch {
      return "";
    }
  };
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeCodePoint(parseInt(hex, 16)));
}

function resolveBoundedIntEnv(name, fallback, minVal, maxVal) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minVal, Math.min(maxVal, Math.floor(parsed)));
}

function getPptxArchivePolicy() {
  return {
    maxEntries: resolveBoundedIntEnv("MAX_PPTX_ZIP_ENTRIES", 5000, 50, 50000),
    maxSlides: resolveBoundedIntEnv("MAX_PPTX_SLIDES", 30, 1, 200),
    maxEntryBytes: resolveBoundedIntEnv("MAX_PPTX_ENTRY_BYTES", 25 * 1024 * 1024, 1024 * 1024, 100 * 1024 * 1024),
    maxTotalBytes: resolveBoundedIntEnv("MAX_PPTX_TOTAL_UNCOMPRESSED_BYTES", 100 * 1024 * 1024, 5 * 1024 * 1024, 250 * 1024 * 1024),
    maxCompressionRatio: resolveBoundedIntEnv("MAX_PPTX_COMPRESSION_RATIO", 100, 10, 500),
  };
}

function isUnsafeArchivePath(rawName = "") {
  if (!rawName || typeof rawName !== "string" || rawName.includes("\0")) {
    return { unsafe: true, normalized: "" };
  }
  if (rawName.includes("\\") || rawName.startsWith("/") || /^[A-Za-z]:/.test(rawName)) {
    return { unsafe: true, normalized: "" };
  }
  const parts = rawName.split("/");
  if (parts.some((p) => p === ".." || p === ".")) {
    return { unsafe: true, normalized: "" };
  }
  const normalized = path.posix.normalize(rawName).replace(/^\.?\//, "");
  if (!normalized || normalized.startsWith("..") || normalized.startsWith("/")) {
    return { unsafe: true, normalized: "" };
  }
  return { unsafe: false, normalized };
}

function makeArchiveError(failureCode, message, recoverable = false) {
  const err = new Error(message);
  err.failureCode = failureCode;
  err.recoverable = recoverable;
  return err;
}

/**
 * Parse ZIP Central Directory (EOCD -> CD entries -> local header data offsets).
 * Accurately handles PowerPoint/Canva/Google Slides PPTX files that use
 * data descriptors (flags & 0x08, compSize === 0 in local headers), while
 * enforcing strict ZIP-bomb, encryption, symlink, and traversal caps.
 */
function parseZipCentralDirectory(buffer, maxEntries) {
  if (!buffer || buffer.length < 22) return null;
  const searchStart = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  // ZIP64 sentinel values fall back cleanly to local header scanner
  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    return null;
  }
  if (totalEntries > maxEntries) {
    throw makeArchiveError(
      "archive_entry_limit_exceeded",
      `Uploaded PPTX archive contains too many entries (${totalEntries} > ${maxEntries}).`
    );
  }
  if (cdOffset + cdSize > buffer.length) return null;

  const cdEntries = [];
  const seenNorm = new Set();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buffer.length) return null;
    if (
      buffer[pos] !== 0x50 ||
      buffer[pos + 1] !== 0x4b ||
      buffer[pos + 2] !== 0x01 ||
      buffer[pos + 3] !== 0x02
    ) {
      return null;
    }
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const externalAttr = buffer.readUInt32LE(pos + 38);
    const localHeaderOffset = buffer.readUInt32LE(pos + 42);
    const nameStart = pos + 46;
    if (nameStart + nameLen > buffer.length) return null;
    const entryName = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");

    if ((flags & 0x01) !== 0) {
      throw makeArchiveError(
        "encrypted_archive",
        "Uploaded PPTX archive contains encrypted entries. Remove password protection and re-upload."
      );
    }
    const { unsafe, normalized } = isUnsafeArchivePath(entryName);
    if (unsafe) {
      throw makeArchiveError(
        "archive_path_traversal",
        `Uploaded PPTX archive rejected due to unsafe entry path '${entryName}'.`
      );
    }
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw makeArchiveError(
        "archive_path_traversal",
        `Uploaded PPTX archive rejected because entry '${entryName}' is a symlink.`
      );
    }
    if (!entryName.endsWith("/")) {
      const lowNorm = normalized.toLowerCase();
      if (seenNorm.has(lowNorm)) {
        throw makeArchiveError(
          "corrupted_archive",
          `Uploaded PPTX archive contains duplicate or colliding entry path '${entryName}'.`
        );
      }
      seenNorm.add(lowNorm);
    }

    cdEntries.push({ entryName: normalized, flags, method, compSize, uncompSize, localHeaderOffset });
    pos = nameStart + nameLen + extraLen + commentLen;
  }
  return cdEntries;
}

/**
 * Safe ZIP reader using Node zlib.
 * Prefers the Central Directory (handles data descriptors / PK bytes inside deflate streams),
 * falling back to local header scanning only when EOCD/CD is absent.
 */
function readZipXmlEntries(buffer, nameFilter, onEntry, statsOut = null) {
  const entries = [];
  const policy = getPptxArchivePolicy();
  const MAX_ZIP_ENTRIES = policy.maxEntries;
  const MAX_ENTRY_BYTES = policy.maxEntryBytes;
  const MAX_TOTAL_BYTES = policy.maxTotalBytes;
  const MAX_COMPRESSION_RATIO = policy.maxCompressionRatio;
  let totalUncompressed = 0;

  if (statsOut) {
    statsOut.entryCount = 0;
    statsOut.compressedBytes = buffer.length;
    statsOut.uncompressedBytes = 0;
    statsOut.maxEntriesConfigured = MAX_ZIP_ENTRIES;
  }

  const processEntry = (entryName, flags, method, compSize, uncompSize, dataStart, checkDeclared) => {
    if ((flags & 0x01) !== 0) {
      throw makeArchiveError(
        "encrypted_archive",
        "Uploaded PPTX archive contains encrypted entries. Remove password protection and re-upload."
      );
    }
    const { unsafe, normalized } = isUnsafeArchivePath(entryName);
    if (unsafe) {
      throw makeArchiveError(
        "archive_path_traversal",
        `Uploaded PPTX archive rejected due to unsafe entry path '${entryName}'.`
      );
    }
    if (checkDeclared && uncompSize > MAX_ENTRY_BYTES) {
      throw makeArchiveError(
        "archive_entry_size_exceeded",
        `ZIP entry '${normalized}' exceeds safe decompressed limit (${MAX_ENTRY_BYTES} bytes).`
      );
    }
    if (totalUncompressed + (checkDeclared ? uncompSize : 0) > MAX_TOTAL_BYTES) {
      throw makeArchiveError(
        "archive_decompressed_size_exceeded",
        `ZIP archive exceeds cumulative decompressed limit (${MAX_TOTAL_BYTES} bytes; potential ZIP bomb).`
      );
    }
    if (!nameFilter(normalized) || compSize <= 0) {
      if (checkDeclared && uncompSize > 0) {
        totalUncompressed += uncompSize;
        if (statsOut) statsOut.uncompressedBytes = totalUncompressed;
      }
      return;
    }
    const dataEnd = Math.min(buffer.length, dataStart + compSize);
    const compressed = buffer.subarray(dataStart, dataEnd);
    if (compressed.length === 0) return;

    const remainingTotal = MAX_TOTAL_BYTES - totalUncompressed;
    if (remainingTotal <= 0) {
      throw makeArchiveError(
        "archive_decompressed_size_exceeded",
        `ZIP archive exceeds cumulative decompressed limit (${MAX_TOTAL_BYTES} bytes; potential ZIP bomb).`
      );
    }
    const entryCap = Math.min(MAX_ENTRY_BYTES, remainingTotal);

    if (checkDeclared && uncompSize > entryCap) {
      throw makeArchiveError(
        "archive_entry_size_exceeded",
        `ZIP entry '${normalized}' exceeds safe decompressed limit (potential ZIP bomb).`
      );
    }
    if (
      checkDeclared &&
      uncompSize > 256 * 1024 &&
      uncompSize / Math.max(1, compressed.length) > MAX_COMPRESSION_RATIO
    ) {
      throw makeArchiveError(
        "archive_compression_ratio_exceeded",
        `ZIP entry '${normalized}' exceeds safe compression ratio (potential ZIP bomb).`
      );
    }

    let contentBuf = null;
    if (method === 0) {
      if (compressed.length > entryCap) {
        throw makeArchiveError(
          "archive_entry_size_exceeded",
          `ZIP entry '${normalized}' exceeds safe decompressed limit (potential ZIP bomb).`
        );
      }
      contentBuf = compressed;
    } else if (method === 8) {
      try {
        contentBuf = zlib.inflateRawSync(compressed, { maxOutputLength: entryCap });
      } catch (infErr) {
        const msg = String(infErr && infErr.message ? infErr.message : infErr);
        if (
          (infErr && infErr.code === "ERR_BUFFER_TOO_LARGE") ||
          /buffer length|output length|maxOutputLength|too large/i.test(msg)
        ) {
          throw makeArchiveError(
            "archive_entry_size_exceeded",
            `ZIP entry '${normalized}' exceeds decompressed XML limit (potential ZIP bomb).`
          );
        }
        contentBuf = null;
      }
    }

    if (contentBuf) {
      if (
        contentBuf.length > 256 * 1024 &&
        contentBuf.length / Math.max(1, compressed.length) > MAX_COMPRESSION_RATIO
      ) {
        throw makeArchiveError(
          "archive_compression_ratio_exceeded",
          `ZIP entry '${normalized}' exceeds safe compression ratio (potential ZIP bomb).`
        );
      }
      if (totalUncompressed + contentBuf.length > MAX_TOTAL_BYTES) {
        throw makeArchiveError(
          "archive_decompressed_size_exceeded",
          `ZIP archive exceeds cumulative decompressed limit (${MAX_TOTAL_BYTES} bytes; potential ZIP bomb).`
        );
      }
      totalUncompressed += contentBuf.length;
      if (statsOut) statsOut.uncompressedBytes = totalUncompressed;
      if (
        totalUncompressed > 10 * 1024 * 1024 &&
        totalUncompressed / Math.max(1, buffer.length) > Math.max(MAX_COMPRESSION_RATIO, 120)
      ) {
        throw makeArchiveError(
          "archive_compression_ratio_exceeded",
          "ZIP archive exceeds cumulative compression ratio (potential ZIP bomb)."
        );
      }
      const xmlStr = contentBuf.toString("utf8");
      contentBuf = null;
      if (/<!\s*(?:ENTITY|DOCTYPE)\b/i.test(xmlStr)) {
        throw makeArchiveError(
          "corrupted_archive",
          `Uploaded PPTX XML member '${normalized}' contains disallowed DTD/ENTITY declarations.`
        );
      }
      if (typeof onEntry === "function") {
        onEntry(normalized, xmlStr);
      } else {
        entries.push({ name: normalized, xml: xmlStr });
      }
    }
  };

  const cdEntries = parseZipCentralDirectory(buffer, MAX_ZIP_ENTRIES);
  if (cdEntries) {
    if (statsOut) statsOut.entryCount = cdEntries.length;
    for (const cd of cdEntries) {
      const lh = cd.localHeaderOffset;
      if (lh + 30 > buffer.length) continue;
      if (
        buffer[lh] !== 0x50 ||
        buffer[lh + 1] !== 0x4b ||
        buffer[lh + 2] !== 0x03 ||
        buffer[lh + 3] !== 0x04
      ) {
        continue;
      }
      const lhNameLen = buffer.readUInt16LE(lh + 26);
      const lhExtraLen = buffer.readUInt16LE(lh + 28);
      const dataStart = lh + 30 + lhNameLen + lhExtraLen;
      if (dataStart > buffer.length) continue;
      processEntry(cd.entryName, cd.flags, cd.method, cd.compSize, cd.uncompSize, dataStart, true);
    }
    return entries;
  }

  // Fallback: scan local file headers PK\x03\x04 when Central Directory is absent
  let entryCount = 0;
  let pos = 0;
  const seenLocal = new Set();
  while (pos + 30 < buffer.length) {
    const idx = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), pos);
    if (idx === -1 || idx + 30 > buffer.length) break;

    entryCount += 1;
    if (statsOut) statsOut.entryCount = entryCount;
    if (entryCount > MAX_ZIP_ENTRIES) {
      throw makeArchiveError(
        "archive_entry_limit_exceeded",
        `Uploaded PPTX archive contains too many entries (${entryCount} > ${MAX_ZIP_ENTRIES}).`
      );
    }

    const flags = buffer.readUInt16LE(idx + 6);
    const method = buffer.readUInt16LE(idx + 8);
    let compSize = buffer.readUInt32LE(idx + 18);
    const uncompSize = buffer.readUInt32LE(idx + 22);
    const nameLen = buffer.readUInt16LE(idx + 26);
    const extraLen = buffer.readUInt16LE(idx + 28);
    const nameStart = idx + 30;
    const dataStart = nameStart + nameLen + extraLen;

    if (dataStart > buffer.length) break;

    const entryName = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");
    const { unsafe, normalized } = isUnsafeArchivePath(entryName);
    if (unsafe) {
      throw makeArchiveError(
        "archive_path_traversal",
        `Uploaded PPTX archive rejected due to unsafe entry path '${entryName}'.`
      );
    }
    if (!entryName.endsWith("/")) {
      const lowNorm = normalized.toLowerCase();
      if (seenLocal.has(lowNorm)) {
        throw makeArchiveError(
          "corrupted_archive",
          `Uploaded PPTX archive contains duplicate or colliding entry path '${entryName}'.`
        );
      }
      seenLocal.add(lowNorm);
    }

    if ((flags & 0x08) !== 0 && compSize === 0) {
      const ddSig = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), dataStart);
      const nextLh = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), dataStart);
      const nextCd = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), dataStart);
      const candidates = [ddSig, nextLh, nextCd].filter((v) => v !== -1);
      if (candidates.length > 0) {
        compSize = Math.max(0, Math.min(...candidates) - dataStart);
      }
    }

    const dataEnd = Math.min(buffer.length, dataStart + compSize);
    processEntry(normalized, flags, method, compSize, uncompSize, dataStart, (flags & 0x08) === 0);
    pos = Math.max(idx + 4, dataEnd);
  }
  return entries;
}

function extractDrawingMlText(xml = "") {
  const texts = [];
  const regex = /<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const cleaned = decodeXmlEntities(match[1]).trim();
    if (cleaned) texts.push(cleaned);
  }
  return texts;
}

function sortNumberedEntries(entries) {
  const getNum = (name) => {
    const m = /(\d+)\.xml$/i.exec(name);
    return m ? parseInt(m[1], 10) : 99999;
  };
  return [...entries].sort((a, b) => getNum(a.name) - getNum(b.name));
}

function extractPptxBuffer(buffer) {
  const warnings = [];
  const errors = [];
  const slideTitles = [];
  const slideSections = [];
  let notesIncluded = false;

  try {
    if (!buffer || buffer.length === 0) {
      errors.push("Uploaded PPTX file is empty (0 bytes).");
      return {
        status: "failed",
        pageCount: 0,
        charCount: 0,
        slideTitles: [],
        extractedText: "",
        extractedPreview: "",
        notesIncluded: false,
        ocrRequired: false,
        ocrAttempted: false,
        warnings: ["Original PPTX preserved for human judge review despite extraction failure."],
        errors,
        processedAt: new Date(),
      };
    }

    if (buffer.length >= 4 && buffer[0] === 0xd0 && buffer[1] === 0xcf && buffer[2] === 0x11 && buffer[3] === 0xe0) {
      errors.push("Uploaded PPTX appears password-protected or encrypted (OLE2 container).");
      return {
        status: "failed",
        pageCount: 0,
        charCount: 0,
        slideTitles: [],
        extractedText: "",
        extractedPreview: "",
        notesIncluded: false,
        ocrRequired: false,
        ocrAttempted: false,
        warnings: ["Password-protected or encrypted PPTX cannot be extracted automatically."],
        errors,
        processedAt: new Date(),
      };
    }

    const notesByPath = new Map();
    const notesByIndex = new Map();
    const chartsByPath = new Map();
    const slideNoteTarget = new Map();
    const slideChartTargets = new Map();
    const slideHyperlinks = new Map();
    const parsedSlideEntries = [];
    const archiveStats = {};

    readZipXmlEntries(
      buffer,
      (name) =>
        /^ppt\/slides\/slide\d+\.xml$/i.test(name) ||
        /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name) ||
        /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/i.test(name) ||
        /^ppt\/charts\/chart\d+\.xml$/i.test(name),
      (entryName, xml) => {
        if (/^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(entryName)) {
          const noteText = extractDrawingMlText(xml).join(" ").trim();
          if (noteText) {
            notesByPath.set(entryName, noteText);
            const m = /notesSlide(\d+)\.xml$/i.exec(entryName);
            if (m) notesByIndex.set(parseInt(m[1], 10), noteText);
          }
          return;
        }
        if (/^ppt\/charts\/chart\d+\.xml$/i.test(entryName)) {
          const titleMatch = /<c:title\b[\s\S]*?<\/c:title>/i.exec(xml);
          if (titleMatch) {
            const cTitle = extractDrawingMlText(titleMatch[0]).join(" ").trim();
            if (cTitle) chartsByPath.set(entryName, cTitle);
          }
          return;
        }
        if (/^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/i.test(entryName)) {
          const rm = /slide(\d+)\.xml\.rels$/i.exec(entryName);
          if (!rm) return;
          const sFileIdx = parseInt(rm[1], 10);
          const relRegex = /<Relationship\b[^>]*>/gi;
          let match;
          while ((match = relRegex.exec(xml)) !== null) {
            const tag = match[0];
            const typeM = /\bType="([^"]+)"/i.exec(tag);
            const targetM = /\bTarget="([^"]+)"/i.exec(tag);
            if (!typeM || !targetM) continue;
            const target = targetM[1].replace(/^\.\.\//, "ppt/").replace(/^\/+/, "");
            if (/\/notesSlide$/i.test(typeM[1])) {
              slideNoteTarget.set(sFileIdx, target);
            } else if (/\/chart$/i.test(typeM[1])) {
              if (!slideChartTargets.has(sFileIdx)) slideChartTargets.set(sFileIdx, []);
              slideChartTargets.get(sFileIdx).push(target);
            } else if (/\/hyperlink$/i.test(typeM[1])) {
              const rawHref = decodeXmlEntities(targetM[1]).trim();
              if (/^https?:\/\//i.test(rawHref)) {
                if (!slideHyperlinks.has(sFileIdx)) slideHyperlinks.set(sFileIdx, []);
                const list = slideHyperlinks.get(sFileIdx);
                if (!list.includes(rawHref)) list.push(rawHref);
              }
            }
          }
          return;
        }
        if (/^ppt\/slides\/slide\d+\.xml$/i.test(entryName)) {
          const m = /slide(\d+)\.xml$/i.exec(entryName);
          const fileSlideIdx = m ? parseInt(m[1], 10) : parsedSlideEntries.length + 1;
          const spTreeMatch = /<p:spTree\b[^>]*>([\s\S]*?)<\/p:spTree>/i.exec(xml);
          const spTreeXml = spTreeMatch ? spTreeMatch[1] : xml;

          const imageCount = (xml.match(/<p:pic\b/gi) || []).length;
          const tableCount = (xml.match(/<a:tbl\b/gi) || []).length;
          const chartCount = (xml.match(/<c:chart\b/gi) || []).length;
          const groupCount = (spTreeXml.match(/<p:grpSp\b/gi) || []).length;

          let nonPhSpCount = 0;
          const spHeaderMatches = xml.match(/<p:nvSpPr\b[\s\S]*?<\/p:nvSpPr>/gi) || [];
          for (const nv of spHeaderMatches) {
            if (!/<p:ph\b/i.test(nv)) nonPhSpCount += 1;
          }
          const diagramCount = groupCount + nonPhSpCount;

          const visParts = [];
          if (imageCount) visParts.push(`${imageCount} image(s)`);
          if (chartCount) visParts.push(`${chartCount} chart(s)`);
          if (tableCount) visParts.push(`${tableCount} table(s)`);
          if (diagramCount >= 2) visParts.push(`diagram layout (${diagramCount} shapes)`);
          const visualDescription = visParts.length > 0 ? `Contains ${visParts.join(", ")}` : "";

          const nonTableXml = xml.replace(/<a:tbl\b[\s\S]*?<\/a:tbl>/g, "");
          const texts = extractDrawingMlText(nonTableXml);
          const headings = [];
          const titleShapeMatch = /<p:sp\b[\s\S]*?<p:ph\b[^>]*(?:type="(?:title|ctrTitle)"|idx="0")[\s\S]*?<\/p:sp>/i.exec(
            nonTableXml
          );
          if (titleShapeMatch) {
            const tTexts = extractDrawingMlText(titleShapeMatch[0]);
            if (tTexts.length > 0) headings.push(tTexts[0].slice(0, 140));
          } else if (texts.length > 0) {
            headings.push(texts[0].slice(0, 140));
          }

          const tableRowsText = [];
          const tables = [];
          const rowMatches = xml.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) || [];
          for (const rowXml of rowMatches) {
            const cellMatches = rowXml.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) || [];
            const rowCells = cellMatches
              .map((cXml) => extractDrawingMlText(cXml).join(" ").trim())
              .filter(Boolean);
            if (rowCells.length > 0) {
              tables.push(rowCells);
              tableRowsText.push(rowCells.join(" | "));
            }
          }

          parsedSlideEntries.push({
            name: entryName,
            fileSlideIdx,
            visualDescription,
            texts,
            headings,
            tableRowsText,
            tables,
            imageCount,
            chartCount,
          });
        }
      },
      archiveStats
    );

    const policy = getPptxArchivePolicy();
    const allSortedSlides = sortNumberedEntries(parsedSlideEntries);
    const slideEntries = allSortedSlides.slice(0, policy.maxSlides);
    if (allSortedSlides.length > policy.maxSlides) {
      warnings.push(
        `Presentation contains ${allSortedSlides.length} slides, exceeding the configured ${policy.maxSlides}-slide limit; only slides 1–${policy.maxSlides} were processed.`
      );
    }
    if (slideEntries.length === 0) {
      warnings.push("No slide XML entries could be parsed from this PPTX file. Original file preserved for manual review.");
    }

    const stripUrlsForProseCheck = (txt = "") =>
      String(txt || "").replace(/(?:https?:\/\/|www\.)\S+/gi, " ").trim();

    const structuredSlides = [];
    const slidePayloads = [];
    let totalProseChars = 0;

    slideEntries.forEach((entry, idx) => {
      const fileSlideIdx = entry.fileSlideIdx;
      const slideNum = idx + 1;
      for (const h of entry.headings) {
        slideTitles.push(h);
      }

      const chartTitles = [];
      for (const cPath of slideChartTargets.get(fileSlideIdx) || []) {
        const ct = chartsByPath.get(cPath);
        if (ct) chartTitles.push(ct);
      }

      const noteTarget = slideNoteTarget.get(fileSlideIdx);
      const noteText = (noteTarget && notesByPath.get(noteTarget)) || notesByIndex.get(fileSlideIdx) || "";
      if (noteText) notesIncluded = true;

      const hyperlinks = slideHyperlinks.get(fileSlideIdx) || [];
      const baseParts = [...entry.texts, ...entry.tableRowsText, ...chartTitles];
      const joinedBase = baseParts.join("\n").trim();
      const nonUrlProse = stripUrlsForProseCheck(
        noteText ? `${joinedBase}\n${noteText}` : joinedBase
      );
      totalProseChars += nonUrlProse.length;

      slidePayloads.push({
        entry,
        slideNum,
        chartTitles,
        noteText,
        hyperlinks,
        baseParts,
        joinedBase,
        nonUrlProse,
      });
    });

    const totalImageCount = slidePayloads.reduce((acc, p) => acc + Number(p.entry.imageCount || 0), 0);
    const hasGenuineText = totalProseChars > 20 || (totalProseChars > 0 && totalImageCount === 0);
    const slidesNeedingOcr = slidePayloads
      .filter((p) => Number(p.entry.imageCount || 0) > 0 && p.nonUrlProse.length < 150)
      .map((p) => p.slideNum);

    for (const p of slidePayloads) {
      const missingHrefs = hasGenuineText ? p.hyperlinks.filter((h) => !p.joinedBase.includes(h)) : [];
      const slideTextOnly = hasGenuineText
        ? [...p.baseParts, ...missingHrefs].join("\n").trim()
        : p.joinedBase;
      const parts = hasGenuineText
        ? [`[Slide ${p.slideNum}]`, ...p.baseParts, ...missingHrefs]
        : [`[Slide ${p.slideNum}]`, ...p.baseParts];
      if (p.noteText) parts.push(`[Speaker Notes]: ${p.noteText}`);
      if (
        hasGenuineText &&
        (p.baseParts.length > 0 || missingHrefs.length > 0 || p.noteText)
      ) {
        slideSections.push(parts.join("\n"));
      }

      structuredSlides.push({
        slideNumber: p.slideNum,
        text: slideTextOnly,
        hyperlinks: p.hyperlinks,
        visualDescription: p.entry.visualDescription,
        speakerNotes: p.noteText,
        extractionConfidence:
          p.nonUrlProse.length >= 35
            ? 0.92
            : p.nonUrlProse.length > 0 || p.entry.visualDescription
            ? 0.7
            : 0.25,
        hasDiagrams: Boolean(p.entry.visualDescription),
        headings: p.entry.headings,
        tables: p.entry.tables,
        imageCount: p.entry.imageCount,
        chartCount: p.entry.chartCount,
      });
    }

    const extractedText = hasGenuineText ? slideSections.join("\n\n").slice(0, 50000) : "";
    const imageHeavyNoText = !hasGenuineText && slideEntries.length > 0 && totalImageCount > 0;
    const status = hasGenuineText
      ? "completed"
      : imageHeavyNoText
      ? "unsupported_ocr"
      : slideEntries.length > 0
      ? "partial"
      : "failed";
    if (imageHeavyNoText) {
      warnings.push(
        `Slides contain ${totalImageCount} embedded image(s) with no meaningful selectable text (hyperlinks alone are not scored); image-slide OCR requires OCR tooling.`
      );
    } else if (status === "partial") {
      warnings.push("Slides appear blank or contain minimal selectable text.");
    }

    return {
      status,
      extractorSource: "node_pptx_cd",
      pageCount: slideEntries.length,
      charCount: extractedText.length,
      slideTitles: slideTitles.slice(0, 25),
      slides: structuredSlides,
      structuredMetadata: true,
      extractedText,
      extractedPreview: extractedText.slice(0, 1200),
      notesIncluded,
      ocrRequired: imageHeavyNoText,
      ocrRecommended: slidesNeedingOcr.length > 0,
      pagesRequiringOcr: slidesNeedingOcr,
      ocrAttempted: false,
      failureCode: imageHeavyNoText ? "ocr_disabled" : "",
      recoverable: imageHeavyNoText ? true : null,
      archiveStats,
      warnings,
      errors,
      processedAt: new Date(),
    };
  } catch (err) {
    errors.push(`PPTX parsing error: ${err.message}`);
    const failureCode = err?.failureCode || "corrupted_archive";
    const recoverable = typeof err?.recoverable === "boolean" ? err.recoverable : false;
    return {
      status: "failed",
      pageCount: 0,
      charCount: 0,
      slideTitles: [],
      extractedText: "",
      extractedPreview: "",
      notesIncluded: false,
      ocrRequired: false,
      ocrAttempted: false,
      failureCode,
      recoverable,
      archiveStats: {},
      warnings: ["Original PPTX preserved for human judge review despite extraction failure."],
      errors,
      processedAt: new Date(),
    };
  }
}

function extractLegacyPptBuffer(buffer) {
  const warnings = [
    "Legacy .ppt binary presentation uploaded. Extracted readable text segments; original file preserved for judges.",
  ];
  // Extract printable UTF-16LE and ASCII text chunks (min 5 chars)
  const asciiRuns = buffer.toString("latin1").match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?()/'%+-]{6,}/g) || [];
  const cleaned = [...new Set(asciiRuns.map((s) => s.trim()).filter((s) => !/^Root Entry|PowerPoint Document|SummaryInformation$/i.test(s)))]
    .slice(0, 250)
    .join("\n")
    .slice(0, 20000);

  return {
    status: cleaned.length > 30 ? "partial" : "partial",
    pageCount: 1,
    charCount: cleaned.length,
    slideTitles: [],
    extractedText: cleaned,
    extractedPreview: cleaned.slice(0, 1200),
    notesIncluded: false,
    ocrRequired: false,
    ocrAttempted: false,
    warnings,
    errors: [],
    processedAt: new Date(),
  };
}

function unescapePdfString(str = "") {
  return String(str)
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, " ")
    .replace(/\\t/g, " ")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractTextOperatorsFromPdfContent(content = "") {
  const segments = [];
  const textBlocks = content.match(/BT[\s\S]*?ET/g) || [content];
  for (const block of textBlocks) {
    // Match (text) Tj or [(t1) -10 (t2)] TJ
    const tjMatches = block.match(/\((?:\\.|[^\\()])*\)\s*Tj/g) || [];
    for (const m of tjMatches) {
      const inner = /^\(([\s\S]*)\)\s*Tj$/.exec(m);
      if (inner && inner[1]) {
        const t = unescapePdfString(inner[1]).trim();
        if (t) segments.push(t);
      }
    }
    const arrMatches = block.match(/\[[\s\S]*?\]\s*TJ/g) || [];
    for (const arr of arrMatches) {
      const pieces = [];
      const parenRe = /\((?:\\.|[^\\()])*\)/g;
      let pm;
      while ((pm = parenRe.exec(arr)) !== null) {
        pieces.push(unescapePdfString(pm[0].slice(1, -1)));
      }
      const joined = pieces.join("").trim();
      if (joined) segments.push(joined);
    }
  }
  return segments;
}

async function tryPdfOcrFallback(buffer) {
  // Best-effort OCR only if both pdftoppm & tesseract exist in host environment
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "hackhub-ocr-"));
  const pdfPath = path.join(tmpDir, "doc.pdf");
  const imgPrefix = path.join(tmpDir, "page");
  try {
    await fsp.writeFile(pdfPath, buffer);
    await execFileAsync("pdftoppm", ["-png", "-r", "150", pdfPath, imgPrefix], { timeout: 12000 });
    const files = (await fsp.readdir(tmpDir))
      .filter((f) => f.startsWith("page") && f.endsWith(".png"))
      .sort();
    const pages = [];
    for (let i = 0; i < Math.min(files.length, 15); i++) {
      const { stdout } = await execFileAsync(
        "tesseract",
        [path.join(tmpDir, files[i]), "stdout"],
        { timeout: 10000 }
      );
      if (stdout && stdout.trim()) {
        pages.push(`[Page ${i + 1} (OCR)]\n${stdout.trim()}`);
      }
    }
    return {
      attempted: true,
      available: true,
      text: pages.join("\n\n"),
      pageCount: files.length,
    };
  } catch (err) {
    return {
      attempted: err.code !== "ENOENT",
      available: false,
      text: "",
      pageCount: 0,
    };
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function normalizePdfNameEscapes(text = "") {
  if (!text || !text.includes("#")) return text;
  return String(text).replace(/#([0-9A-Fa-f]{2})/g, (_, hex) =>
    String.fromCharCode(parseInt(hex, 16))
  );
}

function extractPdfStreamDictNormalized(buffer, streamIdx) {
  const floor = Math.max(0, streamIdx - 32768);
  const prevEnd = buffer.lastIndexOf("endstream", Math.max(0, streamIdx - 1), "latin1");
  const searchFrom = Math.max(floor, prevEnd !== -1 ? prevEnd + 9 : floor);
  const prevObj = buffer.lastIndexOf("obj", Math.max(0, streamIdx - 1), "latin1");
  const dictStart = prevObj !== -1 && prevObj >= searchFrom ? prevObj : searchFrom;
  return normalizePdfNameEscapes(buffer.subarray(dictStart, streamIdx).toString("latin1"));
}

function scanPdfMetadata(buffer) {
  const CHUNK_SIZE = 256 * 1024;
  const OVERLAP = 256;
  const len = buffer.length;
  let hasEncrypt = false;
  let estimatedPages = 0;
  let hasObjectStreams = false;
  let hasImageStreams = false;
  let hasComplexEncoding = false;

  for (let pos = 0; pos < len; pos += CHUNK_SIZE) {
    const end = Math.min(len, pos + CHUNK_SIZE + OVERLAP);
    const windowStr = buffer.subarray(pos, end).toString("latin1");
    const limitOffset = pos + CHUNK_SIZE >= len ? windowStr.length : CHUNK_SIZE;

    const pageRe = /\/Type\s*\/Page\b(?!s)/g;
    let m;
    while ((m = pageRe.exec(windowStr)) !== null) {
      if (m.index < limitOffset) estimatedPages += 1;
    }

    if (!hasEncrypt && /\/Encrypt\b/.test(normalizePdfNameEscapes(windowStr))) hasEncrypt = true;
    if (!hasObjectStreams && /\/ObjStm\b/.test(windowStr)) hasObjectStreams = true;
    if (!hasImageStreams && /\/Subtype\s*\/Image\b/.test(windowStr)) hasImageStreams = true;
    if (
      !hasComplexEncoding &&
      /\/ToUnicode\b|\/CIDFont|\/Subtype\s*\/Type0\b|<[0-9A-Fa-f]{4,}>\s*Tj/.test(windowStr)
    ) {
      hasComplexEncoding = true;
    }
  }

  return {
    hasEncrypt,
    estimatedPages: estimatedPages || 1,
    hasObjectStreams,
    hasImageStreams,
    hasComplexEncoding,
  };
}

function buildFailedPdfResult(errors, warnings = []) {
  return {
    status: "failed",
    extractorSource: "node_basic_pdf",
    pageCount: 0,
    charCount: 0,
    slideTitles: [],
    extractedText: "",
    extractedPreview: "",
    notesIncluded: false,
    ocrRequired: false,
    ocrAttempted: false,
    warnings,
    errors,
    processedAt: new Date(),
  };
}

function isZlibLimitError(err) {
  const msg = String(err && err.message ? err.message : err);
  return (
    (err && err.code === "ERR_BUFFER_TOO_LARGE") ||
    /buffer length|output length|maxOutputLength|too large|decompression|bomb|ratio/i.test(msg)
  );
}

async function extractPdfBuffer(buffer) {
  const warnings = [];
  const errors = [];

  if (!buffer || buffer.length === 0) {
    return buildFailedPdfResult(["Uploaded PDF file is empty (0 bytes)."], [
      "Original PDF preserved for manual review.",
    ]);
  }

  const MAX_PDF_STREAM_BYTES = 10 * 1024 * 1024;
  const MAX_PDF_TOTAL_BYTES = 25 * 1024 * 1024;
  const MAX_PDF_COMPRESSION_RATIO = 100;

  const meta = scanPdfMetadata(buffer);

  // Detect encrypted/password-protected PDF cleanly
  if (meta.hasEncrypt) {
    warnings.push(
      "PDF appears password-protected or encrypted; automated text extraction was skipped. Original PDF preserved for judge review."
    );
    return buildFailedPdfResult(["Encrypted or password-protected PDF"], warnings);
  }

  let estimatedPages = meta.estimatedPages;
  const { hasObjectStreams, hasImageStreams, hasComplexEncoding } = meta;

  const extractedPages = [];
  let pagesWithText = 0;
  let totalDecompressed = 0;
  // Scan PDF streams and decompress FlateDecode with strict per-stream, cumulative, and ratio limits
  let cursor = 0;
  let streamIndex = 0;
  while (cursor < buffer.length) {
    const streamIdx = buffer.indexOf("stream", cursor, "latin1");
    if (streamIdx === -1) break;

    let dataStart = streamIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a) dataStart += 1;
    else if (buffer[dataStart] === 0x0d) dataStart += 1;
    else {
      cursor = streamIdx + 6;
      continue;
    }

    const endIdx = buffer.indexOf("endstream", dataStart, "latin1");
    if (endIdx === -1) break;

    const dictWindow = extractPdfStreamDictNormalized(buffer, streamIdx);
    const streamBytes = buffer.subarray(dataStart, endIdx);

    const remainingTotal = MAX_PDF_TOTAL_BYTES - totalDecompressed;
    if (remainingTotal <= 0) {
      return buildFailedPdfResult(
        ["PDF exceeds cumulative stream decompression limit (25 MB; potential decompression bomb)."],
        ["Original PDF rejected due to unsafe decompression volume."]
      );
    }
    const streamCap = Math.min(MAX_PDF_STREAM_BYTES, remainingTotal);

    const isDeclaredFlate =
      /\/FlateDecode\b/.test(dictWindow) ||
      /\/ObjStm\b/.test(dictWindow) ||
      /\/Filter\s*(?:\[[^\]]*)?\d+\s+\d+\s+R/.test(dictWindow);
    const hasZlibHdr =
      streamBytes.length >= 2 &&
      (streamBytes[0] & 0x0f) === 8 &&
      streamBytes[0] >> 4 <= 7 &&
      (((streamBytes[0] << 8) + streamBytes[1]) % 31 === 0) &&
      !/\/(DCTDecode|JPXDecode)\b/.test(dictWindow);

    let decodedText = "";
    if (isDeclaredFlate || hasZlibHdr) {
      let inflated = null;
      let bombErr = null;
      try {
        inflated = zlib.inflateSync(streamBytes, { maxOutputLength: streamCap });
      } catch (err1) {
        if (isZlibLimitError(err1)) {
          bombErr = new Error(
            "PDF stream exceeds per-stream or cumulative decompression limit (10 MB/25 MB; potential decompression bomb)."
          );
        } else if (isDeclaredFlate) {
          try {
            inflated = zlib.inflateRawSync(streamBytes, { maxOutputLength: streamCap });
          } catch (err2) {
            if (isZlibLimitError(err2)) {
              bombErr = new Error(
                "PDF stream exceeds per-stream or cumulative decompression limit (10 MB/25 MB; potential decompression bomb)."
              );
            }
          }
        }
      }

      if (bombErr) {
        return buildFailedPdfResult(
          [bombErr.message],
          ["Original PDF rejected due to unsafe stream decompression."]
        );
      }

      if (inflated) {
        if (
          inflated.length > 256 * 1024 &&
          inflated.length / Math.max(1, streamBytes.length) > MAX_PDF_COMPRESSION_RATIO
        ) {
          inflated = null;
          return buildFailedPdfResult(
            ["PDF stream exceeds safe compression ratio (>100x; potential decompression bomb)."],
            ["Original PDF rejected due to unsafe stream compression ratio."]
          );
        }
        if (totalDecompressed + inflated.length > MAX_PDF_TOTAL_BYTES) {
          inflated = null;
          return buildFailedPdfResult(
            ["PDF exceeds cumulative stream decompression limit (25 MB; potential decompression bomb)."],
            ["Original PDF rejected due to unsafe cumulative decompression."]
          );
        }
        totalDecompressed += inflated.length;
        if (
          totalDecompressed > 4 * 1024 * 1024 &&
          totalDecompressed / Math.max(1, buffer.length) > MAX_PDF_COMPRESSION_RATIO
        ) {
          inflated = null;
          return buildFailedPdfResult(
            ["PDF exceeds cumulative compression ratio limit (>100x; potential decompression bomb)."],
            ["Original PDF rejected due to unsafe cumulative compression ratio."]
          );
        }
        if (!/\/Image\b/.test(dictWindow) && pagesWithText < 50) {
          decodedText = inflated.toString("latin1");
        }
        inflated = null;
      } else {
        totalDecompressed += streamBytes.length;
      }
    } else {
      if (totalDecompressed + streamBytes.length > MAX_PDF_TOTAL_BYTES) {
        return buildFailedPdfResult(
          ["PDF exceeds cumulative stream size limit (25 MB)."],
          ["Original PDF rejected due to excessive stream size."]
        );
      }
      totalDecompressed += streamBytes.length;
      if (!/\/Image\b/.test(dictWindow) && pagesWithText < 50) {
        decodedText = streamBytes.subarray(0, streamCap).toString("latin1");
      }
    }

    if (decodedText && (decodedText.includes("BT") || decodedText.includes("Tj") || decodedText.includes("TJ"))) {
      const segs = extractTextOperatorsFromPdfContent(decodedText);
      if (segs.length > 0) {
        streamIndex += 1;
        pagesWithText += 1;
        if (extractedPages.join("\n\n").length < 50000) {
          extractedPages.push(`[Page ${streamIndex}]\n${segs.join(" ")}`);
        }
      }
    }
    decodedText = "";

    cursor = endIdx + 9;
  }

  let fullText = extractedPages.join("\n\n").slice(0, 50000);
  let ocrRequired = fullText.trim().length < 25;
  let ocrAttempted = false;
  let ocrSucceeded = false;

  if (ocrRequired || pagesWithText < estimatedPages || hasObjectStreams || hasComplexEncoding) {
    const ocrResult = await tryPdfOcrFallback(buffer);
    ocrAttempted = ocrResult.attempted;
    if (ocrResult.text && ocrResult.text.trim().length > fullText.trim().length) {
      fullText = ocrResult.text.slice(0, 50000);
      if (ocrResult.pageCount > 0) estimatedPages = ocrResult.pageCount;
      ocrRequired = false;
      ocrSucceeded = true;
    } else if (!ocrResult.available && ocrRequired) {
      warnings.push(
        "This PDF appears scanned or contains minimal selectable text, and server OCR tools are not available. Original PDF has been preserved for judges and will not be auto-rejected."
      );
    }
  }

  const isPartialPdf =
    !ocrSucceeded &&
    (pagesWithText < estimatedPages ||
      hasObjectStreams ||
      hasComplexEncoding ||
      (hasImageStreams && fullText.trim().length < Math.max(200, estimatedPages * 80)) ||
      (estimatedPages > 1 && fullText.trim().length < estimatedPages * 80));

  if (isPartialPdf && fullText.trim().length > 25) {
    warnings.push(
      "Basic server PDF scan captured partial text or complex streams; deep Python pypdf/OCR extraction is required during evaluation."
    );
  }

  const status =
    fullText.trim().length > 25 && !isPartialPdf
      ? "completed"
      : ocrRequired && !fullText.trim()
      ? "unsupported_ocr"
      : "partial";

  return {
    status,
    extractorSource: "node_basic_pdf",
    pageCount: Math.max(estimatedPages, extractedPages.length || 1),
    charCount: fullText.length,
    slideTitles: [],
    extractedText: fullText,
    extractedPreview: fullText.slice(0, 1200),
    notesIncluded: false,
    ocrRequired: Boolean(ocrRequired || isPartialPdf),
    ocrAttempted,
    warnings,
    errors,
    processedAt: new Date(),
  };
}

const TOPIC_KEYWORDS = {
  "Problem Statement": ["problem", "challenge", "pain point", "issue", "gap", "burden"],
  "Proposed Solution": ["solution", "propose", "platform", "system", "approach", "product"],
  "Innovation & Uniqueness": ["innovat", "novel", "unique", "differentiat", "advantage"],
  "Target Users & Impact": ["user", "customer", "audience", "impact", "adoption", "beneficiar"],
  "Technical Approach": ["architecture", "pipeline", "algorithm", "backend", "api", "design", "model"],
  "Technology Stack": ["react", "node", "python", "fastapi", "mongo", "postgres", "pytorch", "aws", "docker", "stack"],
  "Expected Outcome": ["outcome", "metric", "validation", "benchmark", "result", "milestone", "kpi"],
};

function enrichStructuredExtraction(result) {
  const txt = String(result.extractedText || "");
  const isFailed = result.status === "failed" || !txt.trim();
  const low = txt.toLowerCase();
  const missingSections = [];
  if (!isFailed) {
    for (const [topic, kws] of Object.entries(TOPIC_KEYWORDS)) {
      if (!kws.some((kw) => low.includes(kw))) {
        missingSections.push(topic);
      }
    }
  }

  let slides = Array.isArray(result.slides) && result.slides.length > 0 ? result.slides : [];
  if (slides.length === 0) {
    const chunks = txt.split(/(?=\[(?:Slide|Page)\s+\d+\])/g).map((s) => s.trim()).filter(Boolean);
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      const m = /^\[(?:Slide|Page)\s+(\d+)\]\s*([\s\S]*)$/.exec(ch);
      if (!m && chunks.some((c) => /^\[(?:Slide|Page)\s+\d+\]/.test(c))) {
        continue;
      }
      const num = m ? parseInt(m[1], 10) : i + 1;
      const body = m ? m[2].trim() : ch;
      slides.push({
        slideNumber: num,
        text: body,
        visualDescription: "",
        extractionConfidence: body.length >= 30 ? 0.9 : 0.6,
      });
    }
  }

  return {
    ...result,
    documentStatus:
      result.status === "completed"
        ? "processed"
        : result.status === "failed"
        ? "failed"
        : "partial",
    slides,
    missingSections,
    extractionVersion: "doc-intel-v2.0",
  };
}

function extractDocxBuffer(buffer) {
  try {
    const docEntries = readZipXmlEntries(buffer, (name) => name === "word/document.xml");
    if (!docEntries || docEntries.length === 0) {
      return {
        status: "failed",
        pageCount: 0,
        charCount: 0,
        slideTitles: [],
        extractedText: "",
        extractedPreview: "",
        notesIncluded: false,
        ocrRequired: false,
        ocrAttempted: false,
        warnings: [],
        errors: ["DOCX archive contained no readable word/document.xml content."],
        processedAt: new Date(),
      };
    }

    const xml = docEntries[0].xml || "";
    const paragraphs = [];
    const pRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
    let pm;
    while ((pm = pRegex.exec(xml)) !== null) {
      const tRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
      const runs = [];
      let tm;
      while ((tm = tRegex.exec(pm[1])) !== null) {
        runs.push(decodeXmlEntities(tm[1]));
      }
      const line = runs.join("").replace(/\s+/g, " ").trim();
      if (line) paragraphs.push(line);
    }

    const fullText = paragraphs.join("\n").trim();
    return {
      status: fullText ? "completed" : "partial",
      pageCount: Math.max(1, Math.ceil(paragraphs.length / 20)),
      charCount: fullText.length,
      slideTitles: paragraphs.slice(0, 5),
      extractedText: fullText,
      extractedPreview: fullText.slice(0, 1200),
      notesIncluded: false,
      ocrRequired: false,
      ocrAttempted: false,
      warnings: fullText ? [] : ["No readable paragraphs extracted from DOCX."],
      errors: [],
      processedAt: new Date(),
    };
  } catch (err) {
    return {
      status: "failed",
      pageCount: 0,
      charCount: 0,
      slideTitles: [],
      extractedText: "",
      extractedPreview: "",
      notesIncluded: false,
      ocrRequired: false,
      ocrAttempted: false,
      warnings: [],
      errors: [`DOCX extraction failed: ${err.message}`],
      processedAt: new Date(),
    };
  }
}

async function processPresentationDocument(fileType, buffer) {
  if (fileType === "pptx") return enrichStructuredExtraction(extractPptxBuffer(buffer));
  if (fileType === "ppt") return enrichStructuredExtraction(extractLegacyPptBuffer(buffer));
  if (fileType === "pdf") return enrichStructuredExtraction(await extractPdfBuffer(buffer));
  if (fileType === "docx") return enrichStructuredExtraction(extractDocxBuffer(buffer));
  return {
    status: "failed",
    documentStatus: "failed",
    pageCount: 0,
    charCount: 0,
    slideTitles: [],
    slides: [],
    missingSections: [],
    extractionVersion: "doc-intel-v2.0",
    extractedText: "",
    extractedPreview: "",
    notesIncluded: false,
    ocrRequired: false,
    ocrAttempted: false,
    warnings: [],
    errors: [`Unsupported format: ${fileType}`],
    processedAt: new Date(),
  };
}

module.exports = {
  processPresentationDocument,
  extractPptxBuffer,
  extractPdfBuffer,
  extractLegacyPptBuffer,
  extractDocxBuffer,
};
