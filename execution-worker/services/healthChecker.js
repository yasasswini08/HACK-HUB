// =============================================
//   HackHub AI Execution Worker — Health Checker
// =============================================
const http = require("http");
const { execFile } = require("child_process");
const { getDockerCommand, getDockerCliEnv } = require("../security/isolationRuntime");

const IN_CONTAINER_HTTP_PROBE_SCRIPT = [
  "const http = require('http');",
  "const port = Number(process.argv[1]);",
  "const reqPath = process.argv[2] || '/';",
  "const timeoutMs = Math.max(200, Math.min(30000, Number(process.argv[3]) || 1500));",
  "const req = http.get({ host: '127.0.0.1', port, path: reqPath, timeout: timeoutMs }, (res) => {",
  "  let bodyPreview = '';",
  "  res.setEncoding('utf8');",
  "  res.on('data', (c) => { if (bodyPreview.length < 512) bodyPreview += c.slice(0, 512 - bodyPreview.length); });",
  "  res.on('end', () => { console.log(JSON.stringify({ ok: true, statusCode: res.statusCode, bodyPreview, error: null })); });",
  "});",
  "req.on('error', (err) => { console.log(JSON.stringify({ ok: false, statusCode: null, bodyPreview: '', error: err.code || err.message })); });",
  "req.on('timeout', () => { req.destroy(); console.log(JSON.stringify({ ok: false, statusCode: null, bodyPreview: '', error: 'timeout' })); });",
].join(" ");

function probeContainerHttpGet(containerName, port, reqPath, timeoutMs = 1500, _execFile = execFile) {
  const start = Date.now();
  const cleanPort = Number(port);
  const cleanPath = reqPath && String(reqPath).startsWith("/") ? String(reqPath) : `/${reqPath || ""}`;
  const clampedTimeout = Math.max(200, Math.min(30000, Number(timeoutMs) || 1500));

  return new Promise((resolve) => {
    if (!containerName || !Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
      return resolve({
        ok: false,
        statusCode: null,
        durationMs: Date.now() - start,
        bodyPreview: "",
        error: "invalid_container_probe_target",
      });
    }

    _execFile(
      getDockerCommand(),
      [
        "exec",
        containerName,
        "node",
        "-e",
        IN_CONTAINER_HTTP_PROBE_SCRIPT,
        String(cleanPort),
        cleanPath,
        String(clampedTimeout),
      ],
      { timeout: clampedTimeout + 2000, maxBuffer: 64 * 1024, env: getDockerCliEnv() },
      (err, stdout, stderr) => {
        const durationMs = Date.now() - start;
        const lines = String(stdout || "").trim().split("\n").filter(Boolean);
        const lastLine = lines[lines.length - 1] || "";
        if (lastLine.startsWith("{")) {
          try {
            const parsed = JSON.parse(lastLine);
            return resolve({
              ok: Boolean(parsed.ok),
              statusCode: parsed.statusCode ?? null,
              durationMs,
              bodyPreview: String(parsed.bodyPreview || "").slice(0, 512),
              error: parsed.error || null,
            });
          } catch (_) {
            // Fall through to error handling
          }
        }
        resolve({
          ok: false,
          statusCode: null,
          durationMs,
          bodyPreview: "",
          error: (err && (err.code || err.message)) || String(stderr || "").trim() || "in_container_probe_failed",
        });
      }
    );
  });
}

function singleHttpGet(port, reqPath, timeoutMs = 1500, containerOptions = null) {
  if (containerOptions && containerOptions.containerName) {
    return probeContainerHttpGet(
      containerOptions.containerName,
      port,
      reqPath,
      timeoutMs,
      containerOptions._execFile || execFile
    );
  }
  return new Promise((resolve) => {
    const start = Date.now();
    const req = http.get(
      {
        host: "127.0.0.1",
        port,
        path: reqPath,
        timeout: timeoutMs,
      },
      (res) => {
        let bodyPreview = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          if (bodyPreview.length < 512) bodyPreview += chunk.slice(0, 512 - bodyPreview.length);
        });
        res.on("end", () => {
          resolve({
            ok: true,
            statusCode: res.statusCode,
            durationMs: Date.now() - start,
            bodyPreview,
            error: null,
          });
        });
      }
    );

    req.on("error", (err) => {
      resolve({
        ok: false,
        statusCode: null,
        durationMs: Date.now() - start,
        bodyPreview: "",
        error: err.code || err.message,
      });
    });

    req.on("timeout", () => {
      req.destroy();
      resolve({
        ok: false,
        statusCode: null,
        durationMs: Date.now() - start,
        bodyPreview: "",
        error: "timeout",
      });
    });
  });
}

/**
 * Polls application URL until it responds with non-5xx HTTP (<500; <400 for root or /health) or until timeout.
 * Never fabricates EPERM or 5xx responses as healthy.
 */
