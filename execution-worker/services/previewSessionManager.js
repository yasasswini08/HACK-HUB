// =============================================
//   HackHub AI Execution Worker — Live Preview Session Manager
// =============================================
// Manages bounded, time-limited live preview leases for healthy
// Round 2 execution jobs and forwards HTTP requests strictly inside
// the active sandbox (via docker exec HTTP bridge in --network=none
// container mode, or local 127.0.0.1 loopback in local_dev/container_self).
// Zero raw container ports are ever published to the host network.
// =============================================

const http = require("http");
const os = require("os");
const zlib = require("zlib");
const { spawn } = require("child_process");
const { getDockerCommand, getDockerCliEnv } = require("../security/isolationRuntime");

const DEFAULT_PREVIEW_TTL_MS = Math.min(
  300000,
  Math.max(15000, Number(process.env.MAX_PREVIEW_TTL_MS) || 180000)
);
const MAX_PROXY_RESPONSE_BYTES = 4 * 1024 * 1024;

function getPreviewCapacityLimits() {
  const hostTotalMemoryMb = Math.floor(os.totalmem() / (1024 * 1024));
  const envMaxPreviews = Number(process.env.MAX_ACTIVE_PREVIEWS);
  const maxActivePreviews =
    envMaxPreviews > 0
      ? Math.max(1, Math.floor(envMaxPreviews))
      : hostTotalMemoryMb <= 4608
      ? 2
      : 4;
  const envMaxPreviewMem = Number(process.env.MAX_PREVIEW_MEMORY_MB);
  const maxPreviewMemoryMb =
    envMaxPreviewMem > 0
      ? Math.max(256, Math.floor(envMaxPreviewMem))
      : Math.max(1024, Math.floor(hostTotalMemoryMb * 0.48));
  return { maxActivePreviews, maxPreviewMemoryMb, hostTotalMemoryMb };
}

// Single-request in-container HTTP client run inside `docker exec -i <container> node -e ...`
// Reads JSON `{ port, method, path, headers, bodyBase64 }` on stdin and writes JSON result on stdout.
const IN_CONTAINER_PROXY_SCRIPT = [
  "const http = require('http');",
  "const zlib = require('zlib');",
  "let raw = '';",
  "process.stdin.setEncoding('utf8');",
  "process.stdin.on('data', (c) => { if (raw.length < 2 * 1024 * 1024) raw += c; });",
  "process.stdin.on('end', () => {",
  "  let reqSpec;",
  "  try { reqSpec = JSON.parse(raw || '{}'); } catch (e) { process.stdout.write(JSON.stringify({ ok: false, statusCode: 400, error: 'bad request payload' })); return; }",
  "  const port = Number(reqSpec.port);",
  "  const reqPath = typeof reqSpec.path === 'string' && reqSpec.path.startsWith('/') ? reqSpec.path : '/';",
  "  const method = String(reqSpec.method || 'GET').toUpperCase();",
  "  const bodyBuf = reqSpec.bodyBase64 ? Buffer.from(String(reqSpec.bodyBase64), 'base64') : null;",
  "  const headers = { ...(reqSpec.headers || {}), 'accept-encoding': 'identity' };",
  "  if (bodyBuf && !headers['content-length'] && !headers['Content-Length']) headers['content-length'] = String(bodyBuf.length);",
  "  const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers, timeout: 10000 }, (res) => {",
  "    const chunks = [];",
  "    let total = 0;",
  "    res.on('data', (d) => {",
  "      if (total < " + MAX_PROXY_RESPONSE_BYTES + ") { const slice = d.slice(0, " + MAX_PROXY_RESPONSE_BYTES + " - total); chunks.push(slice); total += slice.length; }",
  "    });",
  "    res.on('end', () => {",
  "      let bodyBufOut = Buffer.concat(chunks);",
  "      const enc = String((res.headers && res.headers['content-encoding']) || '').toLowerCase();",
  "      try {",
  "        if (enc === 'gzip') bodyBufOut = zlib.gunzipSync(bodyBufOut, { maxOutputLength: " + MAX_PROXY_RESPONSE_BYTES + " });",
  "        else if (enc === 'deflate') bodyBufOut = zlib.inflateSync(bodyBufOut, { maxOutputLength: " + MAX_PROXY_RESPONSE_BYTES + " });",
  "        else if (enc === 'br') bodyBufOut = zlib.brotliDecompressSync(bodyBufOut, { maxOutputLength: " + MAX_PROXY_RESPONSE_BYTES + " });",
  "      } catch (_) {}",
  "      const outHeaders = {};",
  "      for (const [k, v] of Object.entries(res.headers || {})) {",
  "        const kl = k.toLowerCase();",
  "        if (kl === 'set-cookie' || kl === 'transfer-encoding' || kl === 'connection' || kl === 'content-length' || kl === 'content-encoding') continue;",
  "        outHeaders[kl] = Array.isArray(v) ? v.join(', ') : String(v);",
  "      }",
  "      process.stdout.write(JSON.stringify({ ok: true, statusCode: res.statusCode || 200, headers: outHeaders, bodyBase64: bodyBufOut.toString('base64') }));",
  "    });",
  "  });",
  "  req.on('timeout', () => { req.destroy(new Error('timeout')); });",
  "  req.on('error', (err) => {",
  "    process.stdout.write(JSON.stringify({ ok: false, statusCode: 502, error: err.code || err.message || 'proxy failed' }));",
  "  });",
  "  if (bodyBuf && bodyBuf.length > 0) req.write(bodyBuf);",
  "  req.end();",
  "});",
].join(" ");

