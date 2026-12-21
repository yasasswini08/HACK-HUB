// =============================================
//   HackHub AI — Presentation Visual Preview Renderer
// =============================================
// Generates standalone visual slide previews (SVG slides + manifest) from
// authentic uploaded .pptx files without relying on LibreOffice or external
// cloud APIs, keeping them compatible with Node/Render & Vercel production.
//
// Resources stay strictly separated:
//   1. Original uploaded PPT/PPTX/PDF (never modified or replaced)
//   2. Visual preview assets (SVG slides / converted PDF) stored separately
//   3. AI-extracted text (unchanged in documentProcessor.js)
// =============================================

const zlib = require("zlib");
const fs = require("fs");
const fsp = fs.promises;
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);

const PREVIEW_RENDERER_VERSION = 1;
const MAX_PREVIEW_SLIDES = 80;
const EMU_PER_INCH = 914400;
const PX_PER_INCH = 96;

function resolvePreviewMaxEntries() {
  const parsed = Number(process.env.MAX_PPTX_ZIP_ENTRIES);
  return Number.isFinite(parsed) && parsed >= 50 && parsed <= 50000 ? Math.floor(parsed) : 5000;
}

function isUnsafePreviewEntryPath(rawName = "") {
  if (!rawName || typeof rawName !== "string" || rawName.includes("\0")) return true;
  if (rawName.includes("\\") || rawName.startsWith("/") || /^[A-Za-z]:/.test(rawName)) return true;
  const parts = rawName.split("/");
  if (parts.some((p) => p === ".." || p === ".")) return true;
  const norm = path.posix.normalize(rawName).replace(/^\.?\//, "");
  return !norm || norm.startsWith("..") || norm.startsWith("/");
}

const MIME_BY_IMAGE_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
};

const DEFAULT_THEME_COLORS = {
  dk1: "#111827",
  lt1: "#FFFFFF",
  dk2: "#1F2937",
  lt2: "#F1F5F9",
  accent1: "#2563EB",
  accent2: "#EA580C",
  accent3: "#16A34A",
  accent4: "#7C3AED",
  accent5: "#0891B2",
  accent6: "#D97706",
  hlink: "#2563EB",
  folHlink: "#7C3AED",
  tx1: "#111827",
  tx2: "#334155",
  bg1: "#FFFFFF",
  bg2: "#F8FAFC",
};

// =============================================
// 1. Reliable ZIP Central Directory Reader
// =============================================
function parseZipEntries(buffer) {
  const entries = new Map();
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return entries;
  const maxEntries = resolvePreviewMaxEntries();

  // Locate End of Central Directory (PK\x05\x06) scanning backwards from EOF
  const maxScan = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= maxScan; i--) {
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

  if (eocdOffset !== -1) {
    const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
    if (totalEntries !== 0xffff && totalEntries > maxEntries) {
      throw new Error(`Uploaded PPTX archive contains too many entries (${totalEntries} > ${maxEntries}).`);
    }
    const cdSize = buffer.readUInt32LE(eocdOffset + 12);
    const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
    const cdEnd = Math.min(buffer.length, cdOffset + cdSize);

    let pos = cdOffset;
    while (pos + 46 <= cdEnd) {
      if (
        buffer[pos] !== 0x50 ||
        buffer[pos + 1] !== 0x4b ||
        buffer[pos + 2] !== 0x01 ||
        buffer[pos + 3] !== 0x02
      ) {
        break;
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

      const fileName = buffer.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
      pos += 46 + nameLen + extraLen + commentLen;

      if ((flags & 0x01) !== 0) {
        throw new Error("Uploaded PPTX archive contains encrypted entries.");
      }
      if (isUnsafePreviewEntryPath(fileName) || (((externalAttr >>> 16) & 0o170000) === 0o120000)) {
        throw new Error(`Uploaded PPTX archive rejected due to unsafe entry path '${fileName}'.`);
      }

      if (localHeaderOffset + 30 > buffer.length) continue;
      if (
        buffer[localHeaderOffset] !== 0x50 ||
        buffer[localHeaderOffset + 1] !== 0x4b ||
        buffer[localHeaderOffset + 2] !== 0x03 ||
        buffer[localHeaderOffset + 3] !== 0x04
      ) {
        continue;
      }

      const lhNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const lhExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = Math.min(buffer.length, dataStart + compSize);

      entries.set(fileName, {
        name: fileName,
        method,
        compSize,
        uncompSize,
        dataStart,
        dataEnd,
      });
      if (entries.size > maxEntries) {
        throw new Error(`Uploaded PPTX archive contains too many entries (${entries.size} > ${maxEntries}).`);
      }
    }
  }

  // Fallback scanner for minimal ZIP buffers without central directory (e.g. unit fixtures)
  if (entries.size === 0) {
    let pos = 0;
    while (pos + 30 < buffer.length) {
      const idx = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), pos);
      if (idx === -1 || idx + 30 > buffer.length) break;
      const flags = buffer.readUInt16LE(idx + 6);
      const method = buffer.readUInt16LE(idx + 8);
      let compSize = buffer.readUInt32LE(idx + 18);
      const uncompSize = buffer.readUInt32LE(idx + 22);
      const nameLen = buffer.readUInt16LE(idx + 26);
      const extraLen = buffer.readUInt16LE(idx + 28);
      const dataStart = idx + 30 + nameLen + extraLen;
      if (dataStart > buffer.length) break;
      const fileName = buffer.subarray(idx + 30, idx + 30 + nameLen).toString("utf8");
      if ((flags & 0x01) !== 0) {
        throw new Error("Uploaded PPTX archive contains encrypted entries.");
      }
      if (isUnsafePreviewEntryPath(fileName)) {
        throw new Error(`Uploaded PPTX archive rejected due to unsafe entry path '${fileName}'.`);
      }

      if ((flags & 0x08) !== 0 && compSize === 0) {
        const nextSig = buffer.indexOf(Buffer.from([0x50, 0x4b]), dataStart);
        if (nextSig !== -1) compSize = Math.max(0, nextSig - dataStart);
      }

      const dataEnd = Math.min(buffer.length, dataStart + compSize);
      entries.set(fileName, {
        name: fileName,
        method,
        compSize,
        uncompSize,
        dataStart,
        dataEnd,
      });
      if (entries.size > maxEntries) {
        throw new Error(`Uploaded PPTX archive contains too many entries (${entries.size} > ${maxEntries}).`);
      }
      pos = Math.max(idx + 4, dataEnd);
    }
  }

  return entries;
}

function readZipEntryBuffer(zipBuffer, entries, entryName) {
  const cleanName = String(entryName || "").replace(/^\/+/, "");
  const meta = entries.get(cleanName);
  if (!meta) return null;
  const slice = zipBuffer.subarray(meta.dataStart, meta.dataEnd);
  try {
    if (meta.method === 0) return Buffer.from(slice);
    if (meta.method === 8) return zlib.inflateRawSync(slice, { maxOutputLength: 25 * 1024 * 1024 });
  } catch (_) {
    return null;
  }
  return null;
}

function readZipEntryText(zipBuffer, entries, entryName) {
  const buf = readZipEntryBuffer(zipBuffer, entries, entryName);
  return buf ? buf.toString("utf8") : null;
}

// =============================================
// 2. Lightweight Recursive XML Parser
// =============================================
function decodeXmlEntities(str = "") {
  return String(str)
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function escapeXml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function parseAttributes(attrStr = "") {
  const attrs = {};
  const attrRe = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = attrRe.exec(attrStr)) !== null) {
    attrs[m[1]] = decodeXmlEntities(m[2] !== undefined ? m[2] : m[3]);
  }
  return attrs;
}

