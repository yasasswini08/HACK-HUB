// =============================================
//   HackHub AI — Worker Capability Registry & Reservations
// =============================================
// Tracks registered execution workers across `standard`, `scientific`, and `gpu`
// pools, validates capabilities & HMAC heartbeats (preventing impersonation/replay),
// detects stale heartbeats, and manages atomic slot/memory/disk reservations.

const crypto = require("crypto");
const { normalizeServiceUrl } = require("../utils/serviceUrl");
const { isHardenedEnv } = require("../config/env");

const VALID_POOL_TYPES = new Set(["standard", "scientific", "gpu"]);
const CANONICAL_SYSTEM_LIBRARIES = new Set([
  "GDAL",
  "GEOS",
  "PROJ",
  "HDF5",
  "NetCDF",
  "OpenBLAS",
  "LAPACK",
  "GFortran",
  "OpenGL",
]);
const SCIENTIFIC_ONLY_LIBRARIES = new Set(["GDAL", "GEOS", "PROJ", "HDF5", "NetCDF"]);
const WORKER_ID_RE = /^[A-Za-z0-9._-]{3,80}$/;
const INSTANCE_ID_RE = /^[A-Za-z0-9._-]{4,120}$/;
const MAX_NONCE_CACHE_SIZE = 5000;
const HEARTBEAT_CLOCK_SKEW_MS = 60 * 1000;

const registeredWorkers = new Map();
const usedNonces = new Map();
const reservationsByJobId = new Map();

function isForbiddenWorkerHost(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return { alwaysForbidden: true, prodForbidden: true };
  const alwaysForbidden =
    host === "0.0.0.0" ||
    host === "::" ||
    /^169\.254\./.test(host) ||
    /^fe80:/i.test(host) ||
    (host.startsWith("::ffff:") && /^169\.254\./.test(host.slice(7)));
  const privateOrLocal =
    alwaysForbidden ||
    host === "localhost" ||
    host === "::1" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    (/^172\.(\d{1,3})\./.test(host) && Number(host.match(/^172\.(\d{1,3})\./)[1]) >= 16 && Number(host.match(/^172\.(\d{1,3})\./)[1]) <= 31) ||
    (host.startsWith("::ffff:") && isForbiddenWorkerHost(host.slice(7)).prodForbidden);
  return { alwaysForbidden, prodForbidden: privateOrLocal };
}

function getHeartbeatStaleMs() {
  const n = Number(process.env.EXECUTION_WORKER_HEARTBEAT_STALE_MS);
  return Number.isFinite(n) && n >= 5000 ? Math.floor(n) : 45000;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function cleanupExpiredNonces(now = Date.now()) {
  if (usedNonces.size === 0) return;
  for (const [k, exp] of usedNonces.entries()) {
    if (exp <= now) usedNonces.delete(k);
  }
}

/**
 * Verifies shared execution secret plus replay-protected HMAC timestamp + nonce.
 * Strict HMAC is ALWAYS enforced in hardened environments (production/staging)
 * and enforced by default in non-hardened environments unless explicitly opted out
 * for local test harnesses (`STRICT_WORKER_HMAC=false`).
 */
function verifyWorkerAuthAndReplay({ headers = {}, rawBody = "", bodyObj = null } = {}) {
  const normHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    normHeaders[String(k || "").toLowerCase()] = v;
  }

  const secret = String(process.env.EXECUTION_WORKER_SECRET || "").trim();
  if (!secret) {
    if (!isHardenedEnv() && process.env.ALLOW_UNAUTH_LOCAL_DEV === "true") {
      return { ok: true };
    }
    return { ok: false, statusCode: 503, error: "Execution worker secret not configured." };
  }

  const presentedSecret = normHeaders["x-execution-secret"];
  if (!presentedSecret || !timingSafeEqualStr(presentedSecret, secret)) {
    return { ok: false, statusCode: 401, error: "Unauthorized worker credential." };
  }

  const tsHdr = normHeaders["x-worker-timestamp"];
  const nonceHdr = normHeaders["x-worker-nonce"];
  const sigHdr = normHeaders["x-worker-signature"];
  const hardened = isHardenedEnv();
  const strictHmac = hardened ? true : process.env.STRICT_WORKER_HMAC !== "false";

  if (strictHmac && (!tsHdr || !nonceHdr || !sigHdr)) {
    return { ok: false, statusCode: 401, error: "Worker HMAC signature, timestamp, and nonce headers are required." };
  }

  if (tsHdr || nonceHdr || sigHdr) {
    const tsNum = Number(tsHdr);
    const now = Date.now();
    if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > HEARTBEAT_CLOCK_SKEW_MS) {
      return { ok: false, statusCode: 401, error: "Stale or invalid worker request timestamp." };
    }
    const cleanNonce = String(nonceHdr || "").trim();
    if (!cleanNonce || cleanNonce.length < 8 || cleanNonce.length > 128 || /[^A-Za-z0-9._:-]/.test(cleanNonce)) {
      return { ok: false, statusCode: 401, error: "Invalid worker request nonce." };
    }
    const payloadStr = Buffer.isBuffer(rawBody)
      ? rawBody.toString("utf8")
      : (rawBody || JSON.stringify(bodyObj || {}));
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(`${tsHdr}.${cleanNonce}.${payloadStr}`)
      .digest("hex");
    if (!sigHdr || !timingSafeEqualStr(String(sigHdr).trim(), expectedSig)) {
      return { ok: false, statusCode: 401, error: "Invalid worker request signature." };
    }

    cleanupExpiredNonces(now);
    const nonceKey = `${cleanNonce}`;
    if (usedNonces.has(nonceKey)) {
      return { ok: false, statusCode: 401, error: "Replayed worker nonce rejected." };
    }
    if (usedNonces.size >= MAX_NONCE_CACHE_SIZE) {
      return { ok: false, statusCode: 429, error: "Worker replay protection nonce cache saturated; retry shortly." };
    }
    usedNonces.set(nonceKey, now + HEARTBEAT_CLOCK_SKEW_MS * 2);
  }

  return { ok: true };
}

