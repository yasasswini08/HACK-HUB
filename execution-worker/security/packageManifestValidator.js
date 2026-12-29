// =============================================
//   HackHub AI Execution Worker — Package Manifest & Config Validator
// =============================================
// Validates npm/pnpm/yarn/pip/Maven/Gradle manifests, lockfiles, and package-manager
// config files against SSRF, local file:// schemes, git/VCS URLs, and arbitrary script hooks
// before any dependency resolution runs.

const fs = require("fs").promises;
const path = require("path");
const os = require("os");
const net = require("net");
const { validateUrl, isPrivateIp } = require("./ssrfValidator");
const { readRequirementFileText, parsePyprojectManifest } = require("../services/resourcePlanner");

const BASE_ALLOWED_REGISTRY_HOSTS = [
  "registry.npmjs.org",
  "registry.yarnpkg.com",
  "pypi.org",
  "files.pythonhosted.org",
  "repo.maven.apache.org",
  "repo1.maven.org",
  "proxy.golang.org",
  "sum.golang.org",
  "crates.io",
  "static.crates.io",
  "index.crates.io",
  "rubygems.org",
  "index.rubygems.org",
  "repo.packagist.org",
];

function getAllowedRegistryHosts() {
  const hosts = new Set(BASE_ALLOWED_REGISTRY_HOSTS);
  const extra = String(process.env.EXECUTION_INSTALL_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  for (const h of extra) {
    if (!net.isIP(h) && h !== "localhost" && !h.endsWith(".local") && !h.endsWith(".internal")) {
      hosts.add(h);
    }
  }
  return hosts;
}

function isAllowedRegistryHost(hostname, allowedHosts = getAllowedRegistryHosts()) {
  const clean = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  return allowedHosts.has(clean);
}

async function validateRegistryUrl(rawUrl, options = {}) {
  const { requireDnsResolution = false, resolver = null, allowedHosts = getAllowedRegistryHosts() } = options;
  if (!rawUrl || typeof rawUrl !== "string") {
    return { valid: false, error: "Empty registry or tarball URL." };
  }
  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    return { valid: false, error: `Invalid dependency URL '${trimmed.slice(0, 80)}': ${err.message}` };
  }
  if (parsed.protocol !== "https:") {
    return { valid: false, error: `Blocked non-HTTPS dependency URL protocol '${parsed.protocol}' (${trimmed.slice(0, 80)}).` };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: "Embedded credentials in dependency URL are forbidden." };
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIP(hostname) || isPrivateIp(hostname)) {
    return { valid: false, error: `Direct IP or private host '${hostname}' is forbidden in dependency URLs.` };
  }
  if (!isAllowedRegistryHost(hostname, allowedHosts)) {
    return { valid: false, error: `Registry/tarball host '${hostname}' is not in the allowed public registry allowlist.` };
  }
  const ssrfRes = await validateUrl(trimmed, { allowLocalhost: false, requireDnsResolution, resolver });
  if (!ssrfRes.valid) {
    return { valid: false, error: ssrfRes.error || `SSRF check blocked dependency URL '${trimmed.slice(0, 80)}'.` };
  }
  return { valid: true, parsedUrl: parsed, hostname };
}

function hasUnsafeUriOrGitScheme(spec) {
  const s = String(spec || "").trim();
  if (!s) return false;
  if (/^(?:git(?:\+[a-z0-9-]+)?|github|gitlab|bitbucket|gist|file|link|portal|ssh|http|ftp):/i.test(s)) {
    return true;
  }
  if (/(?:^|[\s@])(?:git\+[a-z0-9-]+:\/\/|ssh:\/\/|file:\/\/|ftp:\/\/|http:\/\/)/i.test(s)) {
    return true;
  }
  // GitHub shorthand in package.json (e.g. "user/repo" or "user/repo#branch"), excluding scoped @org/pkg
  if (!s.startsWith("@") && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:#[^\s]+)?$/.test(s)) {
    return true;
  }
  return false;
}

