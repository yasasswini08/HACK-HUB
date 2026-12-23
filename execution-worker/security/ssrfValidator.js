// =============================================
//   HackHub AI Execution Worker — SSRF Validator
// =============================================
// Blocks requests targeting internal networks, localhost,
// cloud metadata services (AWS/GCP/Azure), and private IPs.

const dns = require("dns").promises;
const http = require("http");
const net = require("net");
const { URL } = require("url");

const BLOCKED_HOSTNAMES = [
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "::1",
  "metadata.google.internal",
  "metadata.google",
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "instance-data",
];

function isTrustedGitHostname(hostname) {
  const host = String(hostname || "").toLowerCase();
  return (
    host === "github.com" ||
    host.endsWith(".github.com") ||
    host === "gitlab.com" ||
    host.endsWith(".gitlab.com") ||
    host === "bitbucket.org" ||
    host.endsWith(".bitbucket.org")
  );
}

function isPrivateIpv4Tuple(parts) {
  if (!Array.isArray(parts) || parts.length !== 4) return true;
  const [a, b, c] = parts;
  if (a === 0) return true; // Current network 0.0.0.0/8
  if (a === 10) return true; // Private Class A 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // Private Class B 172.16.0.0/12
  if (a === 192 && b === 168) return true; // Private Class C 192.168.0.0/16
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3 203.0.113.0/24
  if (a >= 224) return true; // Multicast & reserved 224.0.0.0+
  return false;
}