const activePreviews = new Map();

function sanitizeProxyHeaders(rawHeaders = {}) {
  const blocked = new Set([
    "host",
    "connection",
    "cookie",
    "authorization",
    "x-execution-secret",
    "content-length",
    "transfer-encoding",
    "accept-encoding",
    "origin",
    "referer",
  ]);
  const safe = { "accept-encoding": "identity" };
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    const kl = String(k || "").toLowerCase();
    if (!kl || blocked.has(kl)) continue;
    if (Array.isArray(v)) safe[kl] = v.join(", ").slice(0, 2000);
    else if (v !== undefined && v !== null) safe[kl] = String(v).slice(0, 2000);
  }
  return safe;
}

async function stopPreviewSession(jobId) {
  const entry = activePreviews.get(jobId);
  if (!entry) return false;
  activePreviews.delete(jobId);
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (typeof entry.cleanup === "function") {
    try {
      await entry.cleanup();
    } catch (_) {}
  }
  return true;
}

async function stopAllPreviewSessions() {
  const ids = Array.from(activePreviews.keys());
  await Promise.allSettled(ids.map((id) => stopPreviewSession(id)));
}

async function pruneExpiredPreviewSessions() {
  const now = Date.now();
  const expiredIds = [];
  for (const [jid, entry] of activePreviews.entries()) {
    if (!entry || now >= entry.expiresAt.getTime()) {
      expiredIds.push(jid);
    }
  }
  for (const jid of expiredIds) {
    await stopPreviewSession(jid).catch(() => {});
  }
}

function getPreviewResourceSummary() {
  const now = Date.now();
  const { maxActivePreviews, maxPreviewMemoryMb } = getPreviewCapacityLimits();
  let activePreviewCount = 0;
  let reservedPreviewMemoryMb = 0;
  let reservedPreviewTmpfsMb = 0;
  const expiredIds = [];
  for (const [jid, entry] of activePreviews.entries()) {
    if (!entry || now >= entry.expiresAt.getTime()) {
      expiredIds.push(jid);
      continue;
    }
    activePreviewCount += 1;
    reservedPreviewMemoryMb += Math.max(0, Number(entry.resourceLimits?.memoryMb) || 1024);
    reservedPreviewTmpfsMb += Math.max(0, Number(entry.resourceLimits?.tmpfsMb) || 256);
  }
  for (const jid of expiredIds) {
    stopPreviewSession(jid).catch(() => {});
  }
  return {
    activePreviewCount,
    reservedPreviewMemoryMb,
    reservedPreviewTmpfsMb,
    maxActivePreviews,
    maxPreviewMemoryMb,
  };
}