async function probeHealth(port, timeoutMs = 12000, healthPaths = ["/health", "/api/health", "/"], containerOptions = null) {
  const startTime = Date.now();
  const pollIntervalMs = 350;
  let lastError = null;
  let lastStatusCode = null;
  const probedInsideContainer = Boolean(containerOptions && containerOptions.containerName);

  while (Date.now() - startTime < timeoutMs) {
    for (const p of healthPaths) {
      const res = await singleHttpGet(port, p, 1200, containerOptions);
      if (res.ok) {
        lastStatusCode = res.statusCode;
        if (res.statusCode >= 200 && res.statusCode < 300) {
          return {
            healthy: true,
            probedInsideContainer,
            durationMs: Date.now() - startTime,
            statusCode: res.statusCode,
            checkedPath: p,
            bodyPreview: res.bodyPreview,
            error: null,
          };
        }
        if (res.statusCode >= 300 && res.statusCode < 400) {
          lastError = `Server returned redirect HTTP ${res.statusCode} on ${p}`;
        } else if (res.statusCode >= 500) {
          lastError = `Server returned HTTP ${res.statusCode} on ${p}`;
        } else if (res.statusCode === 404 && p === "/" && healthPaths.length === 1) {
          lastError = `Root route returned HTTP 404`;
        }
      } else if (res.error === "EPERM") {
        // NEVER fabricate EPERM / blocked sockets as healthy!
        return {
          healthy: false,
          probedInsideContainer,
          sandboxBlocked: true,
          sandboxed: true,
          durationMs: Date.now() - startTime,
          statusCode: null,
          checkedPath: p,
          sandboxNote: "Loopback socket connection restricted by OS sandbox policy (EPERM). Runtime HTTP health could not be verified.",
          error: "OS sandbox policy blocked loopback HTTP health verification (EPERM).",
        };
      } else {
        lastError = res.error;
      }
    }

    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }

  return {
    healthy: false,
    probedInsideContainer,
    durationMs: Date.now() - startTime,
    statusCode: lastStatusCode,
    checkedPath: healthPaths[0] || "/",
    error: lastError || `Health check timed out after ${timeoutMs / 1000}s on port ${port}.`,
  };
}

/**
 * Probes safe GET endpoints discovered in repository routes without mutating data.
 */
async function probeApiEndpoints(port, pathsToCheck = ["/health", "/api/health", "/api", "/"], containerOptions = null) {
  const uniquePaths = Array.from(new Set(pathsToCheck)).slice(0, 8);
  const probedInsideContainer = Boolean(containerOptions && containerOptions.containerName);
  const results = [];
  for (const p of uniquePaths) {
    const cleanPath = p.startsWith("/") ? p : `/${p}`;
    const res = await singleHttpGet(port, cleanPath, 1500, containerOptions);
    results.push({
      path: cleanPath,
      reachable: res.ok,
      statusCode: res.statusCode,
      healthy: res.ok && res.statusCode >= 200 && res.statusCode < 300,
      probedInsideContainer,
      sandboxBlocked: res.error === "EPERM",
      durationMs: res.durationMs,
      error: res.error,
    });
  }
  return results;
}

/**
 * Generates non-destructive runtime smoke test results strictly labeled as smoke probes,
 * completely distinct from team-authored unit/integration test suites.
 */
async function runSafeSmokeTests({ port, healthCheck, endpointProbes = [] }) {
  const checks = [];
  checks.push({
    name: "HTTP Root / Health Probe",
    passed: !!(healthCheck && healthCheck.healthy),
    statusCode: healthCheck ? healthCheck.statusCode : null,
    details: healthCheck && healthCheck.healthy
      ? `Responded HTTP ${healthCheck.statusCode} on ${healthCheck.checkedPath || "/"}`
      : (healthCheck && healthCheck.error) || "Service did not respond cleanly",
  });

  for (const ep of endpointProbes.slice(0, 5)) {
    if (ep.path === (healthCheck?.checkedPath || "/")) continue;
    // Do NOT treat 401/403/404 as successful application functionality
    const ok = Boolean(ep.reachable && ep.statusCode && ep.statusCode >= 200 && ep.statusCode < 300);
    checks.push({
      name: `GET ${ep.path}`,
      passed: ok,
      statusCode: ep.statusCode,
      details: ep.reachable ? `HTTP ${ep.statusCode} in ${ep.durationMs}ms` : (ep.error || "unreachable"),
    });
  }

  const passed = checks.filter((c) => c.passed).length;
  const failed = checks.length - passed;
  return {
    source: "hackhub_smoke_probe",
    total: checks.length,
    passed,
    failed,
    status: checks.length === 0 ? "skipped" : failed === 0 ? "passed" : passed > 0 ? "partial" : "failed",
    checks,
  };
}

module.exports = {
  probeHealth,
  probeApiEndpoints,
  runSafeSmokeTests,
  probeContainerHttpGet,
  IN_CONTAINER_HTTP_PROBE_SCRIPT,
};
