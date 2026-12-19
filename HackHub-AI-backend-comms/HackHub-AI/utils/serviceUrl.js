// =============================================
//      HackHub AI — Service URL Normalizer
// =============================================
// Ensures Render `fromService.property: host` bare hostnames
// (e.g. "hackhub-python-ai-service.onrender.com") are converted
// into valid absolute HTTP(S) URLs before calling fetch().

function isLocalOrPrivateHost(hostPart) {
  const hostOnly = hostPart.split(":")[0].toLowerCase().replace(/^\[|\]$/g, "");
  return (
    hostOnly === "localhost" ||
    hostOnly === "127.0.0.1" ||
    hostOnly === "::1" ||
    hostOnly.endsWith(".internal") ||
    !hostOnly.includes(".")
  );
}

/**
 * Normalizes a configured service URL into an absolute origin/base URL without trailing slashes.
 * Returns "" when rawUrl is empty (or invalid) and no fallback is provided.
 */
function normalizeServiceUrl(rawUrl, fallback = "") {
  const candidate = String(rawUrl || "").trim() || String(fallback || "").trim();
  if (!candidate) return "";

  let withScheme = candidate;
  if (!/^https?:\/\//i.test(withScheme)) {
    const scheme = isLocalOrPrivateHost(withScheme) ? "http://" : "https://";
    withScheme = `${scheme}${withScheme}`;
  }

  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

module.exports = {
  normalizeServiceUrl,
};