function parseXmlTree(xmlString = "") {
  const xml = String(xmlString || "");
  const root = { tag: "#root", attrs: {}, children: [], text: "" };
  const stack = [root];

  let pos = 0;
  while (pos < xml.length) {
    const lt = xml.indexOf("<", pos);
    if (lt === -1) {
      const tail = xml.slice(pos);
      if (tail) stack[stack.length - 1].text += decodeXmlEntities(tail);
      break;
    }

    if (lt > pos) {
      stack[stack.length - 1].text += decodeXmlEntities(xml.slice(pos, lt));
    }

    if (xml.startsWith("<!--", lt)) {
      const endComment = xml.indexOf("-->", lt + 4);
      pos = endComment === -1 ? xml.length : endComment + 3;
      continue;
    }

    if (xml.startsWith("<![CDATA[", lt)) {
      const endCdata = xml.indexOf("]]>", lt + 9);
      if (endCdata === -1) break;
      stack[stack.length - 1].text += xml.slice(lt + 9, endCdata);
      pos = endCdata + 3;
      continue;
    }

    if (xml.startsWith("<?", lt) || xml.startsWith("<!", lt)) {
      const gt = xml.indexOf(">", lt + 2);
      pos = gt === -1 ? xml.length : gt + 1;
      continue;
    }

    const gt = xml.indexOf(">", lt + 1);
    if (gt === -1) break;

    const rawTag = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!rawTag) continue;

    if (rawTag.startsWith("/")) {
      const closeName = rawTag.slice(1).trim();
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeName) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const inner = selfClosing ? rawTag.slice(0, -1).trim() : rawTag;
    const spaceIdx = inner.search(/\s/);
    const tagName = spaceIdx === -1 ? inner : inner.slice(0, spaceIdx);
    const attrStr = spaceIdx === -1 ? "" : inner.slice(spaceIdx + 1);
    const node = {
      tag: tagName,
      local: tagName.includes(":") ? tagName.split(":")[1] : tagName,
      attrs: parseAttributes(attrStr),
      children: [],
      text: "",
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
  }

  return root;
}

function findChild(node, localName) {
  if (!node || !Array.isArray(node.children)) return null;
  return node.children.find((c) => c.local === localName || c.tag === localName) || null;
}

function findChildren(node, localName) {
  if (!node || !Array.isArray(node.children)) return [];
  return node.children.filter((c) => c.local === localName || c.tag === localName);
}

function findDeepAll(node, localName, out = []) {
  if (!node || !Array.isArray(node.children)) return out;
  for (const child of node.children) {
    if (child.local === localName || child.tag === localName) {
      out.push(child);
    }
    findDeepAll(child, localName, out);
  }
  return out;
}

function collectNodeText(node) {
  if (!node) return "";
  let out = node.text || "";
  for (const ch of node.children || []) {
    out += collectNodeText(ch);
  }
  return out;
}

// =============================================
// 3. OOXML Path, Relationship & Color Helpers
// =============================================
function resolveZipRelativePath(baseFile, target) {
  if (!target) return "";
  if (target.startsWith("/")) return target.replace(/^\/+/, "");
  const baseDir = path.posix.dirname(baseFile);
  return path.posix.normalize(path.posix.join(baseDir, target)).replace(/^\/+/, "");
}

function parseRelationships(zipBuffer, entries, partPath) {
  const dir = path.posix.dirname(partPath);
  const base = path.posix.basename(partPath);
  const relsPath = dir === "." ? `_rels/${base}.rels` : `${dir}/_rels/${base}.rels`;
  const relsXml = readZipEntryText(zipBuffer, entries, relsPath);
  const map = new Map();
  if (!relsXml) return map;

  const tree = parseXmlTree(relsXml);
  for (const rel of findDeepAll(tree, "Relationship")) {
    const id = rel.attrs.Id;
    const type = rel.attrs.Type || "";
    const target = rel.attrs.Target || "";
    const targetMode = rel.attrs.TargetMode || "";
    if (!id || !target || targetMode === "External") continue;
    map.set(id, {
      id,
      type,
      target: resolveZipRelativePath(partPath, target),
    });
  }
  return map;
}

function hexToRgb(hex) {
  const clean = String(hex || "").replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 0, g: 0, b: 0 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r, g, b) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

function applyColorTransforms(hex, colorNode) {
  let { r, g, b } = hexToRgb(hex);
  let alpha = 1;

  for (const child of colorNode?.children || []) {
    const val = Number(child.attrs?.val);
    if (Number.isNaN(val)) continue;
    const pct = val / 100000;
    switch (child.local) {
      case "tint":
        r = r + (255 - r) * pct;
        g = g + (255 - g) * pct;
        b = b + (255 - b) * pct;
        break;
      case "shade":
        r = r * pct;
        g = g * pct;
        b = b * pct;
        break;
      case "lumMod":
        r = r * pct;
        g = g * pct;
        b = b * pct;
        break;
      case "lumOff":
        r = r + 255 * pct;
        g = g + 255 * pct;
        b = b + 255 * pct;
        break;
      case "alpha":
        alpha = Math.max(0, Math.min(1, pct));
        break;
      default:
        break;
    }
  }

  return { color: rgbToHex(r, g, b), opacity: alpha };
}

function resolveColorNode(colorNode, themeColors, phColor = null) {
  if (!colorNode) return null;

  const srgb = findChild(colorNode, "srgbClr");
  if (srgb && srgb.attrs.val) {
    return applyColorTransforms(`#${srgb.attrs.val}`, srgb);
  }

  const scheme = findChild(colorNode, "schemeClr");
  if (scheme && scheme.attrs.val) {
    const key = scheme.attrs.val;
    const baseHex = key === "phClr" && phColor ? phColor : themeColors[key] || "#334155";
    return applyColorTransforms(baseHex, scheme);
  }

  const sys = findChild(colorNode, "sysClr");
  if (sys && (sys.attrs.lastClr || sys.attrs.val)) {
    const raw = sys.attrs.lastClr || (sys.attrs.val === "windowText" ? "111827" : "FFFFFF");
    return applyColorTransforms(`#${raw}`, sys);
  }

  const prst = findChild(colorNode, "prstClr");
  if (prst && prst.attrs.val) {
    const presetMap = {
      black: "#000000",
      white: "#FFFFFF",
      red: "#DC2626",
      blue: "#2563EB",
      green: "#16A34A",
      yellow: "#EAB308",
      orange: "#EA580C",
      gray: "#6B7280",
      grey: "#6B7280",
      darkGray: "#374151",
      lightGray: "#D1D5DB",
    };
    const hex = presetMap[prst.attrs.val] || "#334155";
    return applyColorTransforms(hex, prst);
  }

  return null;
}

function parseThemeColors(zipBuffer, entries, themePath = "ppt/theme/theme1.xml") {
  const colors = { ...DEFAULT_THEME_COLORS };
  const themeXml = readZipEntryText(zipBuffer, entries, themePath);
  if (!themeXml) return colors;

  const tree = parseXmlTree(themeXml);
  const clrScheme = findDeepAll(tree, "clrScheme")[0];
  if (!clrScheme) return colors;

  for (const child of clrScheme.children || []) {
    const resolved = resolveColorNode(child, colors);
    if (resolved?.color) {
      colors[child.local] = resolved.color;
    }
  }
  colors.tx1 = colors.dk1;
  colors.tx2 = colors.dk2;
  colors.bg1 = colors.lt1;
  colors.bg2 = colors.lt2;
  return colors;
}