async function validateUrlStringsInText(text, label, options = {}) {
  const urlMatches = String(text || "").match(/https?:\/\/[^\s"'`<>()[\]{}]+/gi) || [];
  const checked = new Set();
  for (const raw of urlMatches) {
    const clean = raw.replace(/[),;]+$/, "");
    if (checked.has(clean)) continue;
    checked.add(clean);
    const res = await validateRegistryUrl(clean, options);
    if (!res.valid) {
      return { valid: false, error: `Unsafe URL in ${label}: ${res.error}` };
    }
  }
  if (/\b(?:git(?:\+[a-z0-9-]+)?|ssh|file|ftp):\/\//i.test(String(text || ""))) {
    return { valid: false, error: `Unsafe VCS or file:// dependency URL rejected in ${label}.` };
  }
  return { valid: true };
}

function getWorkspaceAncestorDirs(projectDir, workspaceRoot = "") {
  const dirs = [];
  const tmpRoot = path.resolve(os.tmpdir());
  const stopBoundary = workspaceRoot ? path.resolve(workspaceRoot) : "";
  let cur = path.resolve(projectDir);
  for (let depth = 0; depth < 8; depth++) {
    if (cur === tmpRoot || path.basename(cur) === "hackhub-sandboxes") break;
    const parent = path.dirname(cur);
    if (cur === parent) break;
    dirs.push(cur);
    if (stopBoundary && cur === stopBoundary) break;
    if (path.basename(parent).startsWith("job_")) break;
    cur = parent;
  }
  return dirs;
}

async function resolveWorkspaceSubdirs(projectDir, rawPatterns) {
  const resolvedRoot = await fs.realpath(projectDir).catch(() => path.resolve(projectDir));
  const patterns = Array.isArray(rawPatterns)
    ? rawPatterns
    : rawPatterns && Array.isArray(rawPatterns.packages)
    ? rawPatterns.packages
    : [];
  const out = new Set();

  for (const pat of patterns) {
    if (typeof pat !== "string") continue;
    const clean = pat.trim().replace(/^!\s*/, "");
    if (!clean || clean.startsWith("!")) continue;
    if (clean.includes("..")) {
      out.add(null); // signal path escape
      continue;
    }
    if (clean.endsWith("/*") || clean.endsWith("/**")) {
      const baseRel = clean.replace(/\/\*\*?$/, "");
      const baseAbs = path.resolve(resolvedRoot, baseRel || ".");
      if (baseAbs !== resolvedRoot && !baseAbs.startsWith(resolvedRoot + path.sep)) {
        out.add(null);
        continue;
      }
      const entries = await fs.readdir(baseAbs, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (!e.isDirectory() || e.name === "node_modules" || e.name === ".git") continue;
        const candidate = path.join(baseAbs, e.name);
        const realCand = await fs.realpath(candidate).catch(() => "");
        if (!realCand || !realCand.startsWith(resolvedRoot + path.sep)) {
          out.add(null);
        } else {
          out.add(realCand);
        }
      }
    } else {
      const candidate = path.resolve(resolvedRoot, clean);
      const realCand = await fs.realpath(candidate).catch(() => "");
      if (realCand) {
        if (realCand !== resolvedRoot && !realCand.startsWith(resolvedRoot + path.sep)) {
          out.add(null);
        } else {
          out.add(realCand);
        }
      }
    }
  }
  return Array.from(out);
}

async function validateNodeConfigFilesInDir(dirPath, options = {}) {
  const checkFileExists = async (name) => {
    try {
      const st = await fs.lstat(path.join(dirPath, name));
      return st.isFile();
    } catch {
      return false;
    }
  };

  for (const hookCfg of [".pnpmfile.cjs", "pnpmfile.js"]) {
    if (await checkFileExists(hookCfg)) {
      return { valid: false, error: `Blocked custom package-manager hook file '${hookCfg}' in workspace.` };
    }
  }

  for (const rcFile of [".npmrc", ".yarnrc", ".yarnrc.yml"]) {
    if (!(await checkFileExists(rcFile))) continue;
    const raw = await fs.readFile(path.join(dirPath, rcFile), "utf-8").catch(() => "");
    if (
      /(?:^|\n)\s*(?:yarnPath|plugins|cafile|caFilePath|cert|key|script-shell|onload-script|unsafe-perm|unsafeHttpWhitelist)\s*[:=]/im.test(raw) ||
      /(?:^|\n)\s*ignore-scripts\s*=\s*false\b/im.test(raw) ||
      /(?:^|\n)\s*enableScripts\s*:\s*true\b/im.test(raw) ||
      /(?:^|\n)\s*(?:http-?proxy|https-?proxy|proxy|httpProxy|httpsProxy)\s*[:=]/im.test(raw)
    ) {
      return { valid: false, error: `Blocked unsafe directive in '${rcFile}'.` };
    }
    const urlCheck = await validateUrlStringsInText(raw, rcFile, options);
    if (!urlCheck.valid) return urlCheck;
  }
  return { valid: true };
}

async function validatePackageJsonDependencies(pkg, options = {}) {
  const depMaps = [
    pkg.dependencies,
    pkg.devDependencies,
    pkg.optionalDependencies,
    pkg.peerDependencies,
    pkg.overrides,
    pkg.resolutions,
  ];
  const inspectSpecMap = async (obj) => {
    if (!obj || typeof obj !== "object") return { valid: true };
    for (const [depName, spec] of Object.entries(obj)) {
      if (spec && typeof spec === "object") {
        const nested = await inspectSpecMap(spec);
        if (!nested.valid) return nested;
        continue;
      }
      const s = String(spec || "").trim();
      if (!s) continue;
      if (s.startsWith("https://")) {
        const uCheck = await validateRegistryUrl(s, options);
        if (!uCheck.valid) {
          return { valid: false, error: `Unsafe dependency URL for '${depName}': ${uCheck.error}` };
        }
      } else if (hasUnsafeUriOrGitScheme(s) || s.includes("://")) {
        return { valid: false, error: `Unsafe dependency specifier for '${depName}': '${s.slice(0, 80)}'.` };
      }
    }
    return { valid: true };
  };
  for (const m of depMaps) {
    const check = await inspectSpecMap(m);
    if (!check.valid) return check;
  }
  return { valid: true };
}

async function validateNodeManifestAndConfigs(projectDir, options = {}) {
  const checkFileExists = async (name) => {
    try {
      const st = await fs.lstat(path.join(projectDir, name));
      return st.isFile();
    } catch {
      return false;
    }
  };

  // Validate projectDir AND ancestor directories within workspace boundary
  const dirsToInspect = getWorkspaceAncestorDirs(projectDir, options.workspaceRoot || "");
  for (const dirPath of dirsToInspect) {
    const cfgCheck = await validateNodeConfigFilesInDir(dirPath, options);
    if (!cfgCheck.valid) return cfgCheck;
  }

  const pkgPath = path.join(projectDir, "package.json");
  let rootPkg = null;
  if (await checkFileExists("package.json")) {
    try {
      rootPkg = JSON.parse(await fs.readFile(pkgPath, "utf-8"));
    } catch (parseErr) {
      return {
        valid: false,
        malformedManifest: true,
        error: `Malformed package.json rejected before installation: ${parseErr.message}`,
      };
    }
    const pkgDepCheck = await validatePackageJsonDependencies(rootPkg, options);
    if (!pkgDepCheck.valid) return pkgDepCheck;
  }

  // Validate declared npm/yarn/pnpm workspace subpackage directories as well
  if (rootPkg && rootPkg.workspaces) {
    const wsDirs = await resolveWorkspaceSubdirs(projectDir, rootPkg.workspaces);
    for (const wsDir of wsDirs) {
      if (wsDir === null) {
        return { valid: false, error: "Unsafe workspace path traversal or escaping symlink in package.json workspaces." };
      }
      const wsCfg = await validateNodeConfigFilesInDir(wsDir, options);
      if (!wsCfg.valid) return wsCfg;
      const wsPkgPath = path.join(wsDir, "package.json");
      const hasWsPkg = await fs.lstat(wsPkgPath).then((s) => s.isFile()).catch(() => false);
      if (hasWsPkg) {
        let wsPkg;
        try {
          wsPkg = JSON.parse(await fs.readFile(wsPkgPath, "utf-8"));
        } catch (parseErr) {
          return {
            valid: false,
            malformedManifest: true,
            error: `Malformed workspace package.json rejected (${path.relative(projectDir, wsPkgPath)}): ${parseErr.message}`,
          };
        }
        const wsDepCheck = await validatePackageJsonDependencies(wsPkg, options);
        if (!wsDepCheck.valid) return wsDepCheck;
      }
    }
  }

  for (const lockName of ["package-lock.json", "npm-shrinkwrap.json"]) {
    if (!(await checkFileExists(lockName))) continue;
    try {
      const raw = await fs.readFile(path.join(projectDir, lockName), "utf-8");
      const lock = JSON.parse(raw);
      const visit = async (node) => {
        if (!node || typeof node !== "object") return { valid: true };
        if (typeof node.resolved === "string" && node.resolved) {
          const resCheck = await validateRegistryUrl(node.resolved, options);
          if (!resCheck.valid) {
            return { valid: false, error: `Unsafe resolved URL in ${lockName}: ${resCheck.error}` };
          }
        }
        if (typeof node.version === "string" && (hasUnsafeUriOrGitScheme(node.version) || node.version.includes("://"))) {
          if (node.version.startsWith("https://")) {
            const verCheck = await validateRegistryUrl(node.version, options);
            if (!verCheck.valid) return { valid: false, error: `Unsafe version URL in ${lockName}: ${verCheck.error}` };
          } else {
            return { valid: false, error: `Unsafe dependency version URI in ${lockName}: '${node.version.slice(0, 80)}'.` };
          }
        }
        if (node.packages && typeof node.packages === "object") {
          for (const child of Object.values(node.packages)) {
            const r = await visit(child);
            if (!r.valid) return r;
          }
        }
        if (node.dependencies && typeof node.dependencies === "object") {
          for (const child of Object.values(node.dependencies)) {
            const r = await visit(child);
            if (!r.valid) return r;
          }
        }
        return { valid: true };
      };
      const lockRes = await visit(lock);
      if (!lockRes.valid) return lockRes;
    } catch (_) {
      return { valid: false, error: `Malformed ${lockName} rejected before installation.` };
    }
  }

  for (const textLock of ["yarn.lock", "pnpm-lock.yaml"]) {
    if (!(await checkFileExists(textLock))) continue;
    const raw = await fs.readFile(path.join(projectDir, textLock), "utf-8").catch(() => "");
    const urlCheck = await validateUrlStringsInText(raw, textLock, options);
    if (!urlCheck.valid) return urlCheck;
    if (/\b(?:file|link|portal|github|gitlab|bitbucket):/i.test(raw)) {
      return { valid: false, error: `Blocked local file/link or shorthand VCS dependency reference in ${textLock}.` };
    }
  }

  return { valid: true };
}

const PEP508_MARKER_VARS = new Set([
  "python_version",
  "python_full_version",
  "os_name",
  "sys_platform",
  "platform_release",
  "platform_system",
  "platform_version",
  "platform_machine",
  "platform_python_implementation",
  "implementation_name",
  "implementation_version",
  "extra",
]);

function isValidPep508Marker(markerExpr) {
  const s = String(markerExpr || "").trim();
  if (!s || s.length > 200 || /[;`${}\\]/.test(s)) return false;
  // Tokenize quoted literals, parens, comparators, or bare marker identifiers/ops cleanly
  const tokenRe = /"[^"\r\n]*"|'[^'\r\n]*'|===|==|!=|<=|>=|<|>|\(|\)|[a-zA-Z_][a-zA-Z0-9_]*|\S+/g;
  const tokens = s.match(tokenRe);
  if (!tokens || tokens.length === 0) return false;
  let hasVar = false;
  let parenDepth = 0;
  for (const tok of tokens) {
    if (tok === "(") {
      parenDepth += 1;
      continue;
    }
    if (tok === ")") {
      parenDepth -= 1;
      if (parenDepth < 0) return false;
      continue;
    }
    if (
      (tok.startsWith('"') && tok.endsWith('"')) ||
      (tok.startsWith("'") && tok.endsWith("'"))
    ) {
      const inner = tok.slice(1, -1);
      if (!/^[a-zA-Z0-9._+\-\s]+$/.test(inner)) return false;
      continue;
    }
    if (/^(?:===?|!=|<=|>=|<|>|and|or|not|in)$/.test(tok)) {
      continue;
    }
    if (PEP508_MARKER_VARS.has(tok)) {
      hasVar = true;
      continue;
    }
    return false;
  }
  return parenDepth === 0 && hasVar;
}

function validatePythonRequirementsContent(reqContent) {
  const normalized = String(reqContent || "")
    .replace(/\r\n/g, "\n")
    .replace(/\\\n/g, " ");
  const lines = normalized.split("\n");
  for (const rawLine of lines) {
    const cleaned = rawLine.replace(/(?:^|\s)#.*$/, "").trim();
    if (!cleaned) continue;

    // Strip valid PEP 440/pip --hash=sha256:... tokens; reject any other option flags (-i, --index-url, -c, -f, -r, -e, etc.)
    const withoutHashes = cleaned.replace(/(?:^|\s)--hash=(?:sha256|sha384|sha512):[a-fA-F0-9]+(?=\s|$)/g, " ").trim();
    if (!withoutHashes) continue;

    const firstSemi = withoutHashes.indexOf(";");
    const specPart = firstSemi === -1 ? withoutHashes : withoutHashes.slice(0, firstSemi).trim();
    const markerPart = firstSemi === -1 ? "" : withoutHashes.slice(firstSemi + 1).trim();

    if (firstSemi !== -1 && (withoutHashes.indexOf(";", firstSemi + 1) !== -1 || !isValidPep508Marker(markerPart))) {
      return {
        valid: false,
        error: `Unsafe requirements.txt entry rejected: ${cleaned.slice(0, 80)}`,
      };
    }

    if (
      !specPart ||
      /(?:^|\s)-/.test(specPart) ||
      /(?:git|hg|svn|bzr)\+/i.test(specPart) ||
      /@\s*(?:https?|ftp|ssh|file):/i.test(specPart) ||
      /(?:https?|ftp|ssh|file):\/\//i.test(specPart) ||
      /(?:^|\s)(?:\.\.?\/|\/|~\/|\.$)/.test(specPart) ||
      /[;`$]/.test(specPart)
    ) {
      return {
        valid: false,
        error: `Unsafe requirements.txt entry rejected: ${cleaned.slice(0, 80)}`,
      };
    }
  }
  return { valid: true };
}

