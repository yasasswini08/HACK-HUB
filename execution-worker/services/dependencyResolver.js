// =============================================
//   HackHub AI Execution Worker — Universal Dependency Resolver
// =============================================
// Normalizes dependency manifest extraction, safe declarative Python/Maven resolution,
// SSRF-pinned artifact downloads with checksum validation, and failure classification.

const fs = require("fs").promises;
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const {
  validatePythonRequirementsContent,
  validateRegistryUrl,
} = require("../security/packageManifestValidator");
const { validateUrl, createPinnedLookup } = require("../security/ssrfValidator");
const {
  buildCacheKey,
  hydrateFromCache,
  storeInCache,
} = require("./dependencyCache");

/**
 * Pure-JS safe parser for PEP 621 `[project].dependencies` in `pyproject.toml`.
 * Never executes setup.py or PEP 517 build backends.
 */
function extractDeclarativePyprojectDeps(tomlContent) {
  const text = String(tomlContent || "");
  const lines = text.split(/\r?\n/);
  let currentSection = "";
  let inDepsArray = false;
  let bracketDepth = 0;
  let arrayBuf = "";

  for (const rawLine of lines) {
    const lineNoComment = rawLine.replace(/#.*$/, "").trim();
    if (!lineNoComment) continue;

    const secMatch = lineNoComment.match(/^\[([^\]]+)\]$/);
    if (secMatch && !inDepsArray) {
      currentSection = secMatch[1].trim().toLowerCase();
      continue;
    }

    if (currentSection === "project" && !inDepsArray) {
      const depStart = lineNoComment.match(/^dependencies\s*=\s*(.+)$/);
      if (depStart) {
        inDepsArray = true;
        arrayBuf += " " + depStart[1];
        for (const ch of depStart[1]) {
          if (ch === "[") bracketDepth++;
          else if (ch === "]") bracketDepth--;
        }
        if (bracketDepth <= 0 && depStart[1].includes("[")) {
          inDepsArray = false;
          break;
        }
      }
      continue;
    }

    if (inDepsArray) {
      arrayBuf += " " + lineNoComment;
      for (const ch of lineNoComment) {
        if (ch === "[") bracketDepth++;
        else if (ch === "]") bracketDepth--;
      }
      if (bracketDepth <= 0) {
        inDepsArray = false;
        break;
      }
    }
  }

  const rawStrings = [];
  for (const m of arrayBuf.matchAll(/["']([^"']+)["']/g)) {
    const s = m[1].trim();
    if (s) rawStrings.push(s);
  }

  if (rawStrings.length === 0) {
    return {
      ok: false,
      deps: [],
      error: "No declarative [project].dependencies array found in pyproject.toml.",
    };
  }

  const joined = rawStrings.join("\n");
  const check = validatePythonRequirementsContent(joined);
  if (!check.valid) {
    return { ok: false, deps: [], error: check.error };
  }

  return { ok: true, deps: rawStrings };
}

function pinnedHttpsGetBuffer(rawUrl, options = {}) {
  const { timeoutMs = 15000, maxBytes = 25 * 1024 * 1024 } = options;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (e) {
      return reject(new Error("Invalid URL"));
    }

    validateRegistryUrl(rawUrl)
      .then((regCheck) => {
        if (!regCheck.valid) return reject(new Error(regCheck.error));
        return validateUrl(rawUrl, { allowLocalhost: false, requireDnsResolution: true });
      })
      .then((pinned) => {
        if (!pinned || !pinned.valid || !pinned.resolvedAddress) {
          return reject(new Error(pinned?.error || `SSRF check rejected host ${parsed.hostname}`));
        }
        const req = https.request(
          {
            protocol: "https:",
            hostname: parsed.hostname,
            host: parsed.hostname,
            port: parsed.port ? Number(parsed.port) : 443,
            path: `${parsed.pathname}${parsed.search}`,
            method: "GET",
            timeout: timeoutMs,
            rejectUnauthorized: true,
            lookup: createPinnedLookup(pinned.resolvedAddress, pinned.family || 4),
            headers: {
              "User-Agent": "HackHub-Execution-Worker/2.2",
              Accept: "*/*",
            },
          },
          (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
              res.resume();
              return resolve(pinnedHttpsGetBuffer(new URL(res.headers.location, rawUrl).toString(), options));
            }
            if (res.statusCode !== 200) {
              res.resume();
              return reject(new Error(`HTTP ${res.statusCode} for ${rawUrl}`));
            }
            const chunks = [];
            let total = 0;
            res.on("data", (chunk) => {
              total += chunk.length;
              if (total > maxBytes) {
                req.destroy(new Error(`Artifact exceeded max download cap (${maxBytes} bytes)`));
                return;
              }
              chunks.push(chunk);
            });
            res.on("end", () => resolve(Buffer.concat(chunks)));
            res.on("error", reject);
          }
        );
        req.on("timeout", () => req.destroy(new Error(`Timeout fetching ${rawUrl}`)));
        req.on("error", reject);
        req.end();
      })
      .catch(reject);
  });
}