async function registerPreviewSession({
  jobId,
  port,
  backendPort = null,
  containerName = "",
  provider = "",
  ttlMs = DEFAULT_PREVIEW_TTL_MS,
  resourceLimits = {},
  _spawn = spawn,
  cleanup,
}) {
  if (!jobId || !port) return null;
  if (activePreviews.has(jobId)) {
    await stopPreviewSession(jobId);
  }

  // Only prune naturally expired leases; NEVER evict active unexpired preview leases unexpectedly
  await pruneExpiredPreviewSessions();

  const normalizedLimits = {
    memoryMb: Math.max(256, Math.round(Number(resourceLimits?.memoryMb) || 1024)),
    tmpfsMb: Math.max(128, Math.round(Number(resourceLimits?.tmpfsMb) || 256)),
    cpus: String(resourceLimits?.cpus || "1.0"),
    workspaceQuotaMb: Math.max(0, Number(resourceLimits?.workspaceQuotaMb) || 250),
    profile: String(resourceLimits?.profile || "small_web"),
  };

  const summary = getPreviewResourceSummary();
  if (summary.activePreviewCount >= summary.maxActivePreviews) {
    return {
      active: false,
      jobId,
      reason: `Preview session capacity reached (${summary.activePreviewCount}/${summary.maxActivePreviews} active previews); stop an existing preview or wait for lease expiry.`,
    };
  }
  if (summary.reservedPreviewMemoryMb + normalizedLimits.memoryMb > summary.maxPreviewMemoryMb) {
    return {
      active: false,
      jobId,
      reason: `Reserved preview memory budget exceeded (${summary.reservedPreviewMemoryMb + normalizedLimits.memoryMb} MB > ${summary.maxPreviewMemoryMb} MB cap); preserving active preview leases.`,
    };
  }

  const effectiveTtl = Math.min(300000, Math.max(15000, Number(ttlMs) || DEFAULT_PREVIEW_TTL_MS));
  const now = Date.now();
  const expiresAt = new Date(now + effectiveTtl);

  const timer = setTimeout(() => {
    stopPreviewSession(jobId).catch(() => {});
  }, effectiveTtl);
  if (typeof timer.unref === "function") timer.unref();

  const session = {
    jobId,
    port: Number(port),
    backendPort: backendPort ? Number(backendPort) : null,
    containerName: containerName || "",
    provider: provider || "",
    resourceLimits: normalizedLimits,
    createdAt: new Date(now),
    expiresAt,
    _spawn,
    cleanup,
    timer,
  };
  activePreviews.set(jobId, session);
  return {
    active: true,
    jobId,
    frontendPort: session.port,
    backendPort: session.backendPort,
    resourceLimits: normalizedLimits,
    previewRouting: {
      primaryPort: session.port,
      backendPort: session.backendPort,
      apiPrefixes: ["/api", "/graphql", "/health", "/trpc", "/__api"],
      websocketSupported: false,
      websocketLimitation:
        "Preview bridge buffers HTTP request/response turns via isolated docker exec stdio; WebSocket Upgrade handshakes require direct tunneling.",
    },
    expiresAt: expiresAt.toISOString(),
  };
}

function buildPreviewRoutingMeta(session) {
  return {
    primaryPort: session.port,
    backendPort: session.backendPort || null,
    apiPrefixes: ["/api", "/graphql", "/health", "/trpc", "/__api"],
    websocketSupported: false,
    websocketLimitation:
      "Preview bridge buffers HTTP request/response turns via isolated docker exec stdio; WebSocket Upgrade handshakes require direct tunneling.",
  };
}