// =============================================
// 4. Fill, Border & Transform Resolvers
// =============================================
function getMediaDataUri(zipBuffer, entries, relsMap, rId) {
  if (!rId || !relsMap) return null;
  const rel = relsMap.get(rId);
  if (!rel?.target) return null;
  const buf = readZipEntryBuffer(zipBuffer, entries, rel.target);
  if (!buf) return null;
  const ext = path.posix.extname(rel.target).toLowerCase().replace(/^\./, "");
  const mime = MIME_BY_IMAGE_EXT[ext] || "image/png";
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function extractFillDef(containerNode, themeColors, relsMap, zipBuffer, entries, defsList, defIdPrefix, phColor = null) {
  if (!containerNode) return { type: "none" };
  if (findChild(containerNode, "noFill")) return { type: "none" };

  const solid = findChild(containerNode, "solidFill");
  if (solid) {
    const resolved = resolveColorNode(solid, themeColors, phColor);
    if (resolved) return { type: "solid", color: resolved.color, opacity: resolved.opacity };
  }

  const grad = findChild(containerNode, "gradFill");
  if (grad) {
    const gsLst = findChild(grad, "gsLst");
    const stops = findChildren(gsLst, "gs")
      .map((gs) => {
        const offset = Math.max(0, Math.min(100, (Number(gs.attrs.pos || 0) / 100000) * 100));
        const res = resolveColorNode(gs, themeColors, phColor) || { color: "#FFFFFF", opacity: 1 };
        return { offset, color: res.color, opacity: res.opacity };
      })
      .sort((a, b) => a.offset - b.offset);

    if (stops.length > 0) {
      const lin = findChild(grad, "lin");
      const angleDeg = lin?.attrs?.ang ? Number(lin.attrs.ang) / 60000 : 90;
      const rad = (angleDeg * Math.PI) / 180;
      const x1 = 50 - Math.cos(rad) * 50;
      const y1 = 50 - Math.sin(rad) * 50;
      const x2 = 50 + Math.cos(rad) * 50;
      const y2 = 50 + Math.sin(rad) * 50;
      const gradId = `${defIdPrefix}_g_${defsList.length}`;
      const stopsXml = stops
        .map(
          (s) =>
            `<stop offset="${s.offset.toFixed(1)}%" stop-color="${s.color}" stop-opacity="${s.opacity.toFixed(2)}"/>`
        )
        .join("");
      defsList.push(
        `<linearGradient id="${gradId}" x1="${x1.toFixed(1)}%" y1="${y1.toFixed(1)}%" x2="${x2.toFixed(1)}%" y2="${y2.toFixed(1)}%">${stopsXml}</linearGradient>`
      );
      return { type: "gradient", id: gradId };
    }
  }

  const blipFill = findChild(containerNode, "blipFill");
  if (blipFill) {
    const blip = findChild(blipFill, "blip");
    const embedId = blip?.attrs?.["r:embed"] || blip?.attrs?.embed;
    const dataUri = getMediaDataUri(zipBuffer, entries, relsMap, embedId);
    if (dataUri) return { type: "image", dataUri };
  }

  return null;
}

function parseXfrmBox(xfrmNode, scaleX, scaleY) {
  if (!xfrmNode) return null;
  const off = findChild(xfrmNode, "off");
  const ext = findChild(xfrmNode, "ext");
  if (!off || !ext) return null;
  const x = (Number(off.attrs.x || 0) / EMU_PER_INCH) * PX_PER_INCH * scaleX;
  const y = (Number(off.attrs.y || 0) / EMU_PER_INCH) * PX_PER_INCH * scaleY;
  const w = (Number(ext.attrs.cx || 0) / EMU_PER_INCH) * PX_PER_INCH * scaleX;
  const h = (Number(ext.attrs.cy || 0) / EMU_PER_INCH) * PX_PER_INCH * scaleY;
  const rot = xfrmNode.attrs?.rot ? Number(xfrmNode.attrs.rot) / 60000 : 0;
  const chOff = findChild(xfrmNode, "chOff");
  const chExt = findChild(xfrmNode, "chExt");
  return {
    x,
    y,
    w,
    h,
    rot,
    rawX: Number(off.attrs.x || 0),
    rawY: Number(off.attrs.y || 0),
    rawW: Number(ext.attrs.cx || 0),
    rawH: Number(ext.attrs.cy || 0),
    chOffX: chOff ? Number(chOff.attrs.x || 0) : null,
    chOffY: chOff ? Number(chOff.attrs.y || 0) : null,
    chExtW: chExt ? Number(chExt.attrs.cx || 0) : null,
    chExtH: chExt ? Number(chExt.attrs.cy || 0) : null,
  };
}

function buildPlaceholderLookup(tree) {
  const byType = new Map();
  const byIdx = new Map();
  const spTree = findDeepAll(tree, "spTree")[0];
  if (!spTree) return { byType, byIdx };

  for (const sp of findChildren(spTree, "sp")) {
    const nvSpPr = findChild(sp, "nvSpPr");
    const nvPr = findChild(nvSpPr, "nvPr");
    const ph = findChild(nvPr, "ph");
    if (!ph) continue;
    const spPr = findChild(sp, "spPr");
    const xfrm = findChild(spPr, "xfrm");
    const txBody = findChild(sp, "txBody");
    const entry = { xfrm, txBody, spPr, phType: ph.attrs.type || "body" };
    if (ph.attrs.idx !== undefined) byIdx.set(String(ph.attrs.idx), entry);
    if (ph.attrs.type) byType.set(String(ph.attrs.type), entry);
  }
  return { byType, byIdx };
}

// =============================================
// 5. Text Layout & SVG Typography Rendering
// =============================================
function wrapTextLines(text, maxCharsPerLine) {
  const limit = Math.max(8, Math.floor(maxCharsPerLine));
  const rawSegments = String(text || "").split("\n");
  const lines = [];

  for (const seg of rawSegments) {
    const words = seg.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= limit) {
        current += " " + word;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

function renderTextBodySvg(txBody, box, options = {}) {
  const {
    themeColors,
    placeholderType = "",
    scaleX = 1,
    defaultColor = "#111827",
    clipId = "",
  } = options;
  if (!txBody || !box || box.w <= 2 || box.h <= 2) return "";

  const bodyPr = findChild(txBody, "bodyPr");
  const padL = bodyPr?.attrs?.lIns !== undefined ? (Number(bodyPr.attrs.lIns) / EMU_PER_INCH) * PX_PER_INCH * scaleX : 8;
  const padR = bodyPr?.attrs?.rIns !== undefined ? (Number(bodyPr.attrs.rIns) / EMU_PER_INCH) * PX_PER_INCH * scaleX : 8;
  const padT = bodyPr?.attrs?.tIns !== undefined ? (Number(bodyPr.attrs.tIns) / EMU_PER_INCH) * PX_PER_INCH * scaleX : 5;
  const padB = bodyPr?.attrs?.bIns !== undefined ? (Number(bodyPr.attrs.bIns) / EMU_PER_INCH) * PX_PER_INCH * scaleX : 5;
  const anchor = bodyPr?.attrs?.anchor || (placeholderType.includes("Title") ? "ctr" : "t");

  const innerW = Math.max(12, box.w - padL - padR);
  const innerH = Math.max(12, box.h - padT - padB);

  const isTitle = placeholderType === "title" || placeholderType === "ctrTitle";
  const isSubTitle = placeholderType === "subTitle";
  const defaultPt = isTitle ? 32 : isSubTitle ? 18 : 14;

  const paragraphs = findChildren(txBody, "p");
  if (paragraphs.length === 0) return "";

  const renderedBlocks = [];
  let autoNumCounter = 0;

  for (const p of paragraphs) {
    const pPr = findChild(p, "pPr");
    const algn = pPr?.attrs?.algn || (placeholderType === "ctrTitle" || placeholderType === "subTitle" ? "ctr" : "l");
    const lvl = Number(pPr?.attrs?.lvl || 0);
    const hasBuNone = Boolean(findChild(pPr, "buNone"));
    const buCharNode = findChild(pPr, "buChar");
    const buAutoNumNode = findChild(pPr, "buAutoNum");

    let bulletPrefix = "";
    if (!hasBuNone) {
      if (buCharNode?.attrs?.char) {
        bulletPrefix = `${buCharNode.attrs.char} `;
      } else if (buAutoNumNode) {
        autoNumCounter += 1;
        bulletPrefix = `${autoNumCounter}. `;
      } else if (lvl > 0 || (placeholderType === "body" && paragraphs.length > 1)) {
        bulletPrefix = "• ";
      }
    }

    const runs = findChildren(p, "r");
    const brs = findChildren(p, "br");
    const flds = findChildren(p, "fld");

    // Extract combined run style metadata + text segments
    let maxFontPt = 0;
    let firstStyle = null;
    let combinedText = "";

    for (const ch of p.children || []) {
      if (ch.local === "r" || ch.local === "fld") {
        const rPr = findChild(ch, "rPr");
        const tNode = findChild(ch, "t");
        const txt = tNode ? collectNodeText(tNode) : "";
        if (!txt) continue;

        const pt = rPr?.attrs?.sz ? Number(rPr.attrs.sz) / 100 : defaultPt;
        if (pt > maxFontPt) maxFontPt = pt;

        if (!firstStyle) {
          const fillNode = findChild(rPr, "solidFill");
          const colorRes = fillNode ? resolveColorNode(fillNode, themeColors) : null;
          const latin = findChild(rPr, "latin");
          firstStyle = {
            pt,
            bold: rPr?.attrs?.b === "1" || (isTitle && rPr?.attrs?.b !== "0"),
            italic: rPr?.attrs?.i === "1",
            underline: rPr?.attrs?.u && rPr.attrs.u !== "none",
            color: colorRes?.color || defaultColor,
            opacity: colorRes?.opacity ?? 1,
            fontFamily: latin?.attrs?.typeface || "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
          };
        }
        combinedText += txt;
      } else if (ch.local === "br") {
        combinedText += "\n";
      }
    }

    if (!combinedText.trim() && brs.length === 0 && flds.length === 0 && runs.length === 0) {
      continue;
    }

    const defRPr = findChild(pPr, "defRPr");
    const fontPt = maxFontPt || (defRPr?.attrs?.sz ? Number(defRPr.attrs.sz) / 100 : defaultPt);
    const fontPx = Math.max(8, fontPt * scaleX * 1.08);
    const lineHeight = fontPx * 1.28;
    const style = firstStyle || {
      pt: fontPt,
      bold: isTitle,
      italic: false,
      underline: false,
      color: (findChild(defRPr, "solidFill") && resolveColorNode(findChild(defRPr, "solidFill"), themeColors)?.color) || defaultColor,
      opacity: 1,
      fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    };

    const indentPx = lvl * 14 * scaleX;
    const availW = Math.max(12, innerW - indentPx);
    const approxCharW = fontPx * (style.bold ? 0.56 : 0.52);
    const maxChars = Math.max(8, Math.floor(availW / Math.max(4, approxCharW)));
    const fullParagraph = bulletPrefix + combinedText;
    const wrapped = wrapTextLines(fullParagraph, maxChars);

    renderedBlocks.push({
      wrapped,
      fontPx,
      lineHeight,
      algn,
      indentPx,
      style,
      spaceBefore: paragraphs.indexOf(p) > 0 ? fontPx * 0.25 : 0,
    });
  }

  if (renderedBlocks.length === 0) return "";

  const totalTextHeight = renderedBlocks.reduce(
    (sum, b) => sum + b.spaceBefore + b.wrapped.length * b.lineHeight,
    0
  );

  // Scale down cleanly if text overflows box height vertically
  let fitScale = 1;
  if (totalTextHeight > innerH && totalTextHeight > 0) {
    fitScale = Math.max(0.62, innerH / totalTextHeight);
  }

  let curY = box.y + padT;
  const scaledHeight = totalTextHeight * fitScale;
  if (anchor === "ctr") {
    curY = box.y + padT + Math.max(0, (innerH - scaledHeight) / 2);
  } else if (anchor === "b") {
    curY = box.y + padT + Math.max(0, innerH - scaledHeight);
  }

  const svgPieces = [];
  for (const blk of renderedBlocks) {
    const fSize = blk.fontPx * fitScale;
    const lHeight = blk.lineHeight * fitScale;
    curY += blk.spaceBefore * fitScale;

    let textX = box.x + padL + blk.indentPx;
    let textAnchor = "start";
    if (blk.algn === "ctr") {
      textX = box.x + padL + innerW / 2;
      textAnchor = "middle";
    } else if (blk.algn === "r") {
      textX = box.x + box.w - padR;
      textAnchor = "end";
    }

    for (const line of blk.wrapped) {
      curY += fSize * 0.92;
      if (curY <= box.y + box.h + 4) {
        const dec = blk.style.underline ? ' text-decoration="underline"' : "";
        const wt = blk.style.bold ? "700" : "400";
        const fstyle = blk.style.italic ? "italic" : "normal";
        svgPieces.push(
          `<text x="${textX.toFixed(1)}" y="${curY.toFixed(1)}" text-anchor="${textAnchor}" font-family="${escapeXml(
            blk.style.fontFamily
          )}, sans-serif" font-size="${fSize.toFixed(1)}" font-weight="${wt}" font-style="${fstyle}" fill="${
            blk.style.color
          }" fill-opacity="${blk.style.opacity}"${dec}>${escapeXml(line)}</text>`
        );
      }
      curY += lHeight - fSize * 0.92;
    }
  }

  if (clipId) {
    return `<g clip-path="url(#${clipId})">${svgPieces.join("")}</g>`;
  }
  return svgPieces.join("");
}

// =============================================
// 6. Vector Geometry, Table & Chart Rendering
// =============================================
function renderShapeGeometrySvg(prst, box, spPr, fillAttr, strokeAttr, defsList, shapeKey) {
  const { x, y, w, h } = box;
  const avLst = findChild(findChild(spPr, "prstGeom"), "avLst");
  const gd = findChild(avLst, "gd");
  const adj = gd?.attrs?.fmla ? Number(gd.attrs.fmla.replace(/^val\s+/i, "")) : null;

  switch (prst) {
    case "roundRect": {
      const ratio = adj !== null && !Number.isNaN(adj) ? Math.min(0.5, adj / 100000) : 0.08;
      const rx = Math.max(2, Math.min(w, h) * ratio);
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="${rx.toFixed(
        1
      )}" ${fillAttr} ${strokeAttr}/>`;
    }
    case "ellipse":
      return `<ellipse cx="${(x + w / 2).toFixed(1)}" cy="${(y + h / 2).toFixed(1)}" rx="${(w / 2).toFixed(
        1
      )}" ry="${(h / 2).toFixed(1)}" ${fillAttr} ${strokeAttr}/>`;
    case "triangle":
      return `<polygon points="${(x + w / 2).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + h).toFixed(
        1
      )} ${x.toFixed(1)},${(y + h).toFixed(1)}" ${fillAttr} ${strokeAttr}/>`;
    case "diamond":
      return `<polygon points="${(x + w / 2).toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + h / 2).toFixed(
        1
      )} ${(x + w / 2).toFixed(1)},${(y + h).toFixed(1)} ${x.toFixed(1)},${(y + h / 2).toFixed(
        1
      )}" ${fillAttr} ${strokeAttr}/>`;
    case "rightArrow": {
      const headW = Math.min(w * 0.45, h * 0.7);
      const shaftTop = y + h * 0.24;
      const shaftBot = y + h * 0.76;
      const neckX = x + w - headW;
      return `<polygon points="${x.toFixed(1)},${shaftTop.toFixed(1)} ${neckX.toFixed(1)},${shaftTop.toFixed(
        1
      )} ${neckX.toFixed(1)},${y.toFixed(1)} ${(x + w).toFixed(1)},${(y + h / 2).toFixed(1)} ${neckX.toFixed(1)},${(
        y + h
      ).toFixed(1)} ${neckX.toFixed(1)},${shaftBot.toFixed(1)} ${x.toFixed(1)},${shaftBot.toFixed(
        1
      )}" ${fillAttr} ${strokeAttr}/>`;
    }
    case "leftArrow": {
      const headW = Math.min(w * 0.45, h * 0.7);
      const shaftTop = y + h * 0.24;
      const shaftBot = y + h * 0.76;
      const neckX = x + headW;
      return `<polygon points="${(x + w).toFixed(1)},${shaftTop.toFixed(1)} ${neckX.toFixed(1)},${shaftTop.toFixed(
        1
      )} ${neckX.toFixed(1)},${y.toFixed(1)} ${x.toFixed(1)},${(y + h / 2).toFixed(1)} ${neckX.toFixed(1)},${(
        y + h
      ).toFixed(1)} ${neckX.toFixed(1)},${shaftBot.toFixed(1)} ${(x + w).toFixed(1)},${shaftBot.toFixed(
        1
      )}" ${fillAttr} ${strokeAttr}/>`;
    }
    case "line":
    case "straightConnector1": {
      const flipH = findChild(spPr, "xfrm")?.attrs?.flipH === "1";
      const flipV = findChild(spPr, "xfrm")?.attrs?.flipV === "1";
      const x1 = flipH ? x + w : x;
      const x2 = flipH ? x : x + w;
      const y1 = flipV ? y + h : y;
      const y2 = flipV ? y : y + h;
      const ln = findChild(spPr, "ln");
      const tailEnd = findChild(ln, "tailEnd");
      let markerAttr = "";
      if (tailEnd && tailEnd.attrs.type && tailEnd.attrs.type !== "none") {
        const markerId = `${shapeKey}_arr`;
        const strokeColorMatch = /stroke="([^"]+)"/.exec(strokeAttr);
        const markerColor = strokeColorMatch ? strokeColorMatch[1] : "#334155";
        defsList.push(
          `<marker id="${markerId}" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><polygon points="0 0, 6 3, 0 6" fill="${markerColor}"/></marker>`
        );
        markerAttr = ` marker-end="url(#${markerId})"`;
      }
      return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(
        1
      )}" ${strokeAttr}${markerAttr}/>`;
    }
    default:
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(
        1
      )}" ${fillAttr} ${strokeAttr}/>`;
  }
}

