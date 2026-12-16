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
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Minimal ZIP central-directory / local-header reader using Node zlib.
 * Extracts requested XML entries (e.g., ppt/slides/slide1.xml, ppt/notesSlides/notesSlide1.xml).
 */
function readZipXmlEntries(buffer, nameFilter) {
  const entries = [];
  // Scan local file headers PK\x03\x04
  let pos = 0;
  while (pos + 30 < buffer.length) {
    const idx = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), pos);
    if (idx === -1 || idx + 30 > buffer.length) break;

    const flags = buffer.readUInt16LE(idx + 6);
    const method = buffer.readUInt16LE(idx + 8);
    let compSize = buffer.readUInt32LE(idx + 18);
    const nameLen = buffer.readUInt16LE(idx + 26);
    const extraLen = buffer.readUInt16LE(idx + 28);
    const nameStart = idx + 30;
    const dataStart = nameStart + nameLen + extraLen;

    if (dataStart > buffer.length) break;

    const entryName = buffer.subarray(nameStart, nameStart + nameLen).toString("utf8");

    // If data descriptor bit is set and compSize is 0, find next PK header as boundary fallback
    if ((flags & 0x08) !== 0 && compSize === 0) {
      const nextSig = buffer.indexOf(Buffer.from([0x50, 0x4b]), dataStart);
      if (nextSig !== -1) {
        compSize = Math.max(0, nextSig - dataStart);
      }
    }

    const dataEnd = Math.min(buffer.length, dataStart + compSize);
    if (nameFilter(entryName) && compSize > 0) {
      const compressed = buffer.subarray(dataStart, dataEnd);
      try {
        let contentBuf = null;
        if (method === 0) {
          contentBuf = compressed;
        } else if (method === 8) {
          contentBuf = zlib.inflateRawSync(compressed);
        }
        if (contentBuf) {
          entries.push({ name: entryName, xml: contentBuf.toString("utf8") });
        }
      } catch (_) {
        // Ignore single entry decompression glitches and continue
      }
    }

    pos = Math.max(idx + 4, dataEnd);
  }
  return entries;
}

