// =============================================
//   HackHub AI Execution Worker — Multi-Service & Backing Orchestrator
// =============================================
// Inspects service relationships (databases, Redis, background workers, multi-backend,
// frontend) without trusting or mounting Docker sockets / external host infra.
// Provides topological startup ordering, safe sibling environment injection,
// isolated per-job ephemeral Redis / background worker helpers, and clean teardown.

const fs = require("fs").promises;
const path = require("path");
const { getAvailablePort } = require("./portManager");
const { runCommand, spawnLongRunning } = require("../security/processManager");

/**
 * Inspects declared backing services and background worker entries from workspace manifests.
 * Read-only and deterministic; never executes student scripts during inspection.
 */
async function inspectServiceDependencies(projectDir, discoveredServices = []) {
  const result = {
    requiresRedis: false,
    requiresDatabase: false,
    detectedDatabases: [],
    hasCompose: false,
    backgroundWorkers: [],
    dependencyOrder: [],
  };

  const dbSet = new Set();
  const rootFiles = await fs.readdir(projectDir).catch(() => []);
  for (const cf of ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"]) {
    if (!rootFiles.includes(cf)) continue;
    result.hasCompose = true;
    const raw = await fs.readFile(path.join(projectDir, cf), "utf-8").catch(() => "");
    if (/\bredis\b/i.test(raw)) {
      result.requiresRedis = true;
      dbSet.add("Redis");
    }
    if (/\bpostgres(?:ql)?|postgis\b/i.test(raw)) {
      result.requiresDatabase = true;
      dbSet.add(/postgis/i.test(raw) ? "PostGIS" : "PostgreSQL");
    }
    if (/\bmongo(?:db)?\b/i.test(raw)) {
      result.requiresDatabase = true;
      dbSet.add("MongoDB");
    }
    if (/\bmysql|mariadb\b/i.test(raw)) {
      result.requiresDatabase = true;
      dbSet.add("MySQL");
    }
  }

  for (const svc of discoveredServices) {
    if (svc.role !== "backend") continue;
    const pkgPath = path.join(svc.dir, "package.json");
    const pkgRaw = await fs.readFile(pkgPath, "utf-8").catch(() => "");
    if (pkgRaw) {
      try {
        const pkg = JSON.parse(pkgRaw);
        const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
        if (deps.redis || deps.ioredis || deps.bullmq || deps.bull) {
          result.requiresRedis = true;
          dbSet.add("Redis");
        }
        if (deps.pg || deps.postgres || deps.mongoose || deps.mongodb || deps.mysql2 || deps.prisma) {
          result.requiresDatabase = true;
        }
        const workerCmd = String(pkg.scripts?.worker || "").trim();
        const nodeWorkerMatch = workerCmd.match(/^node\s+([A-Za-z0-9_./-]+)$/);
        if (nodeWorkerMatch) {
          result.backgroundWorkers.push({
            serviceName: svc.name,
            dir: svc.dir,
            runtime: "node",
            cmd: "node",
            args: [nodeWorkerMatch[1]],
            label: `${svc.name}:${nodeWorkerMatch[1]}`,
          });
        }
      } catch (_) {}
    }

    const reqRaw = await fs.readFile(path.join(svc.dir, "requirements.txt"), "utf-8").catch(() => "");
    if (reqRaw) {
      if (/^\s*(?:redis|aioredis|celery)\b/im.test(reqRaw)) {
        result.requiresRedis = true;
        dbSet.add("Redis");
      }
      if (/^\s*(?:psycopg2|asyncpg|pymongo|geoalchemy2|pymysql)\b/im.test(reqRaw)) {
        result.requiresDatabase = true;
      }
    }
    const pyWorker = await fs.lstat(path.join(svc.dir, "worker.py")).then((s) => !s.isSymbolicLink() && s.isFile()).catch(() => false);
    if (pyWorker) {
      result.backgroundWorkers.push({
        serviceName: svc.name,
        dir: svc.dir,
        runtime: "python",
        cmd: "python3",
        args: ["worker.py"],
        label: `${svc.name}:worker.py`,
      });
    }
  }

  result.detectedDatabases = Array.from(dbSet).sort();
  if (result.requiresRedis) result.dependencyOrder.push("ephemeral:redis");
  for (const s of discoveredServices.filter((x) => x.role === "backend")) {
    result.dependencyOrder.push(`backend:${s.name}`);
  }
  for (const w of result.backgroundWorkers) {
    result.dependencyOrder.push(`worker:${w.label}`);
  }
  for (const s of discoveredServices.filter((x) => x.role !== "backend")) {
    result.dependencyOrder.push(`${s.role}:${s.name}`);
  }

  return result;
}

/**
 * Attempts to launch an ephemeral isolated per-job Redis server strictly inside
 * the sandbox container on loopback 127.0.0.1 if redis-server is present in image.
 */
async function startEphemeralRedisIfAvailable(projectDir, options = {}) {
  const { sandboxEnv = {}, jobId, onLog } = options;
  const probe = await runCommand("sh", ["-c", "command -v redis-server"], {
    cwd: projectDir,
    timeoutMs: 3000,
    env: sandboxEnv,
    _spawn: options._spawn,
    _execFile: options._execFile,
  }).catch(() => ({ exitCode: 1 }));

  if (probe.exitCode !== 0) {
    return {
      started: false,
      redisUrl: "",
      limitation: "Ephemeral Redis daemon unavailable in current sandbox image (redis-server not installed).",
    };
  }

  const redisPort = await getAvailablePort(6380);
  const proc = spawnLongRunning(
    "redis-server",
    ["--bind", "127.0.0.1", "--port", String(redisPort), "--save", "", "--appendonly", "no", "--maxmemory", "64mb"],
    {
      cwd: projectDir,
      env: sandboxEnv,
      jobId,
      onLog,
      stage: "STARTING_APPLICATION",
      timeoutMs: options.timeoutMs || 120000,
      _spawn: options._spawn,
      _execFile: options._execFile,
    }
  );
  if (onLog) {
    onLog({
      level: "info",
      stage: "STARTING_APPLICATION",
      message: `Started ephemeral isolated per-job Redis on 127.0.0.1:${redisPort} (PID: ${proc.pid})`,
    });
  }
  return {
    started: true,
    port: redisPort,
    redisUrl: `redis://127.0.0.1:${redisPort}`,
    handle: { ...proc, port: redisPort, serviceRole: "cache", serviceName: "redis", entryPoint: "redis-server" },
  };
}

function startBackgroundWorkerProcess(workerSpec, sharedEnv, options = {}) {
  const proc = spawnLongRunning(workerSpec.cmd, workerSpec.args, {
    cwd: workerSpec.dir,
    env: sharedEnv,
    jobId: options.jobId,
    onLog: options.onLog,
    stage: "STARTING_APPLICATION",
    timeoutMs: options.timeoutMs || 120000,
    _spawn: options._spawn,
    _execFile: options._execFile,
  });
  if (options.onLog) {
    options.onLog({
      level: "info",
      stage: "STARTING_APPLICATION",
      message: `Started background worker ${workerSpec.label} (PID: ${proc.pid})`,
    });
  }
  return { ...proc, serviceRole: "worker", serviceName: workerSpec.serviceName, entryPoint: workerSpec.label };
}

module.exports = {
  inspectServiceDependencies,
  startEphemeralRedisIfAvailable,
  startBackgroundWorkerProcess,
};