function parseIpv6Hextets(addr) {
  let s = String(addr || "").trim().replace(/^\[|\]$/g, "");
  if (!s || s.includes("%")) return null;
  if (!net.isIPv6(s)) return null;

  if (s.includes(".")) {
    const lastColon = s.lastIndexOf(":");
    if (lastColon < 0) return null;
    const v4Tail = s.slice(lastColon + 1);
    if (!net.isIPv4(v4Tail)) return null;
    const p = v4Tail.split(".").map(Number);
    const hHi = ((p[0] << 8) | p[1]).toString(16);
    const hLo = ((p[2] << 8) | p[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hHi}:${hLo}`;
  }

  const halves = s.split("::");
  if (halves.length > 2) return null;
  let groups = [];
  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves[1] ? halves[1].split(":") : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill("0"), ...right];
  } else {
    groups = s.split(":");
    if (groups.length !== 8) return null;
  }

  const out = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function isPrivateIp(ip) {
  if (!ip) return false;
  const candidate = String(ip).trim().replace(/^\[|\]$/g, "");
  if (candidate.includes("%")) return true;
  const ver = net.isIP(candidate);
  if (!ver) return false;

  if (ver === 4) {
    return isPrivateIpv4Tuple(candidate.split(".").map(Number));
  }

  const h = parseIpv6Hextets(candidate);
  if (!h) return true;

  // ::/96 — Unspecified (::), Loopback (::1), and deprecated IPv4-compatible IPv6 (::w.x.y.z)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true;
  // ::ffff:0:0/96 — IPv4-mapped IPv6 in compressed or expanded notation
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) return true;
  // ::ffff:0:0:0/96 — IPv4-translated (SIIT)
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) return true;
  // 64:ff9b::/96 & 64:ff9b:1::/48 — NAT64 (well-known & local-use, including embedded private IPv4)
  if (h[0] === 0x0064 && h[1] === 0xff9b && ((h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) || h[2] === 0x0001)) {
    return true;
  }
  // 100::/64 — Discard-Only
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
  // 2001:db8::/32 (Documentation) and 2001::/32 (Teredo)
  if (h[0] === 0x2001 && (h[1] === 0x0db8 || h[1] === 0x0000)) return true;
  // 2002::/16 — 6to4 encoding private/reserved IPv4
  if (h[0] === 0x2002 && isPrivateIpv4Tuple([h[1] >> 8, h[1] & 255, h[2] >> 8, h[2] & 255])) return true;
  // fc00::/7 — Unique Local Addresses (fc00::/8 & fd00::/8)
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 — Entire link-local range (fe80..febf)
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 — Deprecated site-local range (fec0..feff)
  if ((h[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 — Multicast
  if ((h[0] & 0xff00) === 0xff00) return true;
  return false;
}

/**
 * Creates a Node `lookup` function pinned to a pre-validated IP address
 * so DNS rebinding cannot occur between URL validation and socket connection.
 */
function createPinnedLookup(pinnedAddress, family = 4) {
  const resolvedFamily = net.isIP(pinnedAddress) || family || 4;
  return function pinnedLookup(_hostname, opts, cb) {
    let callback = cb;
    let options = opts;
    if (typeof opts === "function") {
      callback = opts;
      options = {};
    }
    if (options && options.all) {
      return callback(null, [{ address: pinnedAddress, family: resolvedFamily }]);
    }
    return callback(null, pinnedAddress, resolvedFamily);
  };
}

/**
 * Starts an ephemeral loopback HTTP/CONNECT proxy strictly pinned to a single
 * pre-validated `(targetHost, targetPort, pinnedIp)` triple so child processes
 * like `git` connect ONLY to the validated IP and cannot be redirected or DNS-rebound.
 */
async function createDnsPinnedProxy({ targetHost, targetPort = 443, pinnedIp, family = 4 } = {}) {
  const expectedHost = String(targetHost || "").replace(/^\[|\]$/g, "").toLowerCase();
  const expectedPort = Number(targetPort || 443);
  if (!expectedHost || !pinnedIp || !net.isIP(pinnedIp) || isPrivateIp(pinnedIp)) {
    throw new Error("Refusing to start DNS-pinned proxy without a validated public IP.");
  }

  const sockets = new Set();
  const server = http.createServer((req, res) => {
    try {
      const reqUrl = new URL(req.url);
      const reqHost = reqUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
      const reqPort = Number(reqUrl.port || (reqUrl.protocol === "https:" ? 443 : 80));
      if (reqHost !== expectedHost || reqPort !== expectedPort) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        res.end("Forbidden: proxy target does not match pinned host.");
        return;
      }
      const proxyReq = http.request(
        {
          host: pinnedIp,
          port: expectedPort,
          family: net.isIP(pinnedIp) || family || 4,
          method: req.method,
          path: `${reqUrl.pathname}${reqUrl.search}`,
          headers: { ...req.headers, host: reqUrl.host },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(proxyReq);
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });

  server.on("connect", (req, clientSocket, head) => {
    sockets.add(clientSocket);
    clientSocket.on("close", () => sockets.delete(clientSocket));
    const rawTarget = String(req.url || "");
    const lastColon = rawTarget.lastIndexOf(":");
    const connectHost = (lastColon > 0 ? rawTarget.slice(0, lastColon) : rawTarget)
      .replace(/^\[|\]$/g, "")
      .toLowerCase();
    const connectPort = Number(lastColon > 0 ? rawTarget.slice(lastColon + 1) : 443);

    if (connectHost !== expectedHost || connectPort !== expectedPort) {
      clientSocket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      clientSocket.destroy();
      return;
    }

    const upstream = net.connect({
      host: pinnedIp,
      port: expectedPort,
      family: net.isIP(pinnedIp) || family || 4,
      lookup: createPinnedLookup(pinnedIp, family),
    });
    sockets.add(upstream);
    upstream.on("close", () => sockets.delete(upstream));

    upstream.once("connect", () => {
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head && head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on("error", () => {
      clientSocket.destroy();
    });
    clientSocket.on("error", () => {
      upstream.destroy();
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  return {
    proxyUrl: `http://127.0.0.1:${port}`,
    port,
    pinnedIp,
    targetHost: expectedHost,
    targetPort: expectedPort,
    _server: server,
    close: async () => {
      for (const s of sockets) {
        try {
          s.destroy();
        } catch (_) {}
      }
      sockets.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Validates a repository or download URL against SSRF rules.
 * When `requireDnsResolution` is true, DNS must resolve to at least one
 * public IP address (never bypassed for trusted hosts) and returns the
 * resolved IP(s) so callers can pin connections against DNS rebinding.
 * @param {string} rawUrl
 * @param {object} options
 * @returns {Promise<{ valid: boolean, error?: string, parsedUrl?: URL, resolvedAddress?: string, resolvedAddresses?: string[], family?: number, hostname?: string, port?: number }>}
 */
async function validateUrl(rawUrl, options = {}) {
  const { allowLocalhost = false, requireDnsResolution = false, resolver = null } = options;

  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, error: "URL is empty or invalid" };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (e) {
    return { valid: false, error: `Invalid URL format: ${e.message}` };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, error: `Unsupported protocol '${parsed.protocol}'. Only http: and https: are allowed.` };
  }

  // Reject embedded URL credentials (e.g., https://token@github.com/...)
  if (parsed.username || parsed.password) {
    return { valid: false, error: "Embedded URL credentials are not allowed." };
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));

  if (BLOCKED_HOSTNAMES.includes(hostname) && !allowLocalhost) {
    return { valid: false, error: `Access to internal host '${hostname}' is strictly forbidden.` };
  }

  // Check if hostname is an IP directly
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname) && !allowLocalhost) {
      return { valid: false, error: `Target IP '${hostname}' belongs to a private/reserved network.` };
    }
    const fam = net.isIP(hostname) || 4;
    return {
      valid: true,
      parsedUrl: parsed,
      resolvedAddress: hostname,
      resolvedAddresses: [hostname],
      family: fam,
      hostname,
      port,
    };
  }

  // Resolve both A and AAAA records through DNS to prevent IPv4/IPv6 SSRF
  try {
    let addresses = [];
    if (resolver && typeof resolver.resolve === "function") {
      addresses = await resolver.resolve(hostname);
    } else {
      const [v4Addrs, v6Addrs] = await Promise.all([
        dns.resolve4(hostname).catch(() => []),
        dns.resolve6(hostname).catch(() => []),
      ]);
      addresses = [...v4Addrs, ...v6Addrs];
      if (addresses.length === 0) {
        const fallback = await dns.lookup(hostname, { all: true }).catch(() => []);
        for (const item of fallback) addresses.push(item.address);
      }
    }

    const uniqueAddresses = Array.from(new Set((addresses || []).filter(Boolean)));
    if (uniqueAddresses.length === 0 && (requireDnsResolution || !isTrustedGitHostname(hostname))) {
      return { valid: false, error: `Failed to resolve hostname '${hostname}' to any IP address.` };
    }

    for (const addr of uniqueAddresses) {
      if (isPrivateIp(addr) && !allowLocalhost) {
        return {
          valid: false,
          error: `Hostname '${hostname}' resolves to private/reserved IP '${addr}'. SSRF blocked.`,
        };
      }
    }

    const resolvedAddress = uniqueAddresses[0] || "";
    const family = resolvedAddress ? net.isIP(resolvedAddress) || 4 : 4;
    return {
      valid: true,
      parsedUrl: parsed,
      resolvedAddress,
      resolvedAddresses: uniqueAddresses,
      family,
      hostname,
      port,
    };
  } catch (dnsErr) {
    if (requireDnsResolution || !isTrustedGitHostname(hostname)) {
      return { valid: false, error: `Failed to resolve hostname '${hostname}': ${dnsErr.message}` };
    }
    return { valid: true, parsedUrl: parsed, resolvedAddress: "", resolvedAddresses: [], family: 4, hostname, port };
  }
}