function getPreviewSessionStatus(jobId) {
  const entry = activePreviews.get(jobId);
  if (!entry) return { active: false, jobId };
  if (Date.now() >= entry.expiresAt.getTime()) {
    stopPreviewSession(jobId).catch(() => {});
    return { active: false, jobId };
  }
  return {
    active: true,
    jobId,
    frontendPort: entry.port,
    backendPort: entry.backendPort || null,
    previewRouting: buildPreviewRoutingMeta(entry),
    expiresAt: entry.expiresAt.toISOString(),
    provider: entry.provider,
  };
}

function execContainerHttpRequest({ containerName, port, method, forwardPath, headers, bodyBase64, _spawn = spawn }) {
  return new Promise((resolve) => {
    const dockerCmd = getDockerCommand();
    const dockerEnv = getDockerCliEnv();
    const child = _spawn(
      dockerCmd,
      ["exec", "-i", containerName, "node", "-e", IN_CONTAINER_PROXY_SCRIPT],
      { env: dockerEnv, stdio: ["pipe", "pipe", "pipe"], detached: false }
    );
    let stdout = "";
    let stderr = "";
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      try { child.kill("SIGKILL"); } catch (_) {}
      resolve({ ok: false, statusCode: 504, headers: { "content-type": "application/json" }, bodyBase64: Buffer.from(JSON.stringify({ error: "Preview container request timed out." })).toString("base64") });
    }, 12000);

    child.stdout.on("data", (d) => {
      if (stdout.length < 8 * 1024 * 1024) stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      if (stderr.length < 16 * 1024) stderr += d.toString("utf8");
    });
    child.on("close", () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout.trim() || "{}");
        if (parsed && typeof parsed.statusCode === "number") {
          return resolve(parsed);
        }
      } catch (_) {}
      return resolve({
        ok: false,
        statusCode: 502,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify({ error: "Preview HTTP bridge failed inside container." })).toString("base64"),
      });
    });
    child.on("error", (err) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        statusCode: 502,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify({ error: err.message })).toString("base64"),
      });
    });

    child.stdin.write(JSON.stringify({ port, method, path: forwardPath, headers, bodyBase64 }));
    child.stdin.end();
  });
}

function directLoopbackHttpRequest({ port, method, forwardPath, headers, bodyBase64 }) {
  return new Promise((resolve) => {
    const bodyBuf = bodyBase64 ? Buffer.from(String(bodyBase64), "base64") : null;
    const reqHeaders = { ...headers };
    if (bodyBuf && !reqHeaders["content-length"]) reqHeaders["content-length"] = String(bodyBuf.length);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: forwardPath,
        method,
        headers: reqHeaders,
        timeout: 10000,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on("data", (d) => {
          if (total < MAX_PROXY_RESPONSE_BYTES) {
            const slice = d.slice(0, MAX_PROXY_RESPONSE_BYTES - total);
            chunks.push(slice);
            total += slice.length;
          }
        });
        res.on("end", () => {
          let bodyBufOut = Buffer.concat(chunks);
          const enc = String(res.headers?.["content-encoding"] || "").toLowerCase();
          try {
            if (enc === "gzip") bodyBufOut = zlib.gunzipSync(bodyBufOut, { maxOutputLength: MAX_PROXY_RESPONSE_BYTES });
            else if (enc === "deflate") bodyBufOut = zlib.inflateSync(bodyBufOut, { maxOutputLength: MAX_PROXY_RESPONSE_BYTES });
            else if (enc === "br") bodyBufOut = zlib.brotliDecompressSync(bodyBufOut, { maxOutputLength: MAX_PROXY_RESPONSE_BYTES });
          } catch (_) {}
          const outHeaders = {};
          for (const [k, v] of Object.entries(res.headers || {})) {
            const kl = k.toLowerCase();
            if (["set-cookie", "transfer-encoding", "connection", "content-length", "content-encoding"].includes(kl)) continue;
            outHeaders[kl] = Array.isArray(v) ? v.join(", ") : String(v);
          }
          resolve({
            ok: true,
            statusCode: res.statusCode || 200,
            headers: outHeaders,
            bodyBase64: bodyBufOut.toString("base64"),
          });
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (err) => {
      resolve({
        ok: false,
        statusCode: 502,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify({ error: err.code || err.message || "Preview server unreachable" })).toString("base64"),
      });
    });
    if (bodyBuf && bodyBuf.length > 0) req.write(bodyBuf);
    req.end();
  });
}