function parsePomDependencies(pomXml) {
  const xml = String(pomXml || "").replace(/<!--[\s\S]*?-->/g, "");
  const propMap = {};
  const propsBlock = xml.match(/<properties>([\s\S]*?)<\/properties>/i);
  if (propsBlock) {
    for (const m of propsBlock[1].matchAll(/<([a-zA-Z0-9._-]+)>([^<]+)<\/\1>/g)) {
      propMap[m[1]] = m[2].trim();
    }
  }
  const subst = (v) => String(v || "").replace(/\$\{([^}]+)\}/g, (_, k) => propMap[k] || "").trim();

  const deps = [];
  for (const depBlock of xml.matchAll(/<dependency>([\s\S]*?)<\/dependency>/gi)) {
    const body = depBlock[1];
    const g = subst((body.match(/<groupId>([\s\S]*?)<\/groupId>/i) || [])[1]);
    const a = subst((body.match(/<artifactId>([\s\S]*?)<\/artifactId>/i) || [])[1]);
    const v = subst((body.match(/<version>([\s\S]*?)<\/version>/i) || [])[1]);
    const s = subst((body.match(/<scope>([\s\S]*?)<\/scope>/i) || [])[1]) || "compile";
    const t = subst((body.match(/<type>([\s\S]*?)<\/type>/i) || [])[1]) || "jar";
    if (g && a && v && s !== "system" && t === "jar" && !v.includes("${")) {
      deps.push({ groupId: g, artifactId: a, version: v, scope: s });
    }
  }
  return deps;
}

/**
 * Host-side SSRF-pinned Maven Central artifact resolver.
 * Downloads declarative dependencies + `.pom` + `.sha1` verification into `.m2/repository`
 * BEFORE `--network=none` container execution runs `mvn -o`.
 */