function validateWorkerCapabilityPayload(payload = {}, { partialHeartbeat = false } = {}) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, error: "Worker payload must be an object." };
  }
  const workerId = String(payload.workerId || "").trim();
  if (!WORKER_ID_RE.test(workerId)) {
    return { valid: false, error: "Invalid or missing workerId (3-80 safe characters required)." };
  }

  let poolType = payload.poolType !== undefined ? String(payload.poolType).trim().toLowerCase() : undefined;
  if (!partialHeartbeat || poolType !== undefined) {
    if (!VALID_POOL_TYPES.has(poolType)) {
      return { valid: false, error: `Invalid poolType '${poolType}'; must be standard, scientific, or gpu.` };
    }
  }

  let cleanInternalUrl = undefined;
  if (payload.internalUrl !== undefined && payload.internalUrl !== "") {
    cleanInternalUrl = normalizeServiceUrl(String(payload.internalUrl));
    if (!cleanInternalUrl || cleanInternalUrl.length > 512) {
      return { valid: false, error: "Invalid worker internalUrl." };
    }
    try {
      const parsed = new URL(cleanInternalUrl);
      if (parsed.username || parsed.password) {
        return { valid: false, error: "Worker internalUrl must not contain credentials." };
      }
      const hostChecks = isForbiddenWorkerHost(parsed.hostname);
      if (hostChecks.alwaysForbidden) {
        return { valid: false, error: "Worker internalUrl cannot target metadata or unspecified addresses." };
      }
      if (isHardenedEnv()) {
        if (parsed.protocol !== "https:") {
          return { valid: false, error: "Production worker internalUrl must use https://." };
        }
        if (hostChecks.prodForbidden) {
          return { valid: false, error: "Production worker internalUrl cannot target private/loopback/internal hosts." };
        }
      }
    } catch (_) {
      return { valid: false, error: "Unparseable worker internalUrl." };
    }
  } else if (!partialHeartbeat) {
    return { valid: false, error: "Worker internalUrl is required during registration." };
  }

  let cleanInstanceId = undefined;
  if (payload.instanceId !== undefined && payload.instanceId !== "") {
    const candInst = String(payload.instanceId).trim();
    if (!INSTANCE_ID_RE.test(candInst)) {
      return { valid: false, error: "Invalid worker instanceId format." };
    }
    cleanInstanceId = candInst;
  }

  const res = payload.resources && typeof payload.resources === "object" ? payload.resources : {};
  const maxConcurrency = res.maxConcurrency !== undefined ? Number(res.maxConcurrency) : (partialHeartbeat ? undefined : 2);
  const activeJobs = res.activeJobs !== undefined ? Number(res.activeJobs) : (partialHeartbeat ? undefined : 0);
  const cpus = res.cpus !== undefined ? Number(res.cpus) : (partialHeartbeat ? undefined : 1);
  const totalMemoryMb = res.totalMemoryMb !== undefined ? Number(res.totalMemoryMb) : (partialHeartbeat ? undefined : 1024);
  const freeMemoryMb = res.freeMemoryMb !== undefined ? Number(res.freeMemoryMb) : (partialHeartbeat ? undefined : totalMemoryMb);
  const availableDiskMb = res.availableDiskMb !== undefined ? Number(res.availableDiskMb) : (partialHeartbeat ? undefined : 750);

  if (maxConcurrency !== undefined && (!Number.isFinite(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 64)) {
    return { valid: false, error: "Invalid resources.maxConcurrency (must be 1..64)." };
  }
  if (activeJobs !== undefined && (!Number.isFinite(activeJobs) || activeJobs < 0 || activeJobs > 128)) {
    return { valid: false, error: "Invalid resources.activeJobs." };
  }
  if (freeMemoryMb !== undefined && (!Number.isFinite(freeMemoryMb) || freeMemoryMb < 0)) {
    return { valid: false, error: "Invalid resources.freeMemoryMb." };
  }
  if (availableDiskMb !== undefined && (!Number.isFinite(availableDiskMb) || availableDiskMb < 0)) {
    return { valid: false, error: "Invalid resources.availableDiskMb." };
  }

  const iso = payload.isolation && typeof payload.isolation === "object" ? payload.isolation : null;
  if (!partialHeartbeat && (!iso || typeof iso.isolated !== "boolean" || typeof iso.canExecuteUntrustedCode !== "boolean")) {
    return { valid: false, error: "Worker isolation attestation object is required during registration." };
  }

  const gpu = payload.gpu && typeof payload.gpu === "object" ? payload.gpu : null;
  if (gpu && gpu.available === true) {
    if (poolType !== undefined && poolType !== "gpu") {
      return { valid: false, error: "Only 'gpu' pool workers may declare verified GPU availability." };
    }
    if (!String(gpu.model || "").trim()) {
      return { valid: false, error: "Worker claiming GPU availability must include verified gpu.model metadata." };
    }
    const gpuCount = Number(gpu.count ?? 1);
    if (!Number.isFinite(gpuCount) || gpuCount < 1) {
      return { valid: false, error: "Worker claiming GPU availability must specify gpu.count >= 1." };
    }
    if (!String(gpu.cudaVersion || "").trim() && gpu.verified !== true) {
      return { valid: false, error: "Worker claiming GPU availability must include cudaVersion or verified attestation." };
    }
  }

  let validatedSystemLibraries = undefined;
  if (payload.systemLibraries !== undefined) {
    if (!Array.isArray(payload.systemLibraries)) {
      return { valid: false, error: "systemLibraries must be an array." };
    }
    const outLibs = new Set();
    for (const rawLib of payload.systemLibraries) {
      const clean = String(rawLib || "").trim();
      if (!clean) continue;
      const canonical = Array.from(CANONICAL_SYSTEM_LIBRARIES).find(
        (known) => known.toLowerCase() === clean.toLowerCase()
      );
      if (!canonical) {
        return { valid: false, error: `Unsupported or unverified system library claim: '${clean}'.` };
      }
      if (poolType === "standard" && SCIENTIFIC_ONLY_LIBRARIES.has(canonical)) {
        return { valid: false, error: `Standard pool workers cannot self-assert scientific native library '${canonical}'.` };
      }
      outLibs.add(canonical);
    }
    validatedSystemLibraries = Array.from(outLibs).sort();
  }

  const normalizeStrList = (arr, limit = 64) =>
    Array.isArray(arr)
      ? Array.from(new Set(arr.map((x) => String(x || "").trim()).filter((x) => x && x.length <= 64))).slice(0, limit)
      : undefined;

  return {
    valid: true,
    normalized: {
      workerId,
      instanceId: cleanInstanceId,
      poolType,
      internalUrl: cleanInternalUrl,
      availableRuntimes: normalizeStrList(payload.availableRuntimes, 32),
      runtimeVersions: payload.runtimeVersions && typeof payload.runtimeVersions === "object" ? payload.runtimeVersions : undefined,
      supportedFrameworks: normalizeStrList(payload.supportedFrameworks, 64),
      systemLibraries: validatedSystemLibraries,
      resources: {
        ...(cpus !== undefined ? { cpus: Math.max(1, Math.min(128, Math.round(cpus))) } : {}),
        ...(totalMemoryMb !== undefined ? { totalMemoryMb: Math.max(256, Math.round(totalMemoryMb)) } : {}),
        ...(freeMemoryMb !== undefined ? { freeMemoryMb: Math.max(0, Math.round(freeMemoryMb)) } : {}),
        ...(availableDiskMb !== undefined ? { availableDiskMb: Math.max(0, Math.round(availableDiskMb)) } : {}),
        ...(maxConcurrency !== undefined ? { maxConcurrency: Math.floor(maxConcurrency) } : {}),
        ...(activeJobs !== undefined ? { activeJobs: Math.floor(activeJobs) } : {}),
        ...(res.maxContainerMemoryMb !== undefined ? { maxContainerMemoryMb: Math.max(256, Math.round(Number(res.maxContainerMemoryMb) || 1024)) } : {}),
      },
      gpu: gpu
        ? {
            available: Boolean(gpu.available),
            model: String(gpu.model || "").slice(0, 80),
            cudaVersion: String(gpu.cudaVersion || "").slice(0, 24),
            count: Math.max(0, Math.floor(Number(gpu.count || (gpu.available ? 1 : 0)))),
            verified: Boolean(gpu.available && (gpu.verified === true || String(gpu.cudaVersion || "").trim())),
          }
        : undefined,
      healthStatus: payload.healthStatus ? String(payload.healthStatus).slice(0, 48) : undefined,
      isolation: iso
        ? {
            mode: String(iso.mode || "unknown").slice(0, 48),
            isolated: Boolean(iso.isolated),
            canExecuteUntrustedCode: Boolean(iso.canExecuteUntrustedCode),
            realDockerVerified: Boolean(iso.realDockerVerified),
            sandboxImage: String(iso.sandboxImage || "").slice(0, 128),
          }
        : undefined,
      timestampMs: payload.timestamp ? Date.parse(payload.timestamp) : NaN,
    },
  };
}