async function forwardHttpToPreviewSession(jobId, { method = "GET", forwardPath = "/", headers = {}, bodyBase64 = "" } = {}) {
  const session = activePreviews.get(jobId);
  if (!session) {
    return {
      ok: false,
      statusCode: 404,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from(JSON.stringify({ error: "Live preview session has expired or is not active." })).toString("base64"),
    };
  }
  if (Date.now() >= session.expiresAt.getTime()) {
    await stopPreviewSession(jobId);
    return {
      ok: false,
      statusCode: 410,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from(JSON.stringify({ error: "Live preview session TTL expired and was cleaned up." })).toString("base64"),
    };
  }

  const cleanPath = typeof forwardPath === "string" && forwardPath.startsWith("/") ? forwardPath : `/${String(forwardPath || "")}`;
  const cleanMethod = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(String(method).toUpperCase())
    ? String(method).toUpperCase()
    : "GET";
  const cleanHeaders = sanitizeProxyHeaders(headers);

  const sendToPort = async (targetPort, targetPath) => {
    if (session.provider === "docker_container" && session.containerName) {
      return await execContainerHttpRequest({
        containerName: session.containerName,
        port: targetPort,
        method: cleanMethod,
        forwardPath: targetPath,
        headers: cleanHeaders,
        bodyBase64,
        _spawn: session._spawn || spawn,
      });
    }
    return await directLoopbackHttpRequest({
      port: targetPort,
      method: cleanMethod,
      forwardPath: targetPath,
      headers: cleanHeaders,
      bodyBase64,
    });
  };

  const hasSeparateBackend = Boolean(session.backendPort && session.backendPort !== session.port);
  if (hasSeparateBackend) {
    // Explicit /__api/* proxy prefix strips prefix before hitting backend
    if (/^\/__api(?:\/|$|\?)/i.test(cleanPath)) {
      const stripped = cleanPath.replace(/^\/__api/i, "") || "/";
      return await sendToPort(session.backendPort, stripped.startsWith("/") ? stripped : `/${stripped}`);
    }
    // Standard backend API / health paths route directly to backend service port
    if (/^\/(?:api|graphql|health|trpc)(?:\/|$|\?)/i.test(cleanPath)) {
      return await sendToPort(session.backendPort, cleanPath);
    }
  }

  const primaryRes = await sendToPort(session.port, cleanPath);
  if (
    hasSeparateBackend &&
    primaryRes?.statusCode === 404 &&
    (cleanMethod !== "GET" || (!/\.[a-z0-9]{1,8}(?:\?|$)/i.test(cleanPath) && !/text\/html/i.test(String(cleanHeaders.accept || ""))))
  ) {
    const fallbackRes = await sendToPort(session.backendPort, cleanPath);
    if (fallbackRes && fallbackRes.statusCode !== 404) {
      return fallbackRes;
    }
  }
  return primaryRes;
}

module.exports = {
  registerPreviewSession,
  getPreviewSessionStatus,
  getPreviewResourceSummary,
  getPreviewCapacityLimits,
  stopPreviewSession,
  stopAllPreviewSessions,
  forwardHttpToPreviewSession,
  activePreviews,
};