function renderTableSvg(tblNode, box, themeColors, scaleX) {
  if (!tblNode || !box) return "";
  const tblGrid = findChild(tblNode, "tblGrid");
  const gridCols = findChildren(tblGrid, "gridCol");
  const rows = findChildren(tblNode, "tr");
  if (gridCols.length === 0 || rows.length === 0) return "";

  const totalColRaw = gridCols.reduce((sum, c) => sum + Math.max(1, Number(c.attrs.w || 1)), 0);
  const colWidths = gridCols.map((c) => (Math.max(1, Number(c.attrs.w || 1)) / totalColRaw) * box.w);

  const totalRowRaw = rows.reduce((sum, r) => sum + Math.max(1, Number(r.attrs.h || 1)), 0);
  const rowHeights = rows.map((r) => (Math.max(1, Number(r.attrs.h || 1)) / totalRowRaw) * box.h);

  const pieces = [];
  let curY = box.y;

  for (let rIdx = 0; rIdx < rows.length; rIdx++) {
    const tr = rows[rIdx];
    const rowH = rowHeights[rIdx];
    const cells = findChildren(tr, "tc");
    let curX = box.x;

    for (let cIdx = 0; cIdx < cells.length && cIdx < colWidths.length; cIdx++) {
      const tc = cells[cIdx];
      const cellW = colWidths[cIdx];

      // Skip covered merged cells cleanly
      if (tc.attrs.hMerge === "1" || tc.attrs.vMerge === "1") {
        curX += cellW;
        continue;
      }

      const gridSpan = Math.max(1, Number(tc.attrs.gridSpan || 1));
      const rowSpan = Math.max(1, Number(tc.attrs.rowSpan || 1));
      let spanW = 0;
      for (let s = 0; s < gridSpan && cIdx + s < colWidths.length; s++) spanW += colWidths[cIdx + s];
      let spanH = 0;
      for (let s = 0; s < rowSpan && rIdx + s < rowHeights.length; s++) spanH += rowHeights[rIdx + s];

      const tcPr = findChild(tc, "tcPr");
      const solid = findChild(tcPr, "solidFill");
      const resolvedFill = solid ? resolveColorNode(solid, themeColors) : null;
      const defaultBandFill = rIdx === 0 ? themeColors.accent1 : rIdx % 2 === 1 ? "#F8FAFC" : "#FFFFFF";
      const fillColor = resolvedFill?.color || defaultBandFill;
      const defaultTextColor =
        !resolvedFill && rIdx === 0 ? "#FFFFFF" : "#111827";

      pieces.push(
        `<rect x="${curX.toFixed(1)}" y="${curY.toFixed(1)}" width="${spanW.toFixed(1)}" height="${spanH.toFixed(
          1
        )}" fill="${fillColor}" stroke="#CBD5E1" stroke-width="1"/>`
      );

      const txBody = findChild(tc, "txBody");
      if (txBody) {
        pieces.push(
          renderTextBodySvg(txBody, { x: curX, y: curY, w: spanW, h: spanH }, {
            themeColors,
            scaleX,
            defaultColor: defaultTextColor,
          })
        );
      }
      curX += cellW;
    }
    curY += rowH;
  }

  return pieces.join("");
}