function registerWorker(payload = {}) {
  const check = validateWorkerCapabilityPayload(payload, { partialHeartbeat: false });
  if (!check.valid) {
    const err = new Error(check.error);
    err.statusCode = 400;
    throw err;
  }
  const n = check.normalized;
  const now = Date.now();
  const staleMs = getHeartbeatStaleMs();
  const existing = registeredWorkers.get(n.workerId);
  if (existing) {
    const isExistingStale = now - existing.lastHeartbeatAt > staleMs;
    const urlChanged = n.internalUrl && existing.internalUrl && n.internalUrl !== existing.internalUrl;
    const poolChanged = n.poolType && existing.poolType && n.poolType !== existing.poolType;
    const instanceChanged = existing.instanceId && n.instanceId && existing.instanceId !== n.instanceId;
    if (!isExistingStale && (urlChanged || poolChanged || instanceChanged)) {
      const err = new Error(
        `Worker ID '${n.workerId}' is already actively registered under a different endpoint, pool, or instance identity.`
      );
      err.statusCode = 409;
      throw err;
    }
  }

  const record = {
    workerId: n.workerId,
    instanceId: n.instanceId || existing?.instanceId || "",
    poolType: n.poolType,
    internalUrl: n.internalUrl,
    availableRuntimes: n.availableRuntimes || [],
    runtimeVersions: n.runtimeVersions || {},
    supportedFrameworks: n.supportedFrameworks || [],
    systemLibraries: n.systemLibraries || [],
    resources: {
      cpus: n.resources.cpus || 1,
      totalMemoryMb: n.resources.totalMemoryMb || 1024,
      freeMemoryMb: n.resources.freeMemoryMb ?? 1024,
      availableDiskMb: n.resources.availableDiskMb ?? 750,
      maxConcurrency: n.resources.maxConcurrency || 2,
      activeJobs: n.resources.activeJobs || 0,
      maxContainerMemoryMb: n.resources.maxContainerMemoryMb || n.resources.totalMemoryMb || 1024,
    },
    gpu: n.gpu || { available: false, model: "", cudaVersion: "", count: 0, verified: false },
    healthStatus: n.healthStatus || (n.isolation.canExecuteUntrustedCode ? "healthy" : "degraded_no_isolation"),
    isolation: n.isolation,
    registeredAt: existing?.registeredAt || now,
    lastHeartbeatAt: now,
    lastPayloadTs: Number.isFinite(n.timestampMs) ? n.timestampMs : now,
  };
  registeredWorkers.set(record.workerId, record);
  return sanitizeWorkerPublicView(record, { includeInternal: true });
}

