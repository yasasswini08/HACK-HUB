// =============================================
//   HackHub AI — Secure Multipart Upload Middleware
// =============================================
// Zero-dependency RFC-compliant Buffer multipart/form-data
// parser with strict byte limits so binary uploads
// (PPT, PPTX, PDF, supporting docs) remain intact and
// protected against oversized or malformed payloads.
// =============================================

const MAX_PRESENTATION_MULTIPART_BYTES = 21 * 1024 * 1024; // 20 MB file + 1 MB multipart framing
const HARD_MAX_BYTES = MAX_PRESENTATION_MULTIPART_BYTES;

function parseContentTypeBoundary(contentType = "") {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  return match ? (match[1] || match[2]) : null;
}

function parseMultipartBuffer(rawBuffer, boundary) {
  const boundaryBuf = Buffer.from(`--${boundary}`, "latin1");
  const fields = {};
  const files = [];

  let offset = rawBuffer.indexOf(boundaryBuf);
  if (offset === -1) {
    return { fields, files };
  }

  while (offset !== -1) {
    const startAfterBoundary = offset + boundaryBuf.length;
    // End boundary "--"
    if (
      rawBuffer[startAfterBoundary] === 0x2d &&
      rawBuffer[startAfterBoundary + 1] === 0x2d
    ) {
      break;
    }

    // Skip leading CRLF
    let partStart = startAfterBoundary;
    if (rawBuffer[partStart] === 0x0d && rawBuffer[partStart + 1] === 0x0a) {
      partStart += 2;
    } else if (rawBuffer[partStart] === 0x0a) {
      partStart += 1;
    }

    const nextBoundaryIdx = rawBuffer.indexOf(boundaryBuf, partStart);
    if (nextBoundaryIdx === -1) break;

    // Strip trailing CRLF before next boundary
    let partEnd = nextBoundaryIdx;
    if (rawBuffer[partEnd - 2] === 0x0d && rawBuffer[partEnd - 1] === 0x0a) {
      partEnd -= 2;
    } else if (rawBuffer[partEnd - 1] === 0x0a) {
      partEnd -= 1;
    }

    const partBuf = rawBuffer.subarray(partStart, partEnd);
    let headerEndIdx = partBuf.indexOf("\r\n\r\n");
    let sepLen = 4;
    if (headerEndIdx === -1) {
      headerEndIdx = partBuf.indexOf("\n\n");
      sepLen = 2;
    }

    if (headerEndIdx !== -1) {
      const headerStr = partBuf.subarray(0, headerEndIdx).toString("utf8");
      const bodyBuf = partBuf.subarray(headerEndIdx + sepLen);

      const dispMatch = /Content-Disposition:\s*form-data;\s*([^;\r\n]+(?:;\s*[^;\r\n]+)*)/i.exec(
        headerStr
      );
      if (dispMatch) {
        const paramsStr = dispMatch[0];
        const nameMatch = /\bname="([^"]+)"/i.exec(paramsStr);
        const fileNameMatch = /\bfilename="([^"]*)"/i.exec(paramsStr);
        const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headerStr);

        const fieldName = nameMatch ? nameMatch[1] : "";
        if (fileNameMatch) {
          files.push({
            fieldname: fieldName,
            originalname: fileNameMatch[1],
            mimetype: typeMatch ? typeMatch[1].trim().toLowerCase() : "application/octet-stream",
            buffer: bodyBuf,
            size: bodyBuf.length,
          });
        } else if (fieldName) {
          fields[fieldName] = bodyBuf.toString("utf8");
        }
      }
    }

    offset = nextBoundaryIdx;
  }

  return { fields, files };
}

/**
 * Middleware expecting multipart/form-data with optional size cap.
 */
function parseMultipartUpload(maxBytes = HARD_MAX_BYTES) {
  return (req, res, next) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return res.status(400).json({
        success: false,
        message: "Content-Type must be multipart/form-data for file uploads.",
      });
    }

    const boundary = parseContentTypeBoundary(contentType);
    if (!boundary) {
      return res.status(400).json({
        success: false,
        message: "Malformed multipart/form-data header: missing boundary.",
      });
    }

    const contentLength = Number(req.headers["content-length"] || 0);
    if (contentLength > maxBytes) {
      return res.status(413).json({
        success: false,
        message: `Uploaded payload exceeds maximum server limit (${Math.round(
          maxBytes / (1024 * 1024)
        )} MB).`,
      });
    }

    const chunks = [];
    let received = 0;
    let aborted = false;

    req.on("data", (chunk) => {
      if (aborted) return;
      received += chunk.length;
      if (received > maxBytes) {
        aborted = true;
        req.destroy();
        res.status(413).json({
          success: false,
          message: `Uploaded file exceeds maximum allowed limit (${Math.round(
            maxBytes / (1024 * 1024)
          )} MB).`,
        });
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (aborted) return;
      try {
        const rawBuffer = Buffer.concat(chunks, received);
        const { fields, files } = parseMultipartBuffer(rawBuffer, boundary);
        req.body = { ...(req.body || {}), ...fields };
        req.uploadedFiles = files;
        req.uploadedFile = files[0] || null;
        next();
      } catch (err) {
        res.status(400).json({
          success: false,
          message: "Failed to parse uploaded file payload.",
        });
      }
    });

    req.on("error", () => {
      if (!aborted) {
        aborted = true;
        res.status(400).json({
          success: false,
          message: "Upload stream interrupted before completion.",
        });
      }
    });
  };
}

module.exports = {
  parseMultipartUpload,
  parseMultipartBuffer,
  parseContentTypeBoundary,
  HARD_MAX_BYTES,
  MAX_PRESENTATION_MULTIPART_BYTES,
};