function renderChartSvg(chartXml, box, themeColors, scaleX) {
  if (!chartXml || !box || box.w < 40 || box.h < 40) return "";
  const tree = parseXmlTree(chartXml);

  const titleNode = findDeepAll(tree, "title")[0];
  const chartTitle = titleNode ? findDeepAll(titleNode, "t").map((t) => collectNodeText(t)).join(" ").trim() : "";

  const barChart = findDeepAll(tree, "barChart")[0];
  const lineChart = findDeepAll(tree, "lineChart")[0];
  const pieChart = findDeepAll(tree, "pieChart")[0] || findDeepAll(tree, "doughnutChart")[0];
  const areaChart = findDeepAll(tree, "areaChart")[0];

  const chartNode = barChart || lineChart || pieChart || areaChart;
  if (!chartNode) return "";

  const seriesNodes = findChildren(chartNode, "ser");
  const seriesData = seriesNodes.slice(0, 6).map((ser, sIdx) => {
    const txNode = findChild(ser, "tx");
    const serName = findDeepAll(txNode, "v")[0] ? collectNodeText(findDeepAll(txNode, "v")[0]) : `Series ${sIdx + 1}`;
    const catNode = findChild(ser, "cat");
    const cats = findDeepAll(catNode, "v").map((v) => collectNodeText(v));
    const valNode = findChild(ser, "val");
    const vals = findDeepAll(valNode, "v").map((v) => Number(collectNodeText(v)) || 0);
    const spPr = findChild(ser, "spPr");
    const customFill = spPr ? resolveColorNode(findChild(spPr, "solidFill"), themeColors)?.color : null;
    const palette = [
      themeColors.accent1,
      themeColors.accent2,
      themeColors.accent3,
      themeColors.accent4,
      themeColors.accent5,
      themeColors.accent6,
    ];
    return {
      name: serName,
      cats,
      vals,
      color: customFill || palette[sIdx % palette.length],
    };
  });

  if (seriesData.length === 0 || seriesData.every((s) => s.vals.length === 0)) return "";

  const categories = seriesData[0].cats.length > 0 ? seriesData[0].cats : seriesData[0].vals.map((_, i) => `#${i + 1}`);
  const pieces = [];

  // Card frame
  pieces.push(
    `<rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(1)}" height="${box.h.toFixed(
      1
    )}" rx="6" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1"/>`
  );

  const pad = 16 * scaleX;
  const headerH = chartTitle ? 26 * scaleX : 10;
  const legendH = seriesData.length > 1 ? 22 * scaleX : 10;
  if (chartTitle) {
    pieces.push(
      `<text x="${(box.x + box.w / 2).toFixed(1)}" y="${(box.y + 20 * scaleX).toFixed(
        1
      )}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${(13 * scaleX).toFixed(
        1
      )}" font-weight="700" fill="#1E293B">${escapeXml(chartTitle)}</text>`
    );
  }

  const plotX = box.x + pad + 26;
  const plotY = box.y + headerH + 8;
  const plotW = Math.max(40, box.w - pad * 2 - 30);
  const plotH = Math.max(40, box.h - headerH - legendH - 34);

  if (pieChart) {
    const vals = seriesData[0].vals;
    const total = vals.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const cx = box.x + box.w / 2;
    const cy = plotY + plotH / 2;
    const r = Math.max(18, Math.min(plotW, plotH) * 0.42);
    const piePalette = [
      themeColors.accent1,
      themeColors.accent2,
      themeColors.accent3,
      themeColors.accent4,
      themeColors.accent5,
      themeColors.accent6,
    ];
    let angle = -Math.PI / 2;
    vals.forEach((v, idx) => {
      const slice = (Math.max(0, v) / total) * Math.PI * 2;
      if (slice <= 0) return;
      const x1 = cx + r * Math.cos(angle);
      const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(angle + slice);
      const y2 = cy + r * Math.sin(angle + slice);
      const large = slice > Math.PI ? 1 : 0;
      const color = piePalette[idx % piePalette.length];
      pieces.push(
        `<path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r.toFixed(1)} ${r.toFixed(
          1
        )} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" fill="${color}" stroke="#FFFFFF" stroke-width="1.5"/>`
      );
      angle += slice;
    });
  } else {
    // Bar / Line / Area chart
    const allVals = seriesData.flatMap((s) => s.vals);
    const maxVal = Math.max(1, ...allVals);

    // Axes & subtle gridlines
    for (let g = 0; g <= 4; g++) {
      const gy = plotY + (plotH * g) / 4;
      const valLabel = Math.round(maxVal * (1 - g / 4));
      pieces.push(
        `<line x1="${plotX.toFixed(1)}" y1="${gy.toFixed(1)}" x2="${(plotX + plotW).toFixed(1)}" y2="${gy.toFixed(
          1
        )}" stroke="#E2E8F0" stroke-width="1"/>`
      );
      pieces.push(
        `<text x="${(plotX - 4).toFixed(1)}" y="${(gy + 3).toFixed(
          1
        )}" text-anchor="end" font-family="monospace" font-size="9" fill="#64748B">${valLabel}</text>`
      );
    }

    const catCount = Math.max(1, categories.length);
    const groupW = plotW / catCount;

    if (lineChart || areaChart) {
      seriesData.forEach((ser) => {
        const pts = ser.vals.map((v, idx) => {
          const px = plotX + groupW * idx + groupW / 2;
          const py = plotY + plotH - (Math.max(0, v) / maxVal) * plotH;
          return { px, py };
        });
        if (pts.length > 0) {
          const d = pts.map((p, idx) => `${idx === 0 ? "M" : "L"} ${p.px.toFixed(1)} ${p.py.toFixed(1)}`).join(" ");
          pieces.push(`<path d="${d}" fill="none" stroke="${ser.color}" stroke-width="2.5"/>`);
          pts.forEach((p) => {
            pieces.push(`<circle cx="${p.px.toFixed(1)}" cy="${p.py.toFixed(1)}" r="3.5" fill="${ser.color}"/>`);
          });
        }
      });
    } else {
      const serCount = seriesData.length;
      const barW = Math.max(6, Math.min(34, (groupW * 0.72) / serCount));
      const groupInnerW = barW * serCount;
      seriesData.forEach((ser, sIdx) => {
        ser.vals.forEach((v, idx) => {
          const hVal = Math.max(2, (Math.max(0, v) / maxVal) * plotH);
          const bx = plotX + groupW * idx + (groupW - groupInnerW) / 2 + sIdx * barW;
          const by = plotY + plotH - hVal;
          pieces.push(
            `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${(barW - 1.5).toFixed(1)}" height="${hVal.toFixed(
              1
            )}" rx="2" fill="${ser.color}"/>`
          );
        });
      });
    }

    categories.forEach((cat, idx) => {
      const cx = plotX + groupW * idx + groupW / 2;
      pieces.push(
        `<text x="${cx.toFixed(1)}" y="${(plotY + plotH + 14).toFixed(
          1
        )}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" fill="#475569">${escapeXml(
          String(cat).slice(0, 14)
        )}</text>`
      );
    });
  }

  return pieces.join("");
}