function recordWorkerHeartbeat(payload = {}) {
  const check = validateWorkerCapabilityPayload(payload, { partialHeartbeat: true });
  if (!check.valid) {
    const err = new Error(check.error);
    err.statusCode = 400;
    throw err;
  }
  const n = check.normalized;
  const existing = registeredWorkers.get(n.workerId);
  if (!existing) {
    // Allow automatic upsert ONLY if full registration fields are included
    if (n.poolType && n.internalUrl && n.isolation) {
      return registerWorker(payload);
    }
    const err = new Error(`Worker '${n.workerId}' must register before sending heartbeats.`);
    err.statusCode = 404;
    throw err;
  }

  // Prevent worker impersonation / silent identity, URL, or pool mutation on heartbeat
  if (existing.instanceId && n.instanceId && existing.instanceId !== n.instanceId) {
    const err = new Error(`Heartbeat instanceId mismatch for registered worker '${n.workerId}'.`);
    err.statusCode = 409;
    throw err;
  }
  if (n.internalUrl && n.internalUrl !== existing.internalUrl) {
    const err = new Error(`Heartbeat cannot alter registered internalUrl for active worker '${n.workerId}'.`);
    err.statusCode = 409;
    throw err;
  }
  if (n.poolType && n.poolType !== existing.poolType) {
    const err = new Error(`Heartbeat cannot mutate registered poolType for worker '${n.workerId}'.`);
    err.statusCode = 409;
    throw err;
  }
  if (n.gpu?.available === true && (!existing.gpu?.available || existing.poolType !== "gpu")) {
    const err = new Error(`Heartbeat cannot escalate worker '${n.workerId}' to GPU availability.`);
    err.statusCode = 403;
    throw err;
  }
  if (n.systemLibraries && n.systemLibraries.some((lib) => SCIENTIFIC_ONLY_LIBRARIES.has(lib) && existing.poolType === "standard")) {
    const err = new Error(`Heartbeat cannot grant scientific native libraries to standard worker '${n.workerId}'.`);
    err.statusCode = 403;
    throw err;
  }

  // Reject out-of-order / replayed older payload timestamps
  if (Number.isFinite(n.timestampMs) && n.timestampMs < existing.lastPayloadTs - 5000) {
    const err = new Error("Stale worker heartbeat timestamp rejected (older than last accepted update).");
    err.statusCode = 409;
    throw err;
  }

  const now = Date.now();
  if (!existing.instanceId && n.instanceId) existing.instanceId = n.instanceId;
  if (n.availableRuntimes) existing.availableRuntimes = n.availableRuntimes;
  if (n.supportedFrameworks) existing.supportedFrameworks = n.supportedFrameworks;
  if (n.systemLibraries && existing.poolType !== "standard") existing.systemLibraries = n.systemLibraries;
  existing.resources = { ...existing.resources, ...n.resources };
  if (n.gpu && existing.poolType === "gpu") existing.gpu = n.gpu;
  if (n.isolation) existing.isolation = n.isolation;
  if (n.healthStatus) existing.healthStatus = n.healthStatus;
  existing.lastHeartbeatAt = now;
  if (Number.isFinite(n.timestampMs)) existing.lastPayloadTs = n.timestampMs;
  registeredWorkers.set(existing.workerId, existing);
  return sanitizeWorkerPublicView(existing, { includeInternal: true });
}

