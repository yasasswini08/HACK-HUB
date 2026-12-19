// =============================================
//   HackHub AI — Async Concurrency Limiter
// =============================================
// Lightweight FIFO semaphore to serialize memory-heavy
// operations (such as Round 1 20 MB PPT/PDF extraction
// and AI evaluation) on RAM-constrained deployments.
// =============================================

function parseConcurrency(raw, fallback = 1, max = 4) {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(max, Math.floor(parsed));
}

function createConcurrencyLimiter({ maxConcurrency = 1, name = "limiter" } = {}) {
  const limit = parseConcurrency(maxConcurrency, 1, 8);
  let active = 0;
  let peakActive = 0;
  let totalCompleted = 0;
  const queue = [];

  const drainNext = () => {
    while (active < limit && queue.length > 0) {
      const next = queue.shift();
      active += 1;
      if (active > peakActive) peakActive = active;
      next.resolve();
    }
  };

  const acquire = () => {
    if (active < limit) {
      active += 1;
      if (active > peakActive) peakActive = active;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      queue.push({ resolve });
    });
  };

  const release = () => {
    active = Math.max(0, active - 1);
    totalCompleted += 1;
    drainNext();
  };

  const run = async (fn) => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const getStats = () => ({
    name,
    maxConcurrency: limit,
    active,
    queued: queue.length,
    peakActive,
    totalCompleted,
  });

  const resetStats = () => {
    peakActive = active;
    totalCompleted = 0;
  };

  return {
    acquire,
    release,
    run,
    getStats,
    resetStats,
  };
}

// Shared process-wide limiter for Round 1 document extraction & evaluation.
// Defaults to concurrency = 1 to prevent overlapping 20 MB buffers on Render 512 MB RAM.
const round1ExtractionLimiter = createConcurrencyLimiter({
  maxConcurrency: parseConcurrency(process.env.ROUND1_EVAL_CONCURRENCY, 1, 4),
  name: "round1_extraction_eval",
});

// Shared process-wide limiter for synchronous upload-time extraction on Render 512 MB RAM.
const uploadExtractionLimiter = createConcurrencyLimiter({
  maxConcurrency: parseConcurrency(process.env.UPLOAD_EXTRACTION_CONCURRENCY, 1, 4),
  name: "upload_document_extraction",
});

module.exports = {
  parseConcurrency,
  createConcurrencyLimiter,
  round1ExtractionLimiter,
  uploadExtractionLimiter,
};