async function validatePythonConfigs(projectDir, options = {}) {
  const dirsToInspect = getWorkspaceAncestorDirs(projectDir, options.workspaceRoot || "");
  for (const dirPath of dirsToInspect) {
    for (const pipCfg of ["pip.conf", "pip.ini", ".pypirc"]) {
      const exists = await fs.lstat(path.join(dirPath, pipCfg)).then((s) => s.isFile()).catch(() => false);
      if (exists) {
        return { valid: false, error: `Blocked custom pip configuration file '${pipCfg}' in workspace.` };
      }
    }
  }
  const pyprojPath = path.join(projectDir, "pyproject.toml");
  const hasPyproj = await fs.lstat(pyprojPath).then((s) => s.isFile()).catch(() => false);
  if (hasPyproj) {
    const pyprojRaw = await readRequirementFileText(pyprojPath);
    const parsedToml = parsePyprojectManifest(pyprojRaw);
    if (parsedToml.unsafeCustomIndexReason) {
      return { valid: false, error: parsedToml.unsafeCustomIndexReason };
    }
  }
  const reqPath = path.join(projectDir, "requirements.txt");
  const hasReqs = await fs.lstat(reqPath).then((s) => s.isFile()).catch(() => false);
  if (hasReqs) {
    const content = await readRequirementFileText(reqPath);
    return validatePythonRequirementsContent(content);
  }
  return { valid: true };
}