function computeWorkerReservations(workerId) {
  let reservedSlots = 0;
  let reservedMemoryMb = 0;
  let reservedDiskMb = 0;
  for (const res of reservationsByJobId.values()) {
    if (res.workerId === workerId) {
      reservedSlots += 1;
      reservedMemoryMb += res.estimatedMemoryMb;
      reservedDiskMb += res.estimatedDiskMb;
    }
  }
  return { reservedSlots, reservedMemoryMb, reservedDiskMb };
}

function enrichWorkerRuntimeState(record, staleMs = getHeartbeatStaleMs()) {
  const ageMs = Date.now() - record.lastHeartbeatAt;
  const stale = ageMs > staleMs;
  const resUsage = computeWorkerReservations(record.workerId);
  const reportedActive = Number(record.resources?.activeJobs || 0);
  const effectiveActiveJobs = Math.max(reportedActive, resUsage.reservedSlots);
  const maxConc = Number(record.resources?.maxConcurrency || 2);
  const freeMemoryMb = Math.max(0, Number(record.resources?.freeMemoryMb || 0) - resUsage.reservedMemoryMb);
  const availableDiskMb = Math.max(0, Number(record.resources?.availableDiskMb || 0) - resUsage.reservedDiskMb);
  const isolated = Boolean(record.isolation?.canExecuteUntrustedCode && record.isolation?.isolated !== false);
  const healthy = !stale && record.healthStatus === "healthy" && isolated;

  return {
    ...record,
    stale,
    heartbeatAgeMs: ageMs,
    healthy,
    reservedSlots: resUsage.reservedSlots,
    reservedMemoryMb: resUsage.reservedMemoryMb,
    reservedDiskMb: resUsage.reservedDiskMb,
    effectiveActiveJobs,
    availableSlots: Math.max(0, maxConc - effectiveActiveJobs),
    effectiveFreeMemoryMb: freeMemoryMb,
    effectiveAvailableDiskMb: availableDiskMb,
  };
}