async function resolveMavenDependencies(projectDir, options = {}) {
  const { maxArtifacts = 40, maxTotalBytes = 80 * 1024 * 1024, onLog } = options;
  const pomPath = path.join(projectDir, "pom.xml");
  const pomXml = await fs.readFile(pomPath, "utf-8").catch(() => "");
  if (!pomXml) return { exitCode: 1, errors: ["Missing pom.xml"] };

  const m2Base = path.join(projectDir, ".m2", "repository");
  const lockKey = buildCacheKey({ ecosystem: "maven", lockfileContent: pomXml, manifestContent: pomXml });
  const cacheHit = await hydrateFromCache(lockKey, m2Base, { dirMode: 0o2770, fileMode: 0o660 });
  if (cacheHit.hit) {
    if (onLog) onLog({ stage: "INSTALLING_DEPENDENCIES", level: "info", message: `Hydrated verified Maven dependencies from host cache (${cacheHit.bytes} bytes).` });
    return {
      exitCode: 0,
      packageManager: "maven",
      cacheHit: true,
      downloadedCount: 0,
      errors: [],
    };
  }

  const queue = parsePomDependencies(pomXml).map((d) => ({ ...d, depth: 0 }));
  const visited = new Set();
  let totalBytes = 0;
  let downloadedCount = 0;
  const startMs = Date.now();

  while (queue.length > 0 && visited.size < maxArtifacts) {
    const dep = queue.shift();
    const id = `${dep.groupId}:${dep.artifactId}:${dep.version}`;
    if (visited.has(id) || dep.depth > 3) continue;
    visited.add(id);

    const groupPath = dep.groupId.replace(/\./g, "/");
    const baseRel = `${groupPath}/${dep.artifactId}/${dep.version}/${dep.artifactId}-${dep.version}`;
    const baseUrl = `https://repo1.maven.org/maven2/${baseRel}`;

    const [pomBuf, jarBuf, shaBuf] = await Promise.all([
      pinnedHttpsGetBuffer(`${baseUrl}.pom`),
      pinnedHttpsGetBuffer(`${baseUrl}.jar`),
      pinnedHttpsGetBuffer(`${baseUrl}.jar.sha1`).catch(() => null),
    ]);

    if (shaBuf) {
      const expectedSha1 = shaBuf.toString("utf-8").trim().split(/\s+/)[0].toLowerCase();
      const actualSha1 = crypto.createHash("sha1").update(jarBuf).digest("hex").toLowerCase();
      if (/^[a-f0-9]{40}$/.test(expectedSha1) && expectedSha1 !== actualSha1) {
        return {
          exitCode: 1,
          packageManager: "maven",
          durationMs: Date.now() - startMs,
          errors: [`SHA-1 checksum mismatch for Maven artifact ${id}`],
        };
      }
    }

    totalBytes += pomBuf.length + jarBuf.length;
    if (totalBytes > maxTotalBytes) {
      return {
        exitCode: 1,
        packageManager: "maven",
        durationMs: Date.now() - startMs,
        errors: [`Maven dependency download exceeded ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit.`],
      };
    }

    const destDir = path.join(m2Base, groupPath, dep.artifactId, dep.version);
    await fs.mkdir(destDir, { recursive: true });
    await fs.chmod(destDir, 0o2770).catch(() => {});
    await fs.writeFile(path.join(destDir, `${dep.artifactId}-${dep.version}.pom`), pomBuf, { mode: 0o660 });
    await fs.writeFile(path.join(destDir, `${dep.artifactId}-${dep.version}.jar`), jarBuf, { mode: 0o660 });
    downloadedCount++;

    const transitive = parsePomDependencies(pomBuf.toString("utf-8"));
    for (const child of transitive) {
      if (child.scope === "compile" || child.scope === "runtime") {
        queue.push({ ...child, depth: dep.depth + 1 });
      }
    }
  }

  await storeInCache(lockKey, m2Base).catch(() => {});
  return {
    exitCode: 0,
    packageManager: "maven",
    cacheHit: false,
    downloadedCount,
    totalBytes,
    durationMs: Date.now() - startMs,
    errors: [],
  };
}

function classifyInstallFailure({ exitCode, output = "", environmentLimitation = "", timedOut = false }) {
  if (timedOut) return "dependency_timeout";
  if (exitCode === 0) return "ok";
  const text = `${environmentLimitation}\n${output}`;
  if (/ENOSPC|\bErrno\s*28\b|No space left on device|disk quota exceeded/i.test(text)) return "resource_limit_exceeded";
  if (/EACCES|EPERM|permission denied/i.test(text)) return "permission_error";
  if (/malformed|JSON|TOML|SyntaxError/i.test(text)) return "malformed_manifest";
  if (/E404|404 Not Found|No matching distribution|ETARGET|notarget/i.test(text)) return "missing_package";
  if (/ERESOLVE|unable to resolve|version solving failed|Incompatible/i.test(text)) return "dependency_conflict";
  if (/can only install packages when your package\.json and package-lock\.json/i.test(text)) return "lockfile_sync_error";
  if (/ENETUNREACH|EAI_AGAIN|ENOTFOUND|ECONNREFUSED|network|--network=none|NewConnectionError|Temporary failure|Could not resolve/i.test(text)) {
    return environmentLimitation ? "network_blocked" : "registry_unavailable";
  }
  return "dependency_install_failed";
}

module.exports = {
  extractDeclarativePyprojectDeps,
  pinnedHttpsGetBuffer,
  parsePomDependencies,
  resolveMavenDependencies,
  classifyInstallFailure,
};
