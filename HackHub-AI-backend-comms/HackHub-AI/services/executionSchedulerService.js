// =============================================
//   HackHub AI — Intelligent Capability-Aware Execution Scheduler
// =============================================
// Routes execution jobs deterministically across `standard`, `scientific`, and
// `gpu` worker pools based on detected project requirements, native libraries,
// GPU needs, worker health, heartbeat freshness, and available RAM/disk/slots.

const workerRegistry = require("./workerRegistryService");

function normalizeProjectRequirements(projectProfile = null, fallback = {}) {
  const prof = projectProfile && typeof projectProfile === "object" ? projectProfile : {};
  const est = prof.estimatedResources && typeof prof.estimatedResources === "object" ? prof.estimatedResources : {};
  const requiresGPU = Boolean(prof.requiresGPU);
  const systemLibraries = Array.isArray(prof.systemLibraries) ? prof.systemLibraries.map((s) => String(s).trim()).filter(Boolean) : [];
  const recommendedPool = requiresGPU
    ? "gpu"
    : ["standard", "scientific", "gpu"].includes(String(prof.recommendedWorkerPool || "").toLowerCase())
    ? String(prof.recommendedWorkerPool).toLowerCase()
    : systemLibraries.length > 0
    ? "scientific"
    : "standard";

  const allowStandardFallback =
    requiresGPU
      ? false
      : recommendedPool === "standard"
      ? true
      : Boolean(prof.allowStandardFallback) && systemLibraries.length === 0;

  return {
    projectType: String(prof.projectType || fallback.projectType || "web_application"),
    recommendedPool,
    allowStandardFallback,
    requiresGPU,
    gpuReasons: Array.isArray(prof.gpuReasons) ? prof.gpuReasons : [],
    systemLibraries,
    languages: Array.isArray(prof.languages) ? prof.languages : [],
    frameworks: Array.isArray(prof.frameworks) ? prof.frameworks : [],
    estimatedMemoryMb: Math.max(256, Number(est.memoryMb) || Number(fallback.estimatedMemoryMb) || 1024),
    estimatedDiskMb: Math.max(100, Number(est.workspaceMb) || Number(fallback.estimatedDiskMb) || 250),
    estimatedScratchMb: Math.max(100, Number(est.scratchMb) || Number(fallback.estimatedScratchMb) || 250),
  };
}

function evaluateWorkerFit(worker, reqs, poolTarget) {
  const missing = [];
  const matched = [];

  if (worker.stale) {
    return { eligible: false, code: "WORKER_HEARTBEAT_TIMEOUT", reason: `Worker heartbeat stale (${Math.round(worker.heartbeatAgeMs / 1000)}s)` };
  }
  if (!worker.canExecuteUntrustedCode || !worker.isolated) {
    return { eligible: false, code: "ISOLATION_FAILURE", reason: `Worker lacks verified container isolation (${worker.isolationMode})` };
  }
  if (worker.healthStatus !== "healthy") {
    return { eligible: false, code: "WORKER_UNAVAILABLE", reason: `Worker health status is ${worker.healthStatus}` };
  }

  // Pool and GPU compatibility checks
  if (reqs.requiresGPU) {
    if (worker.poolType !== "gpu" || !worker.gpu?.available) {
      missing.push("CUDA GPU acceleration");
      return { eligible: false, code: "GPU_UNAVAILABLE", reason: "Worker lacks verified NVIDIA/CUDA GPU capability", missing };
    }
    matched.push(`GPU (${worker.gpu.model || "NVIDIA"}${worker.gpu.cudaVersion ? ` CUDA ${worker.gpu.cudaVersion}` : ""})`);
  } else if (poolTarget === "scientific") {
    if (worker.poolType !== "scientific" && worker.poolType !== "gpu") {
      if (!reqs.allowStandardFallback) {
        missing.push("scientific worker pool");
        return { eligible: false, code: "MISSING_WORKER_CAPABILITY", reason: "Standard worker cannot satisfy scientific/geospatial workload requirements", missing };
      }
    }
    if (worker.poolType === "scientific") matched.push("scientific worker pool");
  } else {
    matched.push(`${worker.poolType} pool`);
  }

  // Native system library checks
  if (reqs.systemLibraries.length > 0) {
    const workerLibs = new Set((worker.systemLibraries || []).map((l) => l.toLowerCase()));
    const missingLibs = reqs.systemLibraries.filter((reqLib) => !workerLibs.has(reqLib.toLowerCase()));
    if (missingLibs.length > 0) {
      return {
        eligible: false,
        code: "MISSING_WORKER_CAPABILITY",
        reason: `Worker missing required system libraries: ${missingLibs.join(", ")}`,
        missing: missingLibs,
      };
    }
    matched.push(...reqs.systemLibraries.map((l) => `lib:${l}`));
  }

  // Capacity checks (slots, RAM, disk)
  if (Number(worker.resources?.availableSlots || 0) < 1) {
    return { eligible: false, code: "WORKER_AT_CAPACITY", reason: "No free execution slots available", missing: ["execution slot"] };
  }
  const freeRam = Number(worker.resources?.effectiveFreeMemoryMb || 0);
  if (freeRam > 0 && freeRam < reqs.estimatedMemoryMb) {
    return {
      eligible: false,
      code: "INSUFFICIENT_RAM",
      reason: `Worker available RAM (${freeRam} MB) is below estimated need (${reqs.estimatedMemoryMb} MB)`,
      missing: [`RAM >= ${reqs.estimatedMemoryMb} MB`],
    };
  }
  const freeDisk = Number(worker.resources?.effectiveAvailableDiskMb || 0);
  if (freeDisk > 0 && freeDisk < reqs.estimatedDiskMb) {
    return {
      eligible: false,
      code: "INSUFFICIENT_DISK",
      reason: `Worker available disk (${freeDisk} MB) is below estimated need (${reqs.estimatedDiskMb} MB)`,
      missing: [`Disk >= ${reqs.estimatedDiskMb} MB`],
    };
  }

  //Deterministic score: prefer exact pool match, more free slots, lower active load, and lower latency
  const exactPoolBonus = worker.poolType === reqs.recommendedPool ? 1000 : 0;
  const loadScore = (worker.resources?.availableSlots || 0) * 100 + Math.min(200, Math.floor(freeRam / 128));
  return {
    eligible: true,
    score: exactPoolBonus + loadScore,
    matched,
    missing: [],
  };
}