/**
 * Validates callback URLs sent by callers to /execute before forwarding worker secrets.
 */
async function validateCallbackUrl(callbackUrl) {
  if (!callbackUrl) return { valid: true };
  let parsed;
  try {
    parsed = new URL(String(callbackUrl).trim());
  } catch (e) {
    return { valid: false, error: "Invalid callbackUrl format." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, error: "Unsupported callbackUrl protocol." };
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "169.254.169.254" || host === "metadata.google.internal" || host === "169.254.170.2" || host === "100.100.100.200") {
    return { valid: false, error: "Cloud metadata callbackUrl forbidden." };
  }

  const configuredBackend = process.env.BACKEND_INTERNAL_URL || "";
  if (configuredBackend) {
    try {
      const configuredParsed = new URL(configuredBackend);
      if (parsed.origin === configuredParsed.origin) {
        return { valid: true, parsedUrl: parsed };
      }
    } catch (_) {}
  }

  const isLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  if (isLoopback) {
    if (process.env.NODE_ENV === "production") {
      return { valid: false, error: "Loopback callbackUrl forbidden in production unless matching BACKEND_INTERNAL_URL." };
    }
    return { valid: true, parsedUrl: parsed };
  }

  return await validateUrl(callbackUrl, { allowLocalhost: false, requireDnsResolution: true });
}

module.exports = {
  validateUrl,
  validateCallbackUrl,
  createPinnedLookup,
  createDnsPinnedProxy,
  parseIpv6Hextets,
  isPrivateIp,
  isTrustedGitHostname,
  BLOCKED_HOSTNAMES,
};