async function validateJavaManifests(projectDir, options = {}) {
  for (const manifest of ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts"]) {
    const p = path.join(projectDir, manifest);
    const exists = await fs.lstat(p).then((s) => s.isFile()).catch(() => false);
    if (!exists) continue;
    const raw = await fs.readFile(p, "utf-8").catch(() => "");
    if (manifest === "pom.xml") {
      // Ignore standard W3C XML schema namespaces on <project ...> attributes while validating <url>...</url> entries (including CDATA)
      const urlTags = Array.from(raw.matchAll(/<url>\s*(?:<!\[CDATA\[\s*)?([^\s<\]]+)(?:\s*\]\]>)?\s*<\/url>/gi)).map((m) => m[1]);
      for (const u of urlTags) {
        if (/^https?:\/\//i.test(u)) {
          const check = await validateRegistryUrl(u, options);
          if (!check.valid) {
            return { valid: false, error: `Unsafe repository URL in pom.xml: ${check.error}` };
          }
        }
      }
      if (/\b(?:file|ftp|ssh):\/\//i.test(raw)) {
        return { valid: false, error: "Unsafe file:// or non-HTTPS repository scheme rejected in pom.xml." };
      }
    } else {
      const check = await validateUrlStringsInText(raw, manifest, options);
      if (!check.valid) return check;
    }
  }
  return { valid: true };
}

