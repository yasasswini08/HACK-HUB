// =============================================
//   HackHub AI Execution Worker — Isolated Install Network & SSRF Proxy Sidecar
// =============================================
// Creates an ephemeral Docker `--internal` network and a hardened, mountless,
// secret-free SSRF-filtering CONNECT proxy sidecar (`hackhub-sandbox:latest`)
// so student install containers have zero direct internet, zero host/bridge route,
// zero private-CIDR route, and zero cloud metadata (`169.254.169.254`) reachability.

const { execFile } = require("child_process");
const { getDockerCommand, getDockerCliEnv, buildWorkerOwnerLabels } = require("./isolationRuntime");
const { getAllowedRegistryHosts } = require("./packageManifestValidator");
const {
  registerJobProcess,
  registerContainerName,
  registerNetworkName,
  removeDockerContainer,
  removeDockerNetwork,
} = require("./processManager");

function buildSidecarProxyScript(allowedHostsArray = []) {
  const hostsJson = JSON.stringify(allowedHostsArray);
  return [
    "const http = require('http');",
    "const net = require('net');",
    "const dns = require('dns').promises;",
    `const ALLOWED = new Set(${hostsJson});`,
    "function isPrivateV4(p) {",
    "  if (!Array.isArray(p) || p.length !== 4) return true;",
    "  const [a,b,c] = p;",
    "  return a===0 || a===10 || (a===100 && b>=64 && b<=127) || a===127 || (a===169 && b===254) || (a===172 && b>=16 && b<=31) || (a===192 && b===168) || (a===192 && b===0 && (c===0 || c===2)) || (a===198 && (b===18 || b===19)) || (a===198 && b===51 && c===100) || (a===203 && b===0 && c===113) || a>=224;",
    "}",
    "function parseV6(ip) {",
    "  let s = String(ip || '').trim().replace(/^\\[|\\]$/g, '');",
    "  if (!s || s.includes('%') || !net.isIPv6(s)) return null;",
    "  if (s.includes('.')) {",
    "    const lc = s.lastIndexOf(':');",
    "    if (lc < 0) return null;",
    "    const t = s.slice(lc + 1);",
    "    if (!net.isIPv4(t)) return null;",
    "    const p = t.split('.').map(Number);",
    "    s = `${s.slice(0, lc + 1)}${((p[0]<<8)|p[1]).toString(16)}:${((p[2]<<8)|p[3]).toString(16)}`;",
    "  }",
    "  const halves = s.split('::');",
    "  if (halves.length > 2) return null;",
    "  let grp = [];",
    "  if (halves.length === 2) {",
    "    const l = halves[0] ? halves[0].split(':') : [];",
    "    const r = halves[1] ? halves[1].split(':') : [];",
    "    const miss = 8 - l.length - r.length;",
    "    if (miss < 1) return null;",
    "    grp = [...l, ...Array(miss).fill('0'), ...r];",
    "  } else { grp = s.split(':'); if (grp.length !== 8) return null; }",
    "  const out = [];",
    "  for (const g of grp) { if (!/^[0-9a-f]{1,4}$/i.test(g)) return null; out.push(parseInt(g, 16)); }",
    "  return out;",
    "}",
    "function isPrivate(ip) {",
    "  const c = String(ip || '').trim().replace(/^\\[|\\]$/g, '');",
    "  if (!c || c.includes('%')) return true;",
    "  const ver = net.isIP(c);",
    "  if (!ver) return true;",
    "  if (ver === 4) return isPrivateV4(c.split('.').map(Number));",
    "  const h = parseV6(c);",
    "  if (!h) return true;",
    "  if (h[0]===0 && h[1]===0 && h[2]===0 && h[3]===0 && h[4]===0 && (h[5]===0 || h[5]===0xffff)) return true;",
    "  if (h[0]===0 && h[1]===0 && h[2]===0 && h[3]===0 && h[4]===0xffff && h[5]===0) return true;",
    "  if (h[0]===0x0064 && h[1]===0xff9b && ((h[2]===0 && h[3]===0 && h[4]===0 && h[5]===0) || h[2]===0x0001)) return true;",
    "  if (h[0]===0x0100 && h[1]===0 && h[2]===0 && h[3]===0) return true;",
    "  if (h[0]===0x2001 && (h[1]===0x0db8 || h[1]===0x0000)) return true;",
    "  if (h[0]===0x2002 && isPrivateV4([h[1]>>8, h[1]&255, h[2]>>8, h[2]&255])) return true;",
    "  if ((h[0]&0xfe00)===0xfc00 || (h[0]&0xffc0)===0xfe80 || (h[0]&0xffc0)===0xfec0 || (h[0]&0xff00)===0xff00) return true;",
    "  return false;",
    "}",
    "async function resolveSafe(host) {",
    "  const h = String(host || '').replace(/^\\[|\\]$/g, '').toLowerCase();",
    "  if (!h || /[@/\\\\?\\s]/.test(h) || net.isIP(h) || !ALLOWED.has(h)) throw new Error('HOST_FORBIDDEN:' + h);",
    "  const [v4, v6] = await Promise.all([dns.resolve4(h).catch(() => []), dns.resolve6(h).catch(() => [])]);",
    "  const all = Array.from(new Set([...v4, ...v6].filter(Boolean)));",
    "  if (!all.length) throw new Error('DNS_EMPTY:' + h);",
    "  for (const ip of all) { if (isPrivate(ip)) throw new Error('PRIVATE_IP_BLOCKED:' + ip); }",
    "  return { ip: all[0], family: net.isIP(all[0]) || 4 };",
    "}",
    "const srv = http.createServer((_req, res) => { res.writeHead(403, {'Content-Type':'text/plain'}); res.end('Forbidden: HTTPS CONNECT only.'); });",
    "srv.on('connect', async (req, sock, head) => {",
    "  try {",
    "    const raw = String(req.url || '');",
    "    const idx = raw.lastIndexOf(':');",
    "    const host = idx > 0 ? raw.slice(0, idx) : raw;",
    "    const portStr = idx > 0 ? raw.slice(idx + 1) : '443';",
    "    if (!/^[1-9][0-9]*$/.test(portStr) || Number(portStr) !== 443) throw new Error('PORT_FORBIDDEN:' + portStr);",
    "    const { ip, family } = await resolveSafe(host);",
    "    const up = net.connect({ host: ip, port: 443, family });",
    "    up.once('connect', () => {",
    "      sock.write('HTTP/1.1 200 Connection Established\\r\\n\\r\\n');",
    "      if (head && head.length) up.write(head);",
    "      up.pipe(sock); sock.pipe(up);",
    "    });",
    "    up.on('error', () => sock.destroy());",
    "    sock.on('error', () => up.destroy());",
    "  } catch (e) {",
    "    try { sock.write('HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\n\\r\\n' + e.message); } catch (_) {}",
    "    sock.destroy();",
    "  }",
    "});",
    "srv.listen(3128, '0.0.0.0', () => { console.log('PROXY_READY'); });",
  ].join(" ");
}