// =============================================
// 7. Full Slide Rendering Pipeline (.pptx -> SVG[])
// =============================================
function renderShapeTreeNodes(spTreeNode, ctx) {
  if (!spTreeNode) return "";
  const {
    themeColors,
    relsMap,
    zipBuffer,
    entries,
    scaleX,
    scaleY,
    defsList,
    slideKey,
    layoutPh,
    masterPh,
    transformBox = (box) => box,
    isMasterOrLayout = false,
  } = ctx;

  const svgParts = [];

  for (let idx = 0; idx < (spTreeNode.children || []).length; idx++) {
    const node = spTreeNode.children[idx];

    if (node.local === "grpSp") {
      const grpSpPr = findChild(node, "grpSpPr");
      const grpXfrm = parseXfrmBox(findChild(grpSpPr, "xfrm"), scaleX, scaleY);
      const childCtx = {
        ...ctx,
        transformBox: (childBox) => {
          const parentBox = grpXfrm;
          if (!parentBox || parentBox.chExtW === null || !parentBox.chExtW || !parentBox.chExtH) {
            return transformBox(childBox);
          }
          // Map child coordinates from group space into slide space
          const gx =
            parentBox.x +
            ((childBox.rawX - (parentBox.chOffX || 0)) / parentBox.chExtW) * parentBox.w;
          const gy =
            parentBox.y +
            ((childBox.rawY - (parentBox.chOffY || 0)) / parentBox.chExtH) * parentBox.h;
          const gw = (childBox.rawW / parentBox.chExtW) * parentBox.w;
          const gh = (childBox.rawH / parentBox.chExtH) * parentBox.h;
          return transformBox({ ...childBox, x: gx, y: gy, w: gw, h: gh });
        },
      };
      svgParts.push(renderShapeTreeNodes(node, childCtx));
      continue;
    }

    if (node.local === "sp" || node.local === "cxnSp") {
      const nvPrWrap = findChild(node, node.local === "cxnSp" ? "nvCxnSpPr" : "nvSpPr");
      const nvPr = findChild(nvPrWrap, "nvPr");
      const ph = findChild(nvPr, "ph");

      // Skip master/layout editable placeholder frames when rendering background layer
      if (isMasterOrLayout && ph) {
        continue;
      }

      const spPr = findChild(node, "spPr");
      let phFallback = null;
      if (ph) {
        phFallback =
          (ph.attrs.idx !== undefined && layoutPh?.byIdx.get(String(ph.attrs.idx))) ||
          (ph.attrs.type && layoutPh?.byType.get(String(ph.attrs.type))) ||
          (ph.attrs.idx !== undefined && masterPh?.byIdx.get(String(ph.attrs.idx))) ||
          (ph.attrs.type && masterPh?.byType.get(String(ph.attrs.type))) ||
          null;
      }

      const rawXfrm = findChild(spPr, "xfrm") || phFallback?.xfrm;
      let box = parseXfrmBox(rawXfrm, scaleX, scaleY);
      if (!box) {
        // Fallback bounding box for minimal XML placeholders without explicit <a:xfrm>
        if (ph) {
          const isTit = ph.attrs.type === "title" || ph.attrs.type === "ctrTitle";
          box = {
            x: ctx.slideW * 0.06,
            y: isTit ? ctx.slideH * 0.08 : ctx.slideH * 0.25,
            w: ctx.slideW * 0.88,
            h: isTit ? ctx.slideH * 0.16 : ctx.slideH * 0.62,
            rot: 0,
            rawX: 0,
            rawY: 0,
            rawW: 0,
            rawH: 0,
          };
        } else {
          continue;
        }
      }
      box = transformBox(box);

      const styleNode = findChild(node, "style");
      const fillRef = findChild(styleNode, "fillRef");
      const lnRef = findChild(styleNode, "lnRef");
      const fillRefColor = fillRef ? resolveColorNode(fillRef, themeColors) : null;
      const lnRefColor = lnRef ? resolveColorNode(lnRef, themeColors) : null;

      let fillDef = extractFillDef(
        spPr,
        themeColors,
        relsMap,
        zipBuffer,
        entries,
        defsList,
        `${slideKey}_sp_${idx}`
      );
      if (!fillDef && fillRef && fillRef.attrs.idx !== "0" && fillRefColor) {
        fillDef = { type: "solid", color: fillRefColor.color, opacity: fillRefColor.opacity };
      }
      if (!fillDef && phFallback?.spPr) {
        fillDef = extractFillDef(
          phFallback.spPr,
          themeColors,
          relsMap,
          zipBuffer,
          entries,
          defsList,
          `${slideKey}_ph_${idx}`
        );
      }

      let fillAttr = 'fill="none"';
      if (fillDef?.type === "solid") {
        fillAttr = `fill="${fillDef.color}" fill-opacity="${fillDef.opacity.toFixed(2)}"`;
      } else if (fillDef?.type === "gradient") {
        fillAttr = `fill="url(#${fillDef.id})"`;
      }

      const ln = findChild(spPr, "ln");
      let strokeAttr = 'stroke="none"';
      if (ln && !findChild(ln, "noFill")) {
        const lnSolid = findChild(ln, "solidFill");
        const lnColor = lnSolid ? resolveColorNode(lnSolid, themeColors) : lnRefColor;
        if (lnColor) {
          const sw = ln.attrs?.w ? Math.max(0.75, (Number(ln.attrs.w) / EMU_PER_INCH) * PX_PER_INCH * scaleX) : 1;
          const dash = findChild(ln, "prstDash")?.attrs?.val;
          const dashAttr = dash && dash !== "solid" ? ' stroke-dasharray="6 4"' : "";
          strokeAttr = `stroke="${lnColor.color}" stroke-opacity="${lnColor.opacity.toFixed(2)}" stroke-width="${sw.toFixed(
            1
          )}"${dashAttr}`;
        }
      } else if (!ln && lnRef && lnRef.attrs.idx !== "0" && lnRefColor) {
        strokeAttr = `stroke="${lnRefColor.color}" stroke-width="1"`;
      }

      const prst = findChild(spPr, "prstGeom")?.attrs?.prst || (node.local === "cxnSp" ? "line" : "rect");
      const shapeSvg =
        fillDef?.type === "image"
          ? `<image href="${fillDef.dataUri}" x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(
              1
            )}" height="${box.h.toFixed(1)}" preserveAspectRatio="xMidYMid slice"/>`
          : renderShapeGeometrySvg(prst, box, spPr, fillAttr, strokeAttr, defsList, `${slideKey}_s_${idx}`);

      const txBody = findChild(node, "txBody");
      const isDarkShape =
        fillDef?.type === "solid" &&
        (() => {
          const { r, g, b } = hexToRgb(fillDef.color);
          return r * 0.299 + g * 0.587 + b * 0.114 < 128 && fillDef.opacity > 0.5;
        })();
      const defaultTxtColor = isDarkShape ? "#FFFFFF" : ctx.slideIsDark && !fillDef ? "#F8FAFC" : themeColors.tx1;

      const clipId = `${slideKey}_clip_${idx}`;
      defsList.push(
        `<clipPath id="${clipId}"><rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${Math.max(
          1,
          box.w
        ).toFixed(1)}" height="${Math.max(1, box.h).toFixed(1)}"/></clipPath>`
      );

      const textSvg = txBody
        ? renderTextBodySvg(txBody, box, {
            themeColors,
            placeholderType: ph?.attrs?.type || "",
            scaleX,
            defaultColor: defaultTxtColor,
            clipId,
          })
        : "";

      if (box.rot) {
        const cx = (box.x + box.w / 2).toFixed(1);
        const cy = (box.y + box.h / 2).toFixed(1);
        svgParts.push(`<g transform="rotate(${box.rot.toFixed(1)} ${cx} ${cy})">${shapeSvg}${textSvg}</g>`);
      } else {
        svgParts.push(`${shapeSvg}${textSvg}`);
      }
      continue;
    }

    if (node.local === "pic") {
      if (isMasterOrLayout) continue;
      const spPr = findChild(node, "spPr");
      const blipFill = findChild(node, "blipFill");
      const blip = findChild(blipFill, "blip");
      const embedId = blip?.attrs?.["r:embed"] || blip?.attrs?.embed;
      const dataUri = getMediaDataUri(zipBuffer, entries, relsMap, embedId);
      let box = parseXfrmBox(findChild(spPr, "xfrm"), scaleX, scaleY);
      if (!dataUri || !box) continue;
      box = transformBox(box);
      const prst = findChild(spPr, "prstGeom")?.attrs?.prst || "rect";
      const picClipId = `${slideKey}_pic_${idx}`;
      if (prst === "ellipse") {
        defsList.push(
          `<clipPath id="${picClipId}"><ellipse cx="${(box.x + box.w / 2).toFixed(1)}" cy="${(
            box.y +
            box.h / 2
          ).toFixed(1)}" rx="${(box.w / 2).toFixed(1)}" ry="${(box.h / 2).toFixed(1)}"/></clipPath>`
        );
      } else if (prst === "roundRect") {
        defsList.push(
          `<clipPath id="${picClipId}"><rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(
            1
          )}" height="${box.h.toFixed(1)}" rx="10"/></clipPath>`
        );
      } else {
        defsList.push(
          `<clipPath id="${picClipId}"><rect x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(
            1
          )}" height="${box.h.toFixed(1)}"/></clipPath>`
        );
      }
      const imgSvg = `<image href="${dataUri}" x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}" width="${box.w.toFixed(
        1
      )}" height="${box.h.toFixed(1)}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${picClipId})"/>`;
      if (box.rot) {
        const cx = (box.x + box.w / 2).toFixed(1);
        const cy = (box.y + box.h / 2).toFixed(1);
        svgParts.push(`<g transform="rotate(${box.rot.toFixed(1)} ${cx} ${cy})">${imgSvg}</g>`);
      } else {
        svgParts.push(imgSvg);
      }
      continue;
    }

    if (node.local === "graphicFrame") {
      let box = parseXfrmBox(findChild(node, "xfrm"), scaleX, scaleY);
      if (!box) continue;
      box = transformBox(box);

      const tblNode = findDeepAll(node, "tbl")[0];
      if (tblNode) {
        svgParts.push(renderTableSvg(tblNode, box, themeColors, scaleX));
        continue;
      }

      const chartRef = findDeepAll(node, "chart")[0];
      const chartRid = chartRef?.attrs?.["r:id"] || chartRef?.attrs?.id;
      if (chartRid && relsMap?.has(chartRid)) {
        const chartPath = relsMap.get(chartRid).target;
        const chartXml = readZipEntryText(zipBuffer, entries, chartPath);
        if (chartXml) {
          svgParts.push(renderChartSvg(chartXml, box, themeColors, scaleX));
        }
      }
    }
  }

  return svgParts.join("");
}

