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

function isPrivateIp(ip) {
  if (!ip) return false;
  let candidate = String(ip).trim();

  // Handle IPv4-mapped IPv6 addresses (e.g., ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (candidate.toLowerCase().startsWith("::ffff:")) {
    const v4Part = candidate.slice(7);
    if (net.isIPv4(v4Part)) {
      candidate = v4Part;
    } else if (/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/i.test(v4Part)) {
      const [hi, lo] = v4Part.split(":").map((h) => parseInt(h, 16));
      candidate = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
    }
  }

  if (!net.isIP(candidate)) return false;

  // IPv4 Private, Loopback, Link-Local & CGNAT Ranges
  if (net.isIPv4(candidate)) {
    const parts = candidate.split(".").map(Number);
    if (parts[0] === 127) return true; // Loopback 127.0.0.0/8
    if (parts[0] === 10) return true; // Private Class A 10.0.0.0/8
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // Private Class B 172.16.0.0/12
    if (parts[0] === 192 && parts[1] === 168) return true; // Private Class C 192.168.0.0/16
    if (parts[0] === 169 && parts[1] === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64.0.0/10
    if (parts[0] === 0) return true; // Current network 0.0.0.0/8
    if (parts[0] >= 224) return true; // Multicast / reserved
    return false;
  }

  // IPv6 Private, Link-Local & Loopback
  const lower = candidate.toLowerCase();
  if (
    lower === "::1" ||
    lower === "::" ||
    lower.startsWith("fe80:") ||
    lower.startsWith("fc") ||
    lower.startsWith("fd") ||
    lower.startsWith("ff")
  ) {
    return true;
  }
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
  isPrivateIp,
  isTrustedGitHostname,
  BLOCKED_HOSTNAMES,
};
