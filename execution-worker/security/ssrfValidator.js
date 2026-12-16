// =============================================
//   HackHub AI Execution Worker — SSRF Validator
// =============================================
// Blocks requests targeting internal networks, localhost,
// cloud metadata services (AWS/GCP/Azure), and private IPs.

const dns = require("dns").promises;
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
 * Validates a repository or download URL against SSRF rules.
 * @param {string} rawUrl
 * @param {object} options
 * @returns {Promise<{ valid: boolean, error?: string, parsedUrl?: URL }>}
 */
async function validateUrl(rawUrl, options = {}) {
  const { allowLocalhost = false } = options;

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

  if (BLOCKED_HOSTNAMES.includes(hostname) && !allowLocalhost) {
    return { valid: false, error: `Access to internal host '${hostname}' is strictly forbidden.` };
  }

  // Check if hostname is an IP directly
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname) && !allowLocalhost) {
      return { valid: false, error: `Target IP '${hostname}' belongs to a private/reserved network.` };
    }
    return { valid: true, parsedUrl: parsed };
  }

  // Resolve both A and AAAA records through DNS to prevent IPv4/IPv6 SSRF
  try {
    const [v4Addrs, v6Addrs] = await Promise.all([
      dns.resolve4(hostname).catch(() => []),
      dns.resolve6(hostname).catch(() => []),
    ]);
    const addresses = [...v4Addrs, ...v6Addrs];
    if (addresses.length === 0) {
      const fallback = await dns.lookup(hostname, { all: true }).catch(() => []);
      for (const item of fallback) addresses.push(item.address);
    }

    if (addresses.length === 0 && !isTrustedGitHostname(hostname)) {
      return { valid: false, error: `Failed to resolve hostname '${hostname}' to any IP address.` };
    }

    for (const addr of addresses) {
      if (isPrivateIp(addr) && !allowLocalhost) {
        return {
          valid: false,
          error: `Hostname '${hostname}' resolves to private/reserved IP '${addr}'. SSRF blocked.`,
        };
      }
    }
  } catch (dnsErr) {
    if (!isTrustedGitHostname(hostname)) {
      return { valid: false, error: `Failed to resolve hostname '${hostname}': ${dnsErr.message}` };
    }
  }

  return { valid: true, parsedUrl: parsed };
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
    return { valid: true, parsedUrl: parsed };
  }

  return await validateUrl(callbackUrl, { allowLocalhost: false });
}

module.exports = {
  validateUrl,
  validateCallbackUrl,
  isPrivateIp,
  isTrustedGitHostname,
  BLOCKED_HOSTNAMES,
};
