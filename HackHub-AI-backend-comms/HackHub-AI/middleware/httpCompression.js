const zlib = require("zlib");

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:application\/(?:json|problem\+json|javascript|xml|ld\+json)|text\/(?!event-stream)|image\/svg\+xml)(?:\s*;|$)/i;
const MIN_COMPRESS_BYTES = 1024;
const BROTLI_OPTIONS = {
  params: {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
  },
};

const pickEncoding = (acceptEncodingHeader = "") => {
  const header = String(acceptEncodingHeader || "").toLowerCase();
  if (!header) return null;
  if (/\bbr\b/.test(header)) return "br";
  if (/\bgzip\b/.test(header)) return "gzip";
  return null;
};

const appendVaryAcceptEncoding = (res) => {
  const existing = res.getHeader("Vary");
  if (!existing) {
    res.setHeader("Vary", "Accept-Encoding");
    return;
  }
  const value = Array.isArray(existing) ? existing.join(", ") : String(existing);
  if (!/\baccept-encoding\b/i.test(value)) {
    res.setHeader("Vary", `${value}, Accept-Encoding`);
  }
};

const parseEndArgs = (chunk, encoding, callback) => {
  let data = chunk;
  let enc = encoding;
  let cb = callback;
  if (typeof data === "function") {
    cb = data;
    data = undefined;
    enc = undefined;
  } else if (typeof enc === "function") {
    cb = enc;
    enc = undefined;
  }
  return { data, enc, cb };
};

const shouldCompressResponse = (req, res) => {
  if (req.method === "HEAD") return false;
  if (res.statusCode < 200 || res.statusCode === 204 || res.statusCode === 304) return false;
  if (res.getHeader("Content-Encoding")) return false;
  const cacheControl = String(res.getHeader("Cache-Control") || "");
  if (/\bno-transform\b/i.test(cacheControl)) return false;
  const contentType = String(res.getHeader("Content-Type") || "");
  if (!COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) return false;
  return true;
};

/**
 * Lightweight built-in zlib compression middleware for JSON/text API responses.
 * Automatically skips binary downloads, streams, SSE, HEAD/204/304, and <1 KB payloads.
 */
const httpCompression = () => (req, res, next) => {
  const encoding = pickEncoding(req.headers?.["accept-encoding"]);
  if (!encoding) {
    return next();
  }

  const origWrite = res.write;
  const origEnd = res.end;
  let streamCompressor = null;
  let bypassed = false;

  const restoreOriginals = () => {
    bypassed = true;
    res.write = origWrite;
    res.end = origEnd;
  };

  const startStreamCompression = () => {
    appendVaryAcceptEncoding(res);
    res.removeHeader("Content-Length");
    res.setHeader("Content-Encoding", encoding);
    streamCompressor =
      encoding === "br" ? zlib.createBrotliCompress(BROTLI_OPTIONS) : zlib.createGzip();
    streamCompressor.on("data", (compressedChunk) => {
      if (!res.writableEnded && !res.destroyed) {
        origWrite.call(res, compressedChunk);
      }
    });
    streamCompressor.on("end", () => {
      if (!res.writableEnded && !res.destroyed) {
        origEnd.call(res);
      }
    });
    streamCompressor.on("error", () => {
      if (!res.writableEnded && !res.destroyed) {
        origEnd.call(res);
      }
    });
    res.once("close", () => {
      if (streamCompressor && !streamCompressor.destroyed) {
        streamCompressor.destroy();
      }
    });
  };

  res.write = function compressedWrite(chunk, chunkEncoding, callback) {
    if (bypassed) {
      return origWrite.call(this, chunk, chunkEncoding, callback);
    }
    if (!streamCompressor) {
      if (!shouldCompressResponse(req, this)) {
        restoreOriginals();
        return origWrite.call(this, chunk, chunkEncoding, callback);
      }
      startStreamCompression();
    }
    return streamCompressor.write(chunk, chunkEncoding, callback);
  };

  res.end = function compressedEnd(chunk, chunkEncoding, callback) {
    if (bypassed) {
      return origEnd.call(this, chunk, chunkEncoding, callback);
    }

    const { data, enc, cb } = parseEndArgs(chunk, chunkEncoding, callback);

    if (streamCompressor) {
      restoreOriginals();
      if (data !== undefined && data !== null) {
        streamCompressor.write(data, enc);
      }
      if (typeof cb === "function") {
        this.once("finish", cb);
      }
      streamCompressor.end();
      return this;
    }

    if (!shouldCompressResponse(req, this)) {
      restoreOriginals();
      return origEnd.call(this, chunk, chunkEncoding, callback);
    }

    if (data === undefined || data === null) {
      restoreOriginals();
      return origEnd.call(this, chunk, chunkEncoding, callback);
    }

    const rawBuffer = Buffer.isBuffer(data)
      ? data
      : Buffer.from(String(data), typeof enc === "string" ? enc : "utf8");

    appendVaryAcceptEncoding(this);

    if (rawBuffer.length < MIN_COMPRESS_BYTES) {
      restoreOriginals();
      return origEnd.call(this, chunk, chunkEncoding, callback);
    }

    restoreOriginals();
    const compressFn =
      encoding === "br"
        ? (buf, done) => zlib.brotliCompress(buf, BROTLI_OPTIONS, done)
        : (buf, done) => zlib.gzip(buf, done);

    compressFn(rawBuffer, (err, compressedBuffer) => {
      if (this.writableEnded || this.destroyed) {
        if (typeof cb === "function") cb();
        return;
      }
      if (err || !compressedBuffer || compressedBuffer.length >= rawBuffer.length) {
        origEnd.call(this, rawBuffer, cb);
        return;
      }
      if (!this.headersSent) {
        this.removeHeader("Content-Length");
        this.setHeader("Content-Encoding", encoding);
      }
      origEnd.call(this, compressedBuffer, cb);
    });

    return this;
  };

  return next();
};

module.exports = httpCompression;