/**
 * Selects the best compatible worker and reserves capacity atomically before dispatch.
 */
function selectAndReserveWorker({ jobId, projectProfile = null, fallback = {}, allowUnregisteredEnvWorker = null } = {}) {
  const reqs = normalizeProjectRequirements(projectProfile, fallback);
  const allWorkers = workerRegistry.listWorkers({ includeStale: true, includeInternal: true });

  // Single-worker legacy fallback when no explicit worker registrations exist
  if (allWorkers.length === 0 && allowUnregisteredEnvWorker) {
    if (reqs.requiresGPU && !allowUnregisteredEnvWorker.gpu?.available) {
      return {
        scheduled: false,
        usedRegistry: false,
        errorCode: "GPU_UNAVAILABLE",
        retryable: false,
        failureReason: `Project requires GPU/CUDA (${reqs.gpuReasons[0] || "GPU runtime detected"}), but configured execution worker does not have GPU support.`,
        routingDecision: {
          selectedPool: "gpu",
          reason: "GPU acceleration required by project manifests/code.",
          matchedCapabilities: [],
          missingCapabilities: ["CUDA GPU"],
          estimatedResources: { memoryMb: reqs.estimatedMemoryMb, workspaceMb: reqs.estimatedDiskMb, scratchMb: reqs.estimatedScratchMb },
          suggestedPool: "gpu",
        },
      };
    }
    if (reqs.systemLibraries.length > 0) {
      const envLibs = new Set((allowUnregisteredEnvWorker.systemLibraries || []).map((l) => l.toLowerCase()));
      const missingLibs = reqs.systemLibraries.filter((l) => !envLibs.has(l.toLowerCase()));
      if (missingLibs.length > 0) {
        return {
          scheduled: false,
          usedRegistry: false,
          errorCode: "MISSING_WORKER_CAPABILITY",
          retryable: false,
          failureReason: `Project requires native system libraries (${missingLibs.join(", ")}) available only on a compatible scientific worker pool.`,
          routingDecision: {
            selectedPool: "scientific",
            reason: `Requires native system libraries: ${missingLibs.join(", ")}`,
            matchedCapabilities: [],
            missingCapabilities: missingLibs,
            estimatedResources: { memoryMb: reqs.estimatedMemoryMb, workspaceMb: reqs.estimatedDiskMb, scratchMb: reqs.estimatedScratchMb },
            suggestedPool: "scientific",
          },
        };
      }
    }
    return {
      scheduled: true,
      usedRegistry: false,
      workerUrl: allowUnregisteredEnvWorker.internalUrl,
      workerId: allowUnregisteredEnvWorker.workerId || "env_default_worker",
      poolType: allowUnregisteredEnvWorker.poolType || "standard",
      routingDecision: {
        selectedPool: allowUnregisteredEnvWorker.poolType || "standard",
        reason: `Routed to configured ${allowUnregisteredEnvWorker.poolType || "standard"} execution worker.`,
        matchedCapabilities: [`${allowUnregisteredEnvWorker.poolType || "standard"} pool`],
        missingCapabilities: [],
        estimatedResources: { memoryMb: reqs.estimatedMemoryMb, workspaceMb: reqs.estimatedDiskMb, scratchMb: reqs.estimatedScratchMb },
      },
    };
  }

  if (allWorkers.length === 0) {
    return {
      scheduled: false,
      usedRegistry: true,
      errorCode: "WORKER_UNAVAILABLE",
      retryable: true,
      failureReason: "No isolated execution workers are currently registered or reachable.",
      routingDecision: {
        selectedPool: reqs.recommendedPool,
        reason: "No registered execution workers available.",
        matchedCapabilities: [],
        missingCapabilities: [reqs.recommendedPool],
        estimatedResources: { memoryMb: reqs.estimatedMemoryMb, workspaceMb: reqs.estimatedDiskMb, scratchMb: reqs.estimatedScratchMb },
        suggestedPool: reqs.recommendedPool,
      },
    };
  }

  const eligibleCandidates = [];
  const rejections = [];

  for (const w of allWorkers) {
    const fit = evaluateWorkerFit(w, reqs, reqs.recommendedPool);
    if (fit.eligible) {
      eligibleCandidates.push({ worker: w, fit });
    } else {
      rejections.push({ workerId: w.workerId, poolType: w.poolType, ...fit });
    }
  }

  // Deterministic ordering by fit score then workerId
  eligibleCandidates.sort((a, b) => b.fit.score - a.fit.score || a.worker.workerId.localeCompare(b.worker.workerId));

  for (const candidate of eligibleCandidates) {
    const resAttempt = workerRegistry.reserveWorkerCapacity(candidate.worker.workerId, {
      jobId,
      estimatedMemoryMb: reqs.estimatedMemoryMb,
      estimatedDiskMb: reqs.estimatedDiskMb,
      selectedPool: candidate.worker.poolType,
    });
    if (resAttempt.reserved) {
      const reasonParts = [];
      if (reqs.systemLibraries.length > 0) {
        reasonParts.push(`requires ${reqs.systemLibraries.join(", ")}`);
      }
      if (reqs.requiresGPU) {
        reasonParts.push("requires CUDA GPU");
      }
      if (reasonParts.length === 0) {
        reasonParts.push(`matched ${reqs.projectType} on ${candidate.worker.poolType} pool`);
      }

      return {
        scheduled: true,
        usedRegistry: true,
        workerId: candidate.worker.workerId,
        workerUrl: candidate.worker.internalUrl,
        poolType: candidate.worker.poolType,
        reservation: resAttempt.reservation,
        routingDecision: {
          selectedPool: candidate.worker.poolType,
          reason: `Routed to '${candidate.worker.poolType}' pool (${reasonParts.join("; ")}).`,
          matchedCapabilities: candidate.fit.matched,
          missingCapabilities: [],
          estimatedResources: {
            memoryMb: reqs.estimatedMemoryMb,
            workspaceMb: reqs.estimatedDiskMb,
            scratchMb: reqs.estimatedScratchMb,
          },
        },
      };
    }
    if (resAttempt.duplicate) {
      return {
        scheduled: false,
        usedRegistry: true,
        errorCode: "RESOURCE_RESERVATION_FAILURE",
        retryable: false,
        failureReason: resAttempt.reason,
        routingDecision: {
          selectedPool: reqs.recommendedPool,
          reason: resAttempt.reason,
          matchedCapabilities: [],
          missingCapabilities: [],
          estimatedResources: { memoryMb: reqs.estimatedMemoryMb, workspaceMb: reqs.estimatedDiskMb },
        },
      };
    }
  }

  // Classify why scheduling failed without misattributing infrastructure shortages as student errors
  const priorityOrder = [
    "GPU_UNAVAILABLE",
    "MISSING_WORKER_CAPABILITY",
    "INSUFFICIENT_RAM",
    "INSUFFICIENT_DISK",
    "WORKER_AT_CAPACITY",
    "WORKER_HEARTBEAT_TIMEOUT",
    "ISOLATION_FAILURE",
    "WORKER_UNAVAILABLE",
  ];
  let primaryRej = rejections[0] || { code: "WORKER_UNAVAILABLE", reason: "No eligible worker found.", missing: [reqs.recommendedPool] };
  for (const pCode of priorityOrder) {
    const found = rejections.find((r) => r.code === pCode);
    if (found) {
      primaryRej = found;
      break;
    }
  }

  const retryable = ["WORKER_AT_CAPACITY", "WORKER_HEARTBEAT_TIMEOUT", "WORKER_UNAVAILABLE"].includes(primaryRej.code);
  const missingSet = Array.from(new Set(rejections.flatMap((r) => r.missing || [])));

  return {
    scheduled: false,
    usedRegistry: true,
    errorCode: primaryRej.code,
    retryable,
    failureReason: `${primaryRej.reason} (recommended pool: ${reqs.recommendedPool}).`,
    routingDecision: {
      selectedPool: reqs.recommendedPool,
      reason: primaryRej.reason,
      matchedCapabilities: [],
      missingCapabilities: missingSet,
      estimatedResources: {
        memoryMb: reqs.estimatedMemoryMb,
        workspaceMb: reqs.estimatedDiskMb,
        scratchMb: reqs.estimatedScratchMb,
      },
      suggestedPool: reqs.recommendedPool,
    },
  };
}

module.exports = {
  normalizeProjectRequirements,
  evaluateWorkerFit,
  selectAndReserveWorker,
};
