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
  "169.254.169.254",
  "instance-data",
];

function isPrivateIp(ip) {
  if (!net.isIP(ip)) return false;

  // IPv4 Private & Reserved Ranges
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts[0] === 127) return true; // Loopback
    if (parts[0] === 10) return true; // Private Class A
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // Private Class B
    if (parts[0] === 192 && parts[1] === 168) return true; // Private Class C
    if (parts[0] === 169 && parts[1] === 254) return true; // Link-local / Cloud metadata
    if (parts[0] === 0) return true; // Current network
    return false;
  }

  // IPv6 Private & Loopback
  const lower = ip.toLowerCase();
  if (lower === "::1" || lower.startsWith("fe80:") || lower.startsWith("fc00:") || lower.startsWith("fd00:")) {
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

  const hostname = parsed.hostname.toLowerCase();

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

  // Resolve hostname through DNS to prevent DNS rebinding
  try {
    const addresses = await dns.resolve(hostname);
    for (const addr of addresses) {
      if (isPrivateIp(addr) && !allowLocalhost) {
        return {
          valid: false,
          error: `Hostname '${hostname}' resolves to private/reserved IP '${addr}'. SSRF blocked.`,
        };
      }
    }
  } catch (dnsErr) {
    // If DNS fails for public github.com, let git handle or report lookup failure
    if (!hostname.includes("github.com") && !hostname.includes("gitlab.com")) {
      return { valid: false, error: `Failed to resolve hostname '${hostname}': ${dnsErr.message}` };
    }
  }

  return { valid: true, parsedUrl: parsed };
}

module.exports = {
  validateUrl,
  isPrivateIp,
  BLOCKED_HOSTNAMES,
};