function extractDrawingMlText(xml = "") {
  const texts = [];
  const regex = /<a:t[^>]*>([\s\S]*?)<\/a:t>/g;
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

    const slideEntries = sortNumberedEntries(
      readZipXmlEntries(buffer, (name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    );
    const noteEntries = sortNumberedEntries(
      readZipXmlEntries(buffer, (name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name))
    );

    if (slideEntries.length === 0) {
      warnings.push("No slide XML entries could be parsed from this PPTX file. Original file preserved for manual review.");
    }

    const notesByIndex = new Map();
    for (const note of noteEntries) {
      const m = /notesSlide(\d+)\.xml$/i.exec(note.name);
      if (m) {
        const noteText = extractDrawingMlText(note.xml).join(" ").trim();
        if (noteText) {
          notesByIndex.set(parseInt(m[1], 10), noteText);
        }
      }
    }

    slideEntries.forEach((entry, idx) => {
      const m = /slide(\d+)\.xml$/i.exec(entry.name);
      const slideNum = m ? parseInt(m[1], 10) : idx + 1;
      const nonTableXml = entry.xml.replace(/<a:tbl\b[\s\S]*?<\/a:tbl>/g, "");
      const texts = extractDrawingMlText(nonTableXml);
      if (texts.length > 0) {
        slideTitles.push(texts[0].slice(0, 140));
      }
      const tableRows = [];
      const rowMatches = entry.xml.match(/<a:tr\b[\s\S]*?<\/a:tr>/g) || [];
      for (const rowXml of rowMatches) {
        const cellMatches = rowXml.match(/<a:tc\b[\s\S]*?<\/a:tc>/g) || [];
        const rowCells = cellMatches
          .map((cXml) => extractDrawingMlText(cXml).join(" ").trim())
          .filter(Boolean);
        if (rowCells.length > 0) {
          tableRows.push(rowCells.join(" | "));
        }
      }
      const noteText = notesByIndex.get(slideNum);
      if (noteText) notesIncluded = true;
      const parts = [`[Slide ${slideNum}]`, ...texts, ...tableRows];
      if (noteText) parts.push(`[Speaker Notes]: ${noteText}`);
      if (texts.length > 0 || tableRows.length > 0 || noteText) {
        slideSections.push(parts.join("\n"));
      }
    });

    const extractedText = slideSections.join("\n\n").slice(0, 50000);
    const status =
      extractedText.length > 20
        ? "completed"
        : slideEntries.length > 0
        ? "partial"
        : "failed";
    if (status === "partial") {
      warnings.push("Slides appear image-heavy or contain minimal selectable text.");
    }

    return {
      status,
      pageCount: slideEntries.length,
      charCount: extractedText.length,
      slideTitles: slideTitles.slice(0, 25),
      extractedText,
      extractedPreview: extractedText.slice(0, 1200),
      notesIncluded,
      ocrRequired: false,
      ocrAttempted: false,
      warnings,
      errors,
      processedAt: new Date(),
    };
  } catch (err) {
    errors.push(`PPTX parsing error: ${err.message}`);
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

async function extractPdfBuffer(buffer) {
  const warnings = [];
  const errors = [];
  const rawLatin = buffer.toString("latin1");

  // Detect encrypted/password-protected PDF cleanly
  if (/\/Encrypt\b/.test(rawLatin)) {
    warnings.push(
      "PDF appears password-protected or encrypted; automated text extraction was skipped. Original PDF preserved for judge review."
    );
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
      warnings,
      errors: ["Encrypted or password-protected PDF"],
      processedAt: new Date(),
    };
  }

  // Estimate page count from /Type /Page tokens
  const pageTokens = rawLatin.match(/\/Type\s*\/Page\b(?!s)/g) || [];
  let estimatedPages = pageTokens.length || 1;

  const extractedPages = [];
  // Scan PDF streams and decompress FlateDecode where present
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

    const dictWindow = buffer
      .subarray(Math.max(0, streamIdx - 250), streamIdx)
      .toString("latin1");
    const streamBytes = buffer.subarray(dataStart, endIdx);

    let decodedText = "";
    if (/\/FlateDecode\b/.test(dictWindow)) {
      try {
        decodedText = zlib.inflateSync(streamBytes).toString("latin1");
      } catch (_) {
        try {
          decodedText = zlib.inflateRawSync(streamBytes).toString("latin1");
        } catch (_) {}
      }
    } else if (!/\/Image\b/.test(dictWindow)) {
      decodedText = streamBytes.toString("latin1");
    }

    if (decodedText && (decodedText.includes("BT") || decodedText.includes("Tj") || decodedText.includes("TJ"))) {
      const segs = extractTextOperatorsFromPdfContent(decodedText);
      if (segs.length > 0) {
        streamIndex += 1;
        extractedPages.push(`[Page ${streamIndex}]\n${segs.join(" ")}`);
      }
    }

    cursor = endIdx + 9;
  }

  let fullText = extractedPages.join("\n\n").slice(0, 50000);
  let ocrRequired = fullText.trim().length < 25;
  let ocrAttempted = false;

  if (ocrRequired) {
    const ocrResult = await tryPdfOcrFallback(buffer);
    ocrAttempted = ocrResult.attempted;
    if (ocrResult.text && ocrResult.text.trim().length > fullText.trim().length) {
      fullText = ocrResult.text.slice(0, 50000);
      if (ocrResult.pageCount > 0) estimatedPages = ocrResult.pageCount;
      ocrRequired = false;
    } else if (!ocrResult.available) {
      warnings.push(
        "This PDF appears scanned or contains minimal selectable text, and server OCR tools are not available. Original PDF has been preserved for judges and will not be auto-rejected."
      );
    }
  }

  const status =
    fullText.trim().length > 25
      ? "completed"
      : ocrRequired
      ? "unsupported_ocr"
      : "partial";

  return {
    status,
    pageCount: Math.max(estimatedPages, extractedPages.length || 1),
    charCount: fullText.length,
    slideTitles: [],
    extractedText: fullText,
    extractedPreview: fullText.slice(0, 1200),
    notesIncluded: false,
    ocrRequired,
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

  const slides = [];
  const chunks = txt.split(/(?=\[(?:Slide|Page)\s+\d+\])/g).map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const m = /^\[(?:Slide|Page)\s+(\d+)\]\s*([\s\S]*)$/.exec(ch);
    const num = m ? parseInt(m[1], 10) : i + 1;
    const body = m ? m[2].trim() : ch;
    slides.push({
      slideNumber: num,
      text: body,
      visualDescription: "",
      extractionConfidence: body.length >= 30 ? 0.9 : 0.6,
    });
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