async function isInsideWorkspaceRoot(projectDir, candidateRelPath) {
  if (!candidateRelPath || path.isAbsolute(candidateRelPath) || candidateRelPath.includes("..")) {
    return false;
  }
  try {
    const rootReal = await fs.realpath(projectDir);
    const resolved = path.resolve(projectDir, candidateRelPath);
    const resolvedReal = await fs.realpath(resolved).catch(() => resolved);
    return resolvedReal === rootReal || resolvedReal.startsWith(rootReal + path.sep);
  } catch (_) {
    return false;
  }
}

async function validateGoConfigs(projectDir, options = {}) {
  for (const manifest of ["go.mod", "go.work"]) {
    const p = path.join(projectDir, manifest);
    const st = await fs.lstat(p).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    const raw = await fs.readFile(p, "utf-8").catch(() => "");
    const urlCheck = await validateUrlStringsInText(raw, manifest, options);
    if (!urlCheck.valid) return urlCheck;
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const cleaned = line.replace(/\/\/.*$/, "").trim();
      if (!cleaned) continue;
      const repMatch = cleaned.match(/^(?:replace\s+)?\S+(?:\s+\S+)?\s*=>\s*(\S+)/);
      if (repMatch) {
        const target = repMatch[1];
        if (target.startsWith("/") || target.startsWith("..") || target.startsWith("~")) {
          return { valid: false, error: `Blocked external/absolute replace path '${target}' in ${manifest}.` };
        }
        if ((target.startsWith("./") || target.includes("/")) && !target.includes(".")) {
          const ok = await isInsideWorkspaceRoot(projectDir, target);
          if (!ok) {
            return { valid: false, error: `Blocked escaping workspace replace path '${target}' in ${manifest}.` };
          }
        }
      }
    }
  }
  return { valid: true };
}