function getOrderedSlidePaths(zipBuffer, entries) {
  const presXml = readZipEntryText(zipBuffer, entries, "ppt/presentation.xml");
  const presRels = parseRelationships(zipBuffer, entries, "ppt/presentation.xml");

  if (presXml) {
    const tree = parseXmlTree(presXml);
    const sldIdLst = findDeepAll(tree, "sldIdLst")[0];
    if (sldIdLst) {
      const ordered = [];
      for (const sldId of findChildren(sldIdLst, "sldId")) {
        const rid = sldId.attrs["r:id"] || sldId.attrs.id;
        const target = rid && presRels.get(rid)?.target;
        if (target && entries.has(target)) {
          ordered.push(target);
        }
      }
      if (ordered.length > 0) return ordered;
    }
  }

  // Numeric filename fallback for minimal PPTX archives
  return Array.from(entries.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(/slide(\d+)\.xml$/i.exec(a)?.[1] || "9999", 10);
      const nb = parseInt(/slide(\d+)\.xml$/i.exec(b)?.[1] || "9999", 10);
      return na - nb;
    });
}

async function renderPptxToSvgSlides(buffer) {
  const entries = parseZipEntries(buffer);
  if (entries.size === 0) {
    throw new Error("Unable to read PPTX archive structure.");
  }
  if (entries.has("EncryptedPackage") || entries.has("EncryptionInfo")) {
    throw new Error("Password-protected or encrypted PPTX files cannot be previewed inline.");
  }

  const slidePaths = getOrderedSlidePaths(buffer, entries).slice(0, MAX_PREVIEW_SLIDES);
  if (slidePaths.length === 0) {
    throw new Error("No slides found in this PPTX presentation.");
  }

  // Presentation dimensions
  let widthEmu = 12192000; // default 16:9 widescreen (13.333 in)
  let heightEmu = 6858000;
  const presXml = readZipEntryText(buffer, entries, "ppt/presentation.xml");
  if (presXml) {
    const presTree = parseXmlTree(presXml);
    const sldSz = findDeepAll(presTree, "sldSz")[0];
    if (sldSz?.attrs?.cx && sldSz?.attrs?.cy) {
      widthEmu = Number(sldSz.attrs.cx) || widthEmu;
      heightEmu = Number(sldSz.attrs.cy) || heightEmu;
    }
  }

  const targetWidth = 960;
  const targetHeight = Math.max(420, Math.min(1200, Math.round((targetWidth * heightEmu) / widthEmu)));
  const rawWidthPx = (widthEmu / EMU_PER_INCH) * PX_PER_INCH;
  const rawHeightPx = (heightEmu / EMU_PER_INCH) * PX_PER_INCH;
  const scaleX = targetWidth / rawWidthPx;
  const scaleY = targetHeight / rawHeightPx;

  const baseThemeColors = parseThemeColors(buffer, entries, "ppt/theme/theme1.xml");
  const slides = [];
  const warnings = [];

  for (let sIdx = 0; sIdx < slidePaths.length; sIdx++) {
    const slidePath = slidePaths[sIdx];
    const slideNumber = sIdx + 1;
    const slideXml = readZipEntryText(buffer, entries, slidePath);
    if (!slideXml) continue;

    const slideTree = parseXmlTree(slideXml);
    const slideRels = parseRelationships(buffer, entries, slidePath);

    // Resolve layout + master + theme hierarchy
    let layoutTree = null;
    let layoutRels = null;
    let masterTree = null;
    let masterRels = null;
    let themeColors = { ...baseThemeColors };

    for (const rel of slideRels.values()) {
      if (rel.type.includes("slideLayout")) {
        const lXml = readZipEntryText(buffer, entries, rel.target);
        if (lXml) {
          layoutTree = parseXmlTree(lXml);
          layoutRels = parseRelationships(buffer, entries, rel.target);
          for (const lRel of layoutRels.values()) {
            if (lRel.type.includes("slideMaster")) {
              const mXml = readZipEntryText(buffer, entries, lRel.target);
              if (mXml) {
                masterTree = parseXmlTree(mXml);
                masterRels = parseRelationships(buffer, entries, lRel.target);
                for (const mRel of masterRels.values()) {
                  if (mRel.type.includes("theme")) {
                    themeColors = parseThemeColors(buffer, entries, mRel.target);
                  }
                }
              }
            }
          }
        }
        break;
      }
    }

    const layoutPh = layoutTree ? buildPlaceholderLookup(layoutTree) : null;
    const masterPh = masterTree ? buildPlaceholderLookup(masterTree) : null;

    const defsList = [];
    const slideKey = `s${slideNumber}`;

    // Resolve Slide Background: Slide -> Layout -> Master -> Default White
    const sldRoot = findDeepAll(slideTree, "sld")[0] || slideTree;
    const cSldSlide = findChild(sldRoot, "cSld");
    const cSldLayout = findDeepAll(layoutTree, "cSld")[0];
    const cSldMaster = findDeepAll(masterTree, "cSld")[0];

    const resolveBgFill = (cSld, rels, tagSuffix) => {
      const bg = findChild(cSld, "bg");
      if (!bg) return null;
      const bgPr = findChild(bg, "bgPr");
      if (bgPr) {
        return extractFillDef(bgPr, themeColors, rels, buffer, entries, defsList, `${slideKey}_${tagSuffix}`);
      }
      const bgRef = findChild(bg, "bgRef");
      if (bgRef) {
        const col = resolveColorNode(bgRef, themeColors);
        if (col) return { type: "solid", color: col.color, opacity: col.opacity };
      }
      return null;
    };

    const bgFill =
      resolveBgFill(cSldSlide, slideRels, "sbg") ||
      resolveBgFill(cSldLayout, layoutRels, "lbg") ||
      resolveBgFill(cSldMaster, masterRels, "mbg") || {
        type: "solid",
        color: "#FFFFFF",
        opacity: 1,
      };

    let slideIsDark = false;
    let bgSvg = `<rect x="0" y="0" width="${targetWidth}" height="${targetHeight}" fill="#FFFFFF"/>`;
    if (bgFill.type === "solid") {
      const { r, g, b } = hexToRgb(bgFill.color);
      slideIsDark = r * 0.299 + g * 0.587 + b * 0.114 < 120 && bgFill.opacity > 0.6;
      bgSvg = `<rect x="0" y="0" width="${targetWidth}" height="${targetHeight}" fill="${bgFill.color}" fill-opacity="${bgFill.opacity.toFixed(
        2
      )}"/>`;
    } else if (bgFill.type === "gradient") {
      bgSvg = `<rect x="0" y="0" width="${targetWidth}" height="${targetHeight}" fill="url(#${bgFill.id})"/>`;
    } else if (bgFill.type === "image") {
      bgSvg = `<rect x="0" y="0" width="${targetWidth}" height="${targetHeight}" fill="#FFFFFF"/><image href="${bgFill.dataUri}" x="0" y="0" width="${targetWidth}" height="${targetHeight}" preserveAspectRatio="xMidYMid slice"/>`;
    }

    // Master & Layout non-placeholder decorative layers (if showMasterSp !== "0")
    const showMaster = sldRoot.attrs?.showMasterSp !== "0";
    let masterSvg = "";
    let layoutSvg = "";

    if (showMaster && cSldMaster) {
      const mSpTree = findChild(cSldMaster, "spTree");
      masterSvg = renderShapeTreeNodes(mSpTree, {
        themeColors,
        relsMap: masterRels,
        zipBuffer: buffer,
        entries,
        scaleX,
        scaleY,
        slideW: targetWidth,
        slideH: targetHeight,
        defsList,
        slideKey: `${slideKey}_m`,
        layoutPh: null,
        masterPh: null,
        slideIsDark,
        isMasterOrLayout: true,
      });
    }

    if (cSldLayout) {
      const lSpTree = findChild(cSldLayout, "spTree");
      layoutSvg = renderShapeTreeNodes(lSpTree, {
        themeColors,
        relsMap: layoutRels,
        zipBuffer: buffer,
        entries,
        scaleX,
        scaleY,
        slideW: targetWidth,
        slideH: targetHeight,
        defsList,
        slideKey: `${slideKey}_l`,
        layoutPh: null,
        masterPh,
        slideIsDark,
        isMasterOrLayout: true,
      });
    }

    const sSpTree = findChild(cSldSlide, "spTree");
    const slideShapesSvg = renderShapeTreeNodes(sSpTree, {
      themeColors,
      relsMap: slideRels,
      zipBuffer: buffer,
      entries,
      scaleX,
      scaleY,
      slideW: targetWidth,
      slideH: targetHeight,
      defsList,
      slideKey,
      layoutPh,
      masterPh,
      slideIsDark,
      isMasterOrLayout: false,
    });

    // Extract slide title purely for accessibility label
    const firstTexts = findDeepAll(sSpTree, "t")
      .map((t) => collectNodeText(t).trim())
      .filter(Boolean);
    const slideTitle = (firstTexts[0] || `Slide ${slideNumber}`).slice(0, 120);

    const defsSvg = defsList.length > 0 ? `<defs>${defsList.join("")}</defs>` : "";
    const fullSvg =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetWidth} ${targetHeight}" width="${targetWidth}" height="${targetHeight}">` +
      defsSvg +
      bgSvg +
      masterSvg +
      layoutSvg +
      slideShapesSvg +
      `</svg>`;

    const hasNotes = Array.from(slideRels.values()).some((rel) =>
      String(rel.type || "").includes("notesSlide")
    );

    slides.push({
      slideNumber,
      assetName: `slide-${slideNumber}.svg`,
      title: slideTitle,
      hasNotes,
      width: targetWidth,
      height: targetHeight,
      mimeType: "image/svg+xml",
      buffer: Buffer.from(fullSvg, "utf8"),
    });
  }

  if (slides.length >= MAX_PREVIEW_SLIDES) {
    warnings.push(`Preview limited to first ${MAX_PREVIEW_SLIDES} slides for responsiveness. Download original to inspect full deck.`);
  }

  return {
    renderer: "ooxml_svg",
    width: targetWidth,
    height: targetHeight,
    slides,
    warnings,
  };
}