function sanitizeWorkerPublicView(worker, { includeInternal = false } = {}) {
  const enriched = worker.effectiveActiveJobs !== undefined ? worker : enrichWorkerRuntimeState(worker);
  const base = {
    workerId: enriched.workerId,
    poolType: enriched.poolType,
    availableRuntimes: enriched.availableRuntimes,
    supportedFrameworks: enriched.supportedFrameworks,
    systemLibraries: enriched.systemLibraries,
    gpu: enriched.gpu,
    healthStatus: enriched.stale ? "heartbeat_stale" : enriched.healthStatus,
    healthy: enriched.healthy,
    stale: enriched.stale,
    heartbeatAgeMs: enriched.heartbeatAgeMs,
    isolated: Boolean(enriched.isolation?.isolated),
    canExecuteUntrustedCode: Boolean(enriched.isolation?.canExecuteUntrustedCode),
    isolationMode: String(enriched.isolation?.mode || "unknown"),
    resources: {
      cpus: enriched.resources?.cpus || 1,
      totalMemoryMb: enriched.resources?.totalMemoryMb || 0,
      effectiveFreeMemoryMb: enriched.effectiveFreeMemoryMb,
      effectiveAvailableDiskMb: enriched.effectiveAvailableDiskMb,
      maxConcurrency: enriched.resources?.maxConcurrency || 1,
      effectiveActiveJobs: enriched.effectiveActiveJobs,
      availableSlots: enriched.availableSlots,
    },
    lastHeartbeatAt: new Date(enriched.lastHeartbeatAt).toISOString(),
  };
  if (includeInternal) {
    base.internalUrl = enriched.internalUrl;
  }
  return base;
}

function listWorkers({ includeStale = true, includeInternal = false, poolType = null } = {}) {
  const staleMs = getHeartbeatStaleMs();
  const list = [];
  for (const rec of registeredWorkers.values()) {
    if (poolType && rec.poolType !== poolType) continue;
    const enriched = enrichWorkerRuntimeState(rec, staleMs);
    if (!includeStale && enriched.stale) continue;
    list.push(sanitizeWorkerPublicView(enriched, { includeInternal }));
  }
  return list;
}