async function validateCargoConfigs(projectDir, options = {}) {
  for (const cfgRel of [".cargo/config.toml", ".cargo/config"]) {
    const st = await fs.lstat(path.join(projectDir, cfgRel)).catch(() => null);
    if (st && (st.isFile() || st.isSymbolicLink())) {
      const raw = await fs.readFile(path.join(projectDir, cfgRel), "utf-8").catch(() => "");
      if (/\b(?:registry|replace-with|source)\b/i.test(raw)) {
        return { valid: false, error: `Blocked custom Cargo config override in '${cfgRel}'.` };
      }
    }
  }
  const tomlPath = path.join(projectDir, "Cargo.toml");
  const st = await fs.lstat(tomlPath).catch(() => null);
  if (st && st.isFile()) {
    const raw = await fs.readFile(tomlPath, "utf-8").catch(() => "");
    const urlCheck = await validateUrlStringsInText(raw, "Cargo.toml", options);
    if (!urlCheck.valid) return urlCheck;
    if (/\bgit\s*=\s*["']/.test(raw)) {
      return { valid: false, error: "Blocked external git dependency source in Cargo.toml." };
    }
    for (const m of raw.matchAll(/\bpath\s*=\s*["']([^"']+)["']/g)) {
      if (!(await isInsideWorkspaceRoot(projectDir, m[1]))) {
        return { valid: false, error: `Blocked external path dependency '${m[1]}' in Cargo.toml.` };
      }
    }
  }
  return { valid: true };
}

async function validateRubyConfigs(projectDir, options = {}) {
  const gemPath = path.join(projectDir, "Gemfile");
  const st = await fs.lstat(gemPath).catch(() => null);
  if (st && st.isFile()) {
    const raw = await fs.readFile(gemPath, "utf-8").catch(() => "");
    const urlCheck = await validateUrlStringsInText(raw, "Gemfile", options);
    if (!urlCheck.valid) return urlCheck;
    if (/\b(?:git|github|gist|bitbucket)\s*:/i.test(raw)) {
      return { valid: false, error: "Blocked arbitrary VCS/git gem source in Gemfile." };
    }
    for (const m of raw.matchAll(/\bpath\s*:\s*["']([^"']+)["']/g)) {
      if (!(await isInsideWorkspaceRoot(projectDir, m[1]))) {
        return { valid: false, error: `Blocked external local path gem '${m[1]}' in Gemfile.` };
      }
    }
  }
  return { valid: true };
}

async function validateComposerConfigs(projectDir, options = {}) {
  const compPath = path.join(projectDir, "composer.json");
  const st = await fs.lstat(compPath).catch(() => null);
  if (st && st.isFile()) {
    const raw = await fs.readFile(compPath, "utf-8").catch(() => "");
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { valid: false, malformedManifest: true, error: `Malformed composer.json rejected: ${e.message}` };
    }
    const urlCheck = await validateUrlStringsInText(raw, "composer.json", options);
    if (!urlCheck.valid) return urlCheck;
    if (Array.isArray(parsed.repositories)) {
      for (const repo of parsed.repositories) {
        if (!repo || typeof repo !== "object") continue;
        const repoType = String(repo.type || "").toLowerCase();
        if (repoType === "vcs" || repoType === "git" || repoType === "artifact") {
          return { valid: false, error: `Blocked unsafe custom Composer repository type '${repoType}'.` };
        }
        if (repoType === "path" && !(await isInsideWorkspaceRoot(projectDir, String(repo.url || "")))) {
          return { valid: false, error: `Blocked escaping Composer path repository '${repo.url}'.` };
        }
      }
    }
  }
  return { valid: true };
}

module.exports = {
  BASE_ALLOWED_REGISTRY_HOSTS,
  getAllowedRegistryHosts,
  isAllowedRegistryHost,
  validateRegistryUrl,
  validateNodeManifestAndConfigs,
  validatePythonRequirementsContent,
  validatePythonConfigs,
  validateJavaManifests,
  validateGoConfigs,
  validateCargoConfigs,
  validateRubyConfigs,
  validateComposerConfigs,
  resolveWorkspaceSubdirs,
};