/**
 * Opportunistic LibreOffice conversion ONLY when soffice is actually installed
 * on the host runtime (used for legacy .ppt binary conversion if available).
 */
async function tryLibreOfficeToPdf(buffer, extension = "ppt") {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "hackhub-ppt-preview-"));
  const inputPath = path.join(tmpDir, `input.${extension}`);
  try {
    await fsp.writeFile(inputPath, buffer);
    await execFileAsync(
      "soffice",
      ["--headless", "--norestore", "--convert-to", "pdf", "--outdir", tmpDir, inputPath],
      { timeout: 25000 }
    );
    const pdfPath = path.join(tmpDir, "input.pdf");
    const pdfBuffer = await fsp.readFile(pdfPath);
    if (!pdfBuffer || pdfBuffer.length === 0) {
      return null;
    }
    return pdfBuffer;
  } catch (_) {
    return null;
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Generates visual preview assets for a presentation file buffer.
 * Returns { status, renderer, slideCount, width, height, slides, pdfBuffer, warnings, errorMessage }
 */
async function generatePresentationPreviewAssets(fileType, buffer) {
  const normalizedType = String(fileType || "").toLowerCase().trim();

  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      status: "failed",
      renderer: "none",
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      pdfBuffer: null,
      warnings: [],
      errorMessage: "Presentation file buffer is empty or unavailable.",
    };
  }

  if (normalizedType === "pdf") {
    return {
      status: "ready",
      renderer: "native_pdf",
      slideCount: 1,
      width: 960,
      height: 720,
      slides: [],
      pdfBuffer: null,
      warnings: [],
      errorMessage: "",
    };
  }

  if (normalizedType === "pptx") {
    try {
      const rendered = renderPptxToSvgSlides(buffer);
      const resolved = await rendered;
      return {
        status: "ready",
        renderer: resolved.renderer,
        slideCount: resolved.slides.length,
        width: resolved.width,
        height: resolved.height,
        slides: resolved.slides,
        pdfBuffer: null,
        warnings: resolved.warnings || [],
        errorMessage: "",
      };
    } catch (err) {
      return {
        status: "failed",
        renderer: "none",
        slideCount: 0,
        width: 960,
        height: 540,
        slides: [],
        pdfBuffer: null,
        warnings: [],
        errorMessage: err?.message || "Failed to render PPTX slides for preview.",
      };
    }
  }

  if (normalizedType === "ppt") {
    // Only use LibreOffice if available in runtime; otherwise return honest unsupported status
    const pdfBuf = await tryLibreOfficeToPdf(buffer, "ppt");
    if (pdfBuf) {
      return {
        status: "ready",
        renderer: "libreoffice_pdf",
        slideCount: 1,
        width: 960,
        height: 540,
        slides: [],
        pdfBuffer: pdfBuf,
        warnings: [],
        errorMessage: "",
      };
    }
    return {
      status: "unsupported_format",
      renderer: "none",
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      pdfBuffer: null,
      warnings: [],
      errorMessage:
        "Legacy binary .ppt visual slide conversion requires LibreOffice, which is not installed in this deployment runtime. Re-save or upload as .pptx or .pdf for inline slide preview, or click Download Original below.",
    };
  }

  return {
    status: "unsupported_format",
    renderer: "none",
    slideCount: 0,
    width: 960,
    height: 540,
    slides: [],
    pdfBuffer: null,
    warnings: [],
    errorMessage: `Inline slide preview is not supported for .${normalizedType || "unknown"} files. Use Download Original below.`,
  };
}

module.exports = {
  PREVIEW_RENDERER_VERSION,
  parseZipEntries,
  parseXmlTree,
  renderPptxToSvgSlides,
  generatePresentationPreviewAssets,
};