function reserveWorkerCapacity(workerId, { jobId, estimatedMemoryMb = 1024, estimatedDiskMb = 250, selectedPool = "standard" } = {}) {
  if (!jobId) {
    return { reserved: false, reason: "jobId is required for capacity reservation." };
  }
  if (reservationsByJobId.has(jobId)) {
    const existing = reservationsByJobId.get(jobId);
    return { reserved: false, duplicate: true, reason: `Job ${jobId} already holds reservation on ${existing.workerId}.` };
  }
  const rec = registeredWorkers.get(workerId);
  if (!rec) {
    return { reserved: false, reason: `Worker '${workerId}' not registered.` };
  }
  const enriched = enrichWorkerRuntimeState(rec);
  if (enriched.stale || !enriched.healthy) {
    return { reserved: false, reason: `Worker '${workerId}' is unhealthy or stale.` };
  }
  if (enriched.availableSlots < 1) {
    return { reserved: false, reason: `Worker '${workerId}' concurrency capacity exhausted.` };
  }
  const needMem = Math.max(0, Number(estimatedMemoryMb) || 0);
  const needDisk = Math.max(0, Number(estimatedDiskMb) || 0);
  const memCeiling = Math.max(enriched.effectiveFreeMemoryMb, Number(rec.resources?.maxContainerMemoryMb || 0) - enriched.reservedMemoryMb);
  if (needMem > 0 && memCeiling < needMem) {
    return { reserved: false, reason: `Worker '${workerId}' has insufficient RAM (${memCeiling} MB < ${needMem} MB).` };
  }
  if (needDisk > 0 && Number(rec.resources?.availableDiskMb || 0) > 0 && enriched.effectiveAvailableDiskMb < needDisk) {
    return { reserved: false, reason: `Worker '${workerId}' has insufficient disk (${enriched.effectiveAvailableDiskMb} MB < ${needDisk} MB).` };
  }

  const reservation = {
    jobId,
    workerId,
    selectedPool,
    estimatedMemoryMb: needMem,
    estimatedDiskMb: needDisk,
    createdAt: Date.now(),
  };
  reservationsByJobId.set(jobId, reservation);
  return { reserved: true, reservation };
}

function releaseWorkerReservation(jobId) {
  if (!jobId) return false;
  return reservationsByJobId.delete(jobId);
}

function getPoolAvailabilitySummary() {
  const workers = listWorkers({ includeStale: true, includeInternal: false });
  const pools = {};
  for (const p of ["standard", "scientific", "gpu"]) {
    const members = workers.filter((w) => w.poolType === p);
    const healthyMembers = members.filter((w) => w.healthy);
    pools[p] = {
      poolType: p,
      totalWorkers: members.length,
      healthyWorkers: healthyMembers.length,
      availableSlots: healthyMembers.reduce((sum, w) => sum + w.availableSlots, 0),
      maxFreeMemoryMb: healthyMembers.reduce((m, w) => Math.max(m, w.resources.effectiveFreeMemoryMb), 0),
      maxAvailableDiskMb: healthyMembers.reduce((m, w) => Math.max(m, w.resources.effectiveAvailableDiskMb), 0),
      systemLibraries: Array.from(new Set(healthyMembers.flatMap((w) => w.systemLibraries || []))).sort(),
      gpuAvailable: healthyMembers.some((w) => w.gpu?.available),
    };
  }
  return {
    pools,
    totalRegisteredWorkers: workers.length,
    totalHealthyWorkers: workers.filter((w) => w.healthy).length,
    activeReservations: reservationsByJobId.size,
  };
}

function clearWorkerRegistryForTests() {
  registeredWorkers.clear();
  reservationsByJobId.clear();
  usedNonces.clear();
}

module.exports = {
  VALID_POOL_TYPES,
  getHeartbeatStaleMs,
  verifyWorkerAuthAndReplay,
  validateWorkerCapabilityPayload,
  registerWorker,
  recordWorkerHeartbeat,
  listWorkers,
  reserveWorkerCapacity,
  releaseWorkerReservation,
  getPoolAvailabilitySummary,
  sanitizeWorkerPublicView,
  clearWorkerRegistryForTests,
  _getInternalWorkerRecord: (workerId) => registeredWorkers.get(workerId) || null,
  _getReservationCount: () => reservationsByJobId.size,
};