function execDockerAsync(args, { jobId = null, timeoutMs = 15000, _execFile = execFile } = {}) {
  return new Promise((resolve, reject) => {
    const child = _execFile(
      getDockerCommand(),
      args,
      { timeout: timeoutMs, maxBuffer: 512 * 1024, env: getDockerCliEnv() },
      (err, stdout, stderr) => {
        if (err) {
          const msg = `${String(stderr || "").trim()} ${err.message || ""}`.trim();
          return reject(new Error(msg || "docker command failed"));
        }
        resolve(String(stdout || "").trim());
      }
    );
    if (jobId && child) {
      registerJobProcess(jobId, child);
    }
  });
}

/**
 * Starts an isolated `--internal` Docker network and hardened SSRF-filtering
 * CONNECT proxy sidecar for package-manager dependency download.
 * Fails closed on any setup error without falling back to `--network=bridge`.
 */
async function startInstallProxySession({
  jobId = "job",
  image = "hackhub-sandbox:latest",
  shouldAbort = null,
  _execFile = execFile,
} = {}) {
  const safeJob = String(jobId || "job").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 20) || "job";
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const networkName = `hh_int_${safeJob}_${suffix}`;
  const proxyContainerName = `hh_px_${safeJob}_${suffix}`;
  const allowedHosts = Array.from(getAllowedRegistryHosts());
  const script = buildSidecarProxyScript(allowedHosts);

  const cleanup = async () => {
    await removeDockerContainer(proxyContainerName, _execFile);
    await removeDockerNetwork(networkName, _execFile);
  };

  try {
    if (shouldAbort && shouldAbort()) throw new Error("Job aborted before proxy initialization.");

    // Register network and container names BEFORE invoking docker CLI so concurrent
    // cancellation or shutdown always tracks and cleans up even in-flight resources.
    registerNetworkName(jobId, networkName);
    registerContainerName(jobId, proxyContainerName);

    const ownerLabels = buildWorkerOwnerLabels();
    await execDockerAsync(["network", "create", "--driver", "bridge", "--internal", ...ownerLabels, networkName], { jobId, _execFile });
    if (shouldAbort && shouldAbort()) throw new Error("Job aborted during install network creation.");

    await execDockerAsync(
      [
        "run",
        "-d",
        "--rm",
        "--init",
        "--name",
        proxyContainerName,
        ...ownerLabels,
        "--read-only",
        "--network=bridge",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--user=10001:10001",
        "--cpus=0.5",
        "--memory=128m",
        "--memory-swap=128m",
        "--pids-limit=32",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,nodev,mode=1777,size=32m",
        "--tmpfs",
        "/home/hackhub:rw,noexec,nosuid,nodev,uid=10001,gid=10001,mode=0755,size=16m",
        image,
        "node",
        "-e",
        script,
      ],
      { jobId, _execFile }
    );
    if (shouldAbort && shouldAbort()) throw new Error("Job aborted during proxy sidecar startup.");

    await execDockerAsync(["network", "connect", networkName, proxyContainerName], { jobId, _execFile });
    if (shouldAbort && shouldAbort()) throw new Error("Job aborted while attaching proxy to internal network.");

    const pxIp = await execDockerAsync(
      ["inspect", proxyContainerName, "--format", `{{(index .NetworkSettings.Networks "${networkName}").IPAddress}}`],
      { jobId, _execFile }
    );
    if (!pxIp) {
      throw new Error("Failed to resolve proxy sidecar IP on internal Docker network.");
    }

    // Wait briefly until proxy emits PROXY_READY (skipped for mocked _execFile without real logs)
    if (_execFile === execFile) {
      let ready = false;
      for (let i = 0; i < 20; i++) {
        if (shouldAbort && shouldAbort()) throw new Error("Job aborted while waiting for proxy readiness.");
        const logs = await execDockerAsync(["logs", "--tail", "5", proxyContainerName], { jobId, timeoutMs: 3000, _execFile }).catch(() => "");
        if (logs.includes("PROXY_READY")) {
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      if (!ready) {
        throw new Error("SSRF install proxy sidecar failed readiness check.");
      }
    }

    return {
      networkName,
      proxyContainerName,
      proxyUrl: `http://${pxIp}:3128`,
      stop: cleanup,
    };
  } catch (err) {
    await cleanup().catch(() => {});
    const e = new Error(
      `Isolated SSRF-filtered install proxy could not be initialized (failing closed instead of using unrestricted bridge network): ${err.message}`
    );
    e.code = "INSTALL_PROXY_UNAVAILABLE";
    throw e;
  }
}

module.exports = {
  buildSidecarProxyScript,
  startInstallProxySession,
};
