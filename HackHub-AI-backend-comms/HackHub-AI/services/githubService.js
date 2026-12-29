// =============================================
//      HackHub AI — GitHub Service
// =============================================
// Fetches repository metadata and performs verification
// via the centralized GitHub REST API client.
//
// Architecture:
//   githubService.verifyRepository / analyzeRepository(githubUrl, options)
//     → githubApiClient (auth, ETag/304 cache, deduplication, rate-limit handling)
//     → Structured metadata & provenance object
//
// SECURITY: Never executes repository code.
// All analysis is metadata-based (static).
// Private repositories NEVER use unauthenticated or public-read server tokens.
// =============================================

const crypto = require("crypto");
const githubApiClient = require("./githubApiClient");

const MAX_VERIFICATION_CACHE_ENTRIES = 300;
const VERIFICATION_MUTABLE_TTL_MS = 15 * 1000;
const VERIFICATION_IMMUTABLE_TTL_MS = 15 * 60 * 1000;

const verificationCache = new Map();
const inFlightVerifications = new Map();

const PROJECT_MANIFEST_FILES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "requirements.txt",
  "pyproject.toml",
  "setup.py",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "go.mod",
  "go.work",
  "cargo.toml",
  "cargo.lock",
  "gemfile",
  "gemfile.lock",
  "composer.json",
  "composer.lock",
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "environment.yml",
  "environment.yaml",
  "pipfile",
  "poetry.lock",
  "readme.md",
  "index.html",
  "main.py",
  "app.py",
  "server.js",
]);

function setVerificationCacheEntry(key, entry) {
  if (verificationCache.has(key)) verificationCache.delete(key);
  verificationCache.set(key, entry);
  if (verificationCache.size > MAX_VERIFICATION_CACHE_ENTRIES) {
    const oldest = verificationCache.keys().next().value;
    if (oldest !== undefined) verificationCache.delete(oldest);
  }
}

function clearGithubCaches() {
  verificationCache.clear();
  inFlightVerifications.clear();
  githubApiClient.clearCaches();
}

function invalidateRepositoryCache(githubUrl) {
  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) return;
  const repoMarker = `${parsed.canonicalUrl}`;
  const apiPathMarker = `/repos/${parsed.owner}/${parsed.repo}`;
  for (const key of verificationCache.keys()) {
    if (key.includes(repoMarker)) {
      verificationCache.delete(key);
    }
  }
  githubApiClient.invalidateUrlPrefix(apiPathMarker);
}

const parseGithubUrl = (url) => {
  if (!url || typeof url !== "string") return null;

  let cleaned = url.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!cleaned) return null;
  if (!/^https?:\/\//i.test(cleaned)) {
    if (/^(?:www\.)?github\.com\//i.test(cleaned)) {
      cleaned = "https://" + cleaned;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(cleaned);
    const host = parsed.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return null;
    if (parsed.username || parsed.password) return null;

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    const repo = parts[1].replace(/\.git$/i, "");
    const safeIdent = /^[A-Za-z0-9._-]+$/;
    if (!safeIdent.test(owner) || !safeIdent.test(repo)) return null;

    let branchFromUrl = "";
    let commitFromUrl = "";
    if (parts[2] === "tree" && parts.length >= 4) {
      branchFromUrl = parts.slice(3).join("/");
    } else if (parts[2] === "commit" && parts.length >= 4 && /^[a-fA-F0-9]{7,40}$/.test(parts[3])) {
      commitFromUrl = parts[3];
    }

    return {
      owner,
      repo,
      canonicalUrl: `https://github.com/${owner}/${repo}`,
      branchFromUrl,
      commitFromUrl,
    };
  } catch {
    return null;
  }
};

function buildStaticInspectionPlan({
  detectedProjectFiles = [],
  rootItems = [],
  langs = {},
  primaryLanguage = "",
  envVarNames = [],
  committedSecretFiles = [],
} = {}) {
  const lowerFiles = (detectedProjectFiles || []).map((f) => String(f || "").toLowerCase());
  const rootNames = (rootItems || []).map((it) => String(it?.name || "").toLowerCase());
  const hasFile = (name) => lowerFiles.includes(name) || lowerFiles.some((f) => f.endsWith(`/${name}`)) || rootNames.includes(name);

  const hasDockerfile = hasFile("dockerfile");
  const hasCompose = hasFile("docker-compose.yml") || hasFile("docker-compose.yaml") || hasFile("compose.yaml") || hasFile("compose.yml");
  const hasPackageJson = hasFile("package.json");
  const hasRequirementsTxt = hasFile("requirements.txt");
  const hasPyproject = hasFile("pyproject.toml") || hasFile("setup.py");
  const hasPom = hasFile("pom.xml");
  const hasGradle = hasFile("build.gradle") || hasFile("build.gradle.kts");
  const hasGoMod = hasFile("go.mod") || hasFile("go.work");
  const hasCargoToml = hasFile("cargo.toml");
  const hasGemfile = hasFile("gemfile");
  const hasComposer = hasFile("composer.json");
  const hasIndexHtml = hasFile("index.html");

  const packageManager = hasFile("pnpm-lock.yaml")
    ? "pnpm"
    : hasFile("yarn.lock")
      ? "yarn"
      : hasFile("package-lock.json") || hasPackageJson
        ? "npm"
        : hasRequirementsTxt || hasPyproject
          ? "pip"
          : hasPom
            ? "maven"
            : hasGradle
              ? "gradle"
              : hasGoMod
                ? "go"
                : hasCargoToml
                  ? "cargo"
                  : hasGemfile
                    ? "bundler"
                    : hasComposer
                      ? "composer"
                      : "none";

  // Detect monorepo components from sub-paths
  const componentMap = new Map();
  for (const rel of detectedProjectFiles || []) {
    const clean = String(rel || "").replace(/^\/+/, "");
    const segs = clean.split("/");
    if (segs.length >= 2) {
      const dir = segs.length >= 3 && (segs[0] === "apps" || segs[0] === "packages" || segs[0] === "services")
        ? `${segs[0]}/${segs[1]}`
        : segs[0];
      const lowerDir = dir.toLowerCase();
      if (!componentMap.has(dir)) {
        const role = /^(?:backend|server|api|services\/|apps\/api|apps\/backend)/.test(lowerDir)
          ? "backend"
          : /^(?:frontend|client|web|ui|apps\/web|apps\/frontend)/.test(lowerDir)
            ? "frontend"
            : "service";
        componentMap.set(dir, { path: dir, role, manifests: [] });
      }
      componentMap.get(dir).manifests.push(clean);
    }
  }
  const components = Array.from(componentMap.values());
  const isMonorepo = components.length >= 2 || (components.length === 1 && !rootNames.includes("package.json") && !rootNames.includes("requirements.txt"));

  let framework = "Unknown";
  let language = primaryLanguage || Object.keys(langs || {})[0] || "Unknown";
  let installCommand = "";
  let buildCommand = "";
  let testCommand = "";
  let startCommand = "";
  let defaultPort = 4200;

  if (isMonorepo) {
    framework = "Full-Stack Monorepo";
    installCommand = packageManager === "pnpm" ? "pnpm install --frozen-lockfile" : hasPackageJson ? "npm ci / install per service" : "per-service install";
    buildCommand = "per-service build (dist / compileall / package)";
    testCommand = "per-service test runner";
    startCommand = "backend API + frontend preview";
  } else if (hasPackageJson) {
    language = langs.TypeScript ? "TypeScript" : "JavaScript";
    if (lowerFiles.some((f) => f.includes("next.config"))) {
      framework = "Next.js";
      startCommand = "npx next start -p <PORT>";
      buildCommand = "npx next build";
    } else if (lowerFiles.some((f) => f.includes("vite.config"))) {
      framework = "React / Vite";
      buildCommand = `${packageManager === "npm" ? "npm run" : packageManager} build`;
      startCommand = "npx vite preview --port <PORT>";
    } else {
      framework = "Node.js Application";
      buildCommand = hasFile("tsconfig.json") ? "npm run build" : "optional build script";
      startCommand = "npm start / node server.js";
    }
    installCommand = packageManager === "pnpm" ? "pnpm install --frozen-lockfile" : packageManager === "yarn" ? "yarn install --frozen-lockfile" : hasFile("package-lock.json") ? "npm ci" : "npm install";
    testCommand = `${packageManager === "npm" ? "npm" : packageManager} test`;
  } else if (hasRequirementsTxt || hasPyproject || lowerFiles.some((f) => f.endsWith(".py"))) {
    language = "Python";
    framework = lowerFiles.some((f) => f.includes("manage.py"))
      ? "Django"
      : lowerFiles.some((f) => f.includes("main.py"))
        ? "FastAPI / ASGI"
        : "Python / Flask";
    installCommand = hasRequirementsTxt ? "pip install -r requirements.txt" : "isolated venv setup";
    buildCommand = "python3 -m compileall .";
    testCommand = "pytest / python3 -m unittest";
    startCommand = "uvicorn / flask / python3 app.py";
  } else if (hasPom || hasGradle) {
    language = "Java";
    framework = hasPom ? "Maven Java / Spring" : "Gradle Java / Spring";
    installCommand = hasPom ? "mvn -B dependency:resolve" : "gradle --no-daemon dependencies";
    buildCommand = hasPom ? "mvn -B package -DskipTests" : "gradle --no-daemon build -x test";
    testCommand = hasPom ? "mvn -B test" : "gradle --no-daemon test";
    startCommand = "java -jar target/*.jar";
  } else if (hasGoMod || lowerFiles.some((f) => f.endsWith(".go"))) {
    language = "Go";
    framework = "Go Web Service";
    installCommand = hasGoMod ? "go mod download" : "none";
    buildCommand = "go build -o .hh_go_bin .";
    testCommand = "go test -v ./...";
    startCommand = "./.hh_go_bin (PORT env)";
  } else if (hasCargoToml) {
    language = "Rust";
    framework = "Rust / Cargo";
    installCommand = "cargo fetch --locked";
    buildCommand = "cargo build";
    testCommand = "cargo test";
    startCommand = "./.hh_cargo_target/debug/<bin>";
  } else if (hasGemfile || lowerFiles.some((f) => f === "config.ru" || f === "app.rb")) {
    language = "Ruby";
    framework = hasFile("config.ru") ? "Ruby / Rack" : "Ruby Web App";
    installCommand = hasGemfile ? "bundle install" : "none";
    buildCommand = "ruby -c";
    testCommand = "bundle exec rspec";
    startCommand = "ruby app.rb / rackup";
  } else if (hasComposer || hasFile("index.php")) {
    language = "PHP";
    framework = hasFile("artisan") ? "PHP / Laravel" : "PHP Application";
    installCommand = hasComposer ? "composer install --no-scripts" : "none";
    buildCommand = "php -l";
    testCommand = "php vendor/bin/phpunit";
    startCommand = "php -S 127.0.0.1:<PORT>";
  } else if (hasDockerfile) {
    framework = "Docker Containerized App";
    buildCommand = "docker build";
    startCommand = "docker run (no-network sandbox)";
  } else if (hasIndexHtml) {
    language = "HTML/CSS/JS";
    framework = "Static Web App";
    installCommand = "none required";
    buildCommand = "none required";
    startCommand = "static HTTP server on /workspace";
  }

  const warnings = [];
  if ((committedSecretFiles || []).length > 0) {
    warnings.push(`Committed secret/env file(s) detected: ${committedSecretFiles.join(", ")}. Remove credentials before evaluation.`);
  }
  if (hasCompose) {
    warnings.push("docker-compose manifest detected; execution worker runs service directories without nested Docker Compose daemons.");
  }
  if ((detectedProjectFiles || []).length === 0) {
    warnings.push("No standard dependency or build manifest found at root or depth <= 2.");
  }

  const confidence = framework !== "Unknown" && (detectedProjectFiles || []).length > 0
    ? (isMonorepo || components.length > 0 || hasPackageJson || hasRequirementsTxt || hasPom || hasGradle || hasGoMod || hasCargoToml || hasGemfile || hasComposer ? "high" : "medium")
    : "low";

  return {
    language,
    framework,
    packageManager,
    isMonorepo,
    components,
    hasDockerfile,
    hasCompose,
    commands: {
      installCommand,
      buildCommand,
      testCommand,
      startCommand,
    },
    defaultPort,
    healthPaths: ["/health", "/api/health", "/"],
    envVarNames: Array.from(new Set(envVarNames || [])).slice(0, 40),
    committedSecretFiles: committedSecretFiles || [],
    warnings,
    confidence,
  };
}

function validateRefInputs(branch, commitSha) {
  const cleanBranch = String(branch || "").trim();
  const cleanCommit = String(commitSha || "").trim();

  if (cleanBranch && (/[\x00-\x1f\x7f\s]/.test(cleanBranch) || cleanBranch.length > 200 || cleanBranch.includes(".."))) {
    const err = new Error("Invalid branch name format.");
    err.statusCode = 400;
    err.errorCode = "INVALID_BRANCH_NAME";
    throw err;
  }
  if (cleanCommit && !/^[a-fA-F0-9]{7,40}$/.test(cleanCommit)) {
    const err = new Error("Invalid commit SHA format. Expected 7 to 40 hexadecimal characters.");
    err.statusCode = 400;
    err.errorCode = "INVALID_COMMIT_SHA";
    throw err;
  }
  return { cleanBranch, cleanCommit };
}

function mapNotFoundRefError(reason, { kind, ref, owner, repo }) {
  if (reason && reason.statusCode && reason.statusCode !== 404 && reason.statusCode !== 422) {
    return reason;
  }
  if (kind === "commit") {
    const err = new Error(`Commit SHA '${ref}' was not found in repository ${owner}/${repo}.`);
    err.statusCode = 400;
    err.errorCode = "COMMIT_NOT_FOUND";
    return err;
  }
  const err = new Error(`Branch '${ref}' was not found in repository ${owner}/${repo}.`);
  err.statusCode = 400;
  err.errorCode = "BRANCH_NOT_FOUND";
  return err;
}

function buildTeamContextHash(teamMemberGithubIds, teamGithubUsernames) {
  const ids = Array.from(new Set((Array.isArray(teamMemberGithubIds) ? teamMemberGithubIds : []).map((x) => String(x || "").trim()).filter(Boolean))).sort();
  const logins = Array.from(new Set((Array.isArray(teamGithubUsernames) ? teamGithubUsernames : []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))).sort();
  return crypto.createHash("sha256").update(JSON.stringify({ ids, logins })).digest("hex").slice(0, 16);
}

const analyzeRepository = async (githubUrl, options = {}) => {
  const {
    authToken = "",
    branch = "",
    commitSha = "",
    teamMemberGithubIds,
    teamGithubUsernames = [],
    allowServerFallback = true,
    allowPublicServerToken = false,
    mode = "full",
    bypassCache = false,
    correlationId = null,
    actorUserId = null,
  } = options;

  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    const err = new Error("Invalid GitHub URL. Expected format: https://github.com/owner/repo");
    err.statusCode = 400;
    err.errorCode = "INVALID_GITHUB_URL";
    throw err;
  }

  const { owner, repo, canonicalUrl, branchFromUrl, commitFromUrl } = parsed;
  const { cleanBranch: requestedBranch, cleanCommit: requestedCommit } = validateRefInputs(
    branch || branchFromUrl || "",
    commitSha || commitFromUrl || ""
  );
  const normalizedMode = mode === "verify" ? "verify" : "full";
  const authCtx = githubApiClient.resolveAuthContext({
    authToken,
    allowServerFallback,
    allowPublicServerToken,
  });
  const teamHash = buildTeamContextHash(teamMemberGithubIds, teamGithubUsernames);
  const verifyCacheKey = `${githubApiClient.getGithubApiBaseUrl()}|${authCtx.authScopeKey}|${normalizedMode}|${canonicalUrl}|${requestedBranch}|${requestedCommit}|${teamHash}`;
  const inFlightKey = bypassCache ? `${verifyCacheKey}|bypass` : verifyCacheKey;

  const nowMs = Date.now();
  if (!bypassCache) {
    const cached = verificationCache.get(verifyCacheKey);
    if (cached && nowMs < cached.expiresAt) {
      return {
        ...cached.value,
        diagnostics: cached.value?.diagnostics
          ? {
              ...cached.value.diagnostics,
              fromVerificationCache: true,
              networkCallsCount: 0,
              cacheHitsCount: (cached.value.diagnostics.endpointCategories?.length || 1),
            }
          : { fromVerificationCache: true, networkCallsCount: 0, authMode: authCtx.authMode },
      };
    }
  }

  if (inFlightVerifications.has(inFlightKey)) {
    return inFlightVerifications.get(inFlightKey);
  }

  const runPromise = (async () => {
    const clientOpts = {
      authToken,
      allowServerFallback,
      allowPublicServerToken,
      bypassCache,
      correlationId,
      actorUserId,
    };
    let latestRateLimit = null;
    let networkCallsCount = 0;
    let cacheHitsCount = 0;
    let revalidatedHitsCount = 0;
    let quotaCallsCount = 0;
    const endpointCategories = [];

    const trackedRequest = async (pathOrUrl, extraOpts = {}) => {
      const res = await githubApiClient.request(pathOrUrl, { ...clientOpts, ...extraOpts });
      if (res?.rateLimit) latestRateLimit = res.rateLimit;
      if (res?.endpointCategory) endpointCategories.push(res.endpointCategory);
      if (res?.fromCache && !res?.revalidated) {
        cacheHitsCount += 1;
      } else if (res?.revalidated) {
        revalidatedHitsCount += 1;
        networkCallsCount += 1;
      } else {
        networkCallsCount += 1;
        quotaCallsCount += 1;
      }
      return res;
    };

    const repoPath = `/repos/${owner}/${repo}`;

    // 1. Fetch repository metadata (authoritative owner, visibility, default branch)
    const repoResponse = await trackedRequest(repoPath);
    const r = repoResponse.data;

    // Hard private-repo security boundary: never allow public-read or unauthenticated contexts to access private repos
    if (r?.private === true && !authCtx.hasUserToken && authCtx.authMode !== "server_privileged") {
      const privErr = new Error(
        "This repository is private. Connect an authorized team member's GitHub OAuth account with repository scope."
      );
      privErr.statusCode = 403;
      privErr.errorCode = "REPO_PRIVATE_OAUTH_REQUIRED";
      privErr.requiresOAuth = true;
      throw privErr;
    }

    if (
      r?.private === true &&
      authCtx.hasUserToken &&
      Array.isArray(repoResponse.oauthScopes) &&
      !githubApiClient.hasAcceptedScope(repoResponse.oauthScopes, ["repo"])
    ) {
      const scopeErr = new Error(
        "Your connected GitHub OAuth token lacks the 'repo' scope required to inspect this private repository. Reconnect GitHub OAuth with repository scope."
      );
      scopeErr.statusCode = 403;
      scopeErr.errorCode = "GITHUB_INSUFFICIENT_SCOPE";
      scopeErr.requiresOAuth = true;
      scopeErr.insufficientScope = true;
      scopeErr.grantedScopes = repoResponse.oauthScopes;
      scopeErr.requiredScopes = ["repo"];
      throw scopeErr;
    }

    const resolvedBranch = requestedBranch || r.default_branch || "main";
    const targetRef = requestedCommit || resolvedBranch;

    let langs = {};
    let commits = [];
    let contribs = [];
    let readme = null;
    let rootItems = [];
    let resolvedCommitObj = null;

    if (normalizedMode === "verify") {
      // Minimal, rate-limit-safe Round 2 verification: validate branch & resolve exact commit SHA without duplicate calls
      let branchHeadRes = null;
      if (requestedBranch) {
        try {
          branchHeadRes = await trackedRequest(`${repoPath}/commits/${encodeURIComponent(requestedBranch)}`);
        } catch (branchErr) {
          throw mapNotFoundRefError(branchErr, { kind: "branch", ref: requestedBranch, owner, repo });
        }
      }

      if (requestedCommit) {
        if (
          branchHeadRes?.data?.sha &&
          String(branchHeadRes.data.sha).toLowerCase() === requestedCommit.toLowerCase()
        ) {
          // Branch HEAD already resolved to this exact pinned SHA — zero redundant /commits/:sha call
          resolvedCommitObj = branchHeadRes.data;
        } else {
          try {
            const commitRes = await trackedRequest(`${repoPath}/commits/${encodeURIComponent(requestedCommit)}`);
            resolvedCommitObj = commitRes.data;
          } catch (refErr) {
            throw mapNotFoundRefError(refErr, { kind: "commit", ref: requestedCommit, owner, repo });
          }
        }
      } else if (branchHeadRes) {
        resolvedCommitObj = branchHeadRes.data;
      } else {
        try {
          const headRes = await trackedRequest(`${repoPath}/commits/${encodeURIComponent(targetRef)}`);
          resolvedCommitObj = headRes.data;
        } catch (refErr) {
          throw mapNotFoundRefError(refErr, {
            kind: "branch",
            ref: targetRef,
            owner,
            repo,
          });
        }
      }

      // Optional single-call root workspace inspection cached immutably by resolved commit SHA
      const resolvedShaForContents = resolvedCommitObj?.sha || requestedCommit || "";
      const hasQuotaForOptional =
        latestRateLimit?.remaining == null || Number(latestRateLimit.remaining) > 2;
      if (resolvedShaForContents && hasQuotaForOptional) {
        try {
          const contentsRes = await trackedRequest(
            `${repoPath}/contents?ref=${encodeURIComponent(resolvedShaForContents)}`
          );
          if (Array.isArray(contentsRes.data)) {
            rootItems = contentsRes.data;
          }
        } catch (optErr) {
          if (optErr?.statusCode === 401) throw optErr;
        }
      }
    } else {
      // Full analysis mode (used by /api/github/analyze & provenance callers)
      if (requestedBranch && requestedCommit) {
        try {
          await githubApiClient.request(`${repoPath}/commits/${encodeURIComponent(requestedBranch)}`, clientOpts);
        } catch (branchErr) {
          throw mapNotFoundRefError(branchErr, { kind: "branch", ref: requestedBranch, owner, repo });
        }
      }

      const [languagesRes, commitsRes, contributorsRes, readmeRes, contentsRes, headCommitRes] =
        await Promise.allSettled([
          githubApiClient.request(`${repoPath}/languages`, clientOpts),
          githubApiClient.request(`${repoPath}/commits?sha=${encodeURIComponent(resolvedBranch)}&per_page=5`, clientOpts),
          githubApiClient.request(`${repoPath}/contributors?per_page=20`, clientOpts),
          githubApiClient.request(`${repoPath}/readme?ref=${encodeURIComponent(targetRef)}`, clientOpts),
          githubApiClient.request(`${repoPath}/contents?ref=${encodeURIComponent(targetRef)}`, clientOpts),
          requestedCommit
            ? githubApiClient.request(`${repoPath}/commits/${encodeURIComponent(requestedCommit)}`, clientOpts)
            : Promise.resolve(null),
        ]);

      // Propagate auth-expired or rate-limit errors instead of silently returning empty metadata
      for (const settled of [commitsRes, headCommitRes, languagesRes, contentsRes]) {
        if (settled.status === "rejected" && [401, 429].includes(settled.reason?.statusCode)) {
          throw settled.reason;
        }
      }

      if (requestedCommit && headCommitRes.status === "rejected") {
        throw mapNotFoundRefError(headCommitRes.reason, { kind: "commit", ref: requestedCommit, owner, repo });
      }
      if (requestedBranch && commitsRes.status === "rejected" && (!requestedCommit || headCommitRes.status === "rejected")) {
        throw mapNotFoundRefError(commitsRes.reason, { kind: "branch", ref: requestedBranch, owner, repo });
      }

      langs = languagesRes.status === "fulfilled" ? languagesRes.value.data || {} : {};
      commits = commitsRes.status === "fulfilled" && Array.isArray(commitsRes.value.data) ? commitsRes.value.data : [];
      contribs = contributorsRes.status === "fulfilled" && Array.isArray(contributorsRes.value.data) ? contributorsRes.value.data : [];
      readme = readmeRes.status === "fulfilled" ? readmeRes.value.data : null;
      rootItems = contentsRes.status === "fulfilled" && Array.isArray(contentsRes.value.data) ? contentsRes.value.data : [];
      resolvedCommitObj =
        (headCommitRes.status === "fulfilled" && headCommitRes.value ? headCommitRes.value.data : null) ||
        commits[0] ||
        null;

      // Fallback to single commit lookup only if commits list was unavailable and requestedCommit was empty
      if (!resolvedCommitObj?.sha && !requestedCommit) {
        try {
          const headFallback = await githubApiClient.request(
            `${repoPath}/commits/${encodeURIComponent(resolvedBranch)}`,
            clientOpts
          );
          resolvedCommitObj = headFallback.data;
        } catch (fallbackErr) {
          if ([401, 429].includes(fallbackErr?.statusCode)) throw fallbackErr;
          if (requestedBranch) {
            throw mapNotFoundRefError(fallbackErr, { kind: "branch", ref: requestedBranch, owner, repo });
          }
        }
      }
    }

    const resolvedCommitSha = resolvedCommitObj?.sha || requestedCommit || "";

    let detectedProjectFiles = rootItems
      .map((item) => item?.name || "")
      .filter((n) =>
        PROJECT_MANIFEST_FILES.has(String(n).toLowerCase()) ||
        /^(?:vite|next|nuxt|svelte|astro)\.config\.(?:js|mjs|cjs|ts)$/i.test(n) ||
        /^tsconfig\.json$/i.test(n) ||
        /\.(js|ts|py|java|go|rs|rb|php)$/i.test(n)
      );

    // Scan depth<=2 tree in full mode only (verify mode skips recursive tree to save API calls)
    if (normalizedMode === "full" && resolvedCommitSha) {
      try {
        const treeRes = await githubApiClient.request(
          `${repoPath}/git/trees/${encodeURIComponent(resolvedCommitSha)}?recursive=1`,
          clientOpts
        );
        const treeEntries = Array.isArray(treeRes.data?.tree) ? treeRes.data.tree : [];
        const treeManifests = treeEntries
          .filter((e) => e?.type === "blob" && typeof e?.path === "string")
          .filter((e) => e.path.split("/").length <= 3)
          .filter((e) => {
            const base = e.path.split("/").pop().toLowerCase();
            return (
              PROJECT_MANIFEST_FILES.has(base) ||
              /^(?:vite|next|nuxt|svelte|astro)\.config\.(?:js|mjs|cjs|ts)$/i.test(base) ||
              base === "tsconfig.json"
            );
          })
          .slice(0, 30)
          .map((e) => e.path);
        if (detectedProjectFiles.length === 0) {
          detectedProjectFiles = treeManifests;
        } else {
          detectedProjectFiles = Array.from(new Set([...detectedProjectFiles, ...treeManifests])).slice(0, 35);
        }
      } catch (treeErr) {
        if (treeErr?.statusCode === 401) throw treeErr;
      }
    }

    // Flag committed secret/env filenames without ever fetching their contents
    const committedSecretFiles = rootItems
      .map((item) => item?.name || "")
      .filter((n) => {
        const lower = String(n).toLowerCase();
        return (
          (lower === ".env" || (lower.startsWith(".env.") && !/\.(example|sample|template)$/.test(lower))) ||
          /\.(pem|key|p12|pfx)$/i.test(lower)
        );
      });

    // Extract env variable NAMES ONLY from .env.example / .env.sample / env.example (never values)
    const envVarNames = [];
    const envExampleItem = rootItems.find((item) =>
      [".env.example", ".env.sample", ".env.template", "env.example"].includes(String(item?.name || "").toLowerCase())
    );
    if (envExampleItem?.name && (normalizedMode === "full" || resolvedCommitSha)) {
      try {
        const envRef = resolvedCommitSha || targetRef;
        const envExRes = await trackedRequest(
          `${repoPath}/contents/${encodeURIComponent(envExampleItem.name)}?ref=${encodeURIComponent(envRef)}`
        );
        const envExData = envExRes.data;
        if (envExData?.content) {
          const decodedEnv = Buffer.from(envExData.content, "base64").toString("utf8").slice(0, 16384);
          for (const line of decodedEnv.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith("#")) continue;
            const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{1,64})\s*=/);
            if (m) envVarNames.push(m[1]);
          }
        }
      } catch (envErr) {
        if (envErr?.statusCode === 401) throw envErr;
      }
    }

    // Strict numeric GitHub Owner ID verification (no username-only or contributor bypass)
    const repoOwnerId = r?.owner?.id != null ? String(r.owner.id).trim() : "";
    const repoOwnerType = String(r?.owner?.type || "User").trim();
    const repoOwnerLogin = String(r?.owner?.login || owner || "").trim();
    const verifiedMemberIds = Array.from(
      new Set(
        (Array.isArray(teamMemberGithubIds) ? teamMemberGithubIds : [])
          .map((id) => String(id || "").trim())
          .filter((id) => /^\d+$/.test(id))
      )
    );
    const normalizedTeamLogins = (teamGithubUsernames || [])
      .map((u) => String(u || "").trim().toLowerCase())
      .filter(Boolean);

    let ownershipMatched = false;
    let matchedTeamMemberGithubId = "";
    let ownershipNote = "";

    if (verifiedMemberIds.length === 0) {
      ownershipMatched = false;
      ownershipNote =
        "Repository ownership requires at least one current team member with a verified numeric GitHub account ID (linked via OAuth).";
    } else if (repoOwnerType === "Organization") {
      // Organization repos are allowed ONLY when a verified team member's OAuth token proves active admin/owner membership
      const tokenStr = typeof authToken === "string" ? authToken.trim() : "";
      let orgVerified = false;
      if (tokenStr) {
        try {
          const [tokenUserRes, orgMembershipRes] = await Promise.all([
            trackedRequest("/user", {
              authToken: tokenStr,
              allowServerFallback: false,
              allowPublicServerToken: false,
            }),
            trackedRequest(`/user/memberships/orgs/${encodeURIComponent(repoOwnerLogin)}`, {
              authToken: tokenStr,
              allowServerFallback: false,
              allowPublicServerToken: false,
            }),
          ]);
          const tokenUser = tokenUserRes.data;
          const orgMembership = orgMembershipRes.data;
          const tokenUserId = tokenUser?.id != null ? String(tokenUser.id).trim() : "";
          if (
            tokenUserId &&
            verifiedMemberIds.includes(tokenUserId) &&
            String(orgMembership?.state || "").toLowerCase() === "active" &&
            String(orgMembership?.role || "").toLowerCase() === "admin"
          ) {
            orgVerified = true;
            matchedTeamMemberGithubId = tokenUserId;
          }
        } catch (orgErr) {
          if (orgErr?.statusCode === 401) throw orgErr;
        }
      }
      ownershipMatched = orgVerified;
      ownershipNote = orgVerified
        ? `Verified Organization Admin ownership (@${repoOwnerLogin}) via team member GitHub ID #${matchedTeamMemberGithubId}.`
        : `Organization repository (@${repoOwnerLogin}) is not verified as owned/administered by a current team member. Connect an org-owner team member's GitHub OAuth or submit a team-member-owned personal repository.`;
    } else {
      // Personal User repo: STRICT numeric r.owner.id match against active verified team members ONLY (NO collaborator bypass!)
      if (repoOwnerId && verifiedMemberIds.includes(repoOwnerId)) {
        ownershipMatched = true;
        matchedTeamMemberGithubId = repoOwnerId;
        ownershipNote = `Verified repository ownership via numeric GitHub owner ID (#${repoOwnerId}, @${repoOwnerLogin}).`;
      } else {
        ownershipMatched = false;
        const contribLogins = (Array.isArray(contribs) ? contribs : []).map((c) => String(c.login || "").toLowerCase());
        const isOnlyCollaborator =
          normalizedTeamLogins.length > 0 && normalizedTeamLogins.some((u) => contribLogins.includes(u));
        const handleLookalike = normalizedTeamLogins.includes(repoOwnerLogin.toLowerCase());
        if (handleLookalike) {
          ownershipNote = `GitHub owner ID mismatch: @${repoOwnerLogin} (ID #${repoOwnerId || "unknown"}) does not match any verified team member's numeric GitHub ID.`;
        } else if (isOnlyCollaborator) {
          ownershipNote = `Collaborator-only access rejected: @${repoOwnerLogin} (ID #${repoOwnerId || "unknown"}) is not owned by any verified team member.`;
        } else {
          ownershipNote = `Repository owner @${repoOwnerLogin} (ID #${repoOwnerId || "unknown"}) does not match any current verified team member's GitHub ID.`;
        }
      }
    }

    // Decode README preview (first 500 chars)
    let readmePreview = "";
    let hasReadme = false;
    if (readme && readme.content) {
      hasReadme = true;
      try {
        const decoded = Buffer.from(readme.content, "base64").toString("utf-8");
        readmePreview = decoded.substring(0, 500);
      } catch {
        readmePreview = "(Could not decode README)";
      }
    } else if (rootItems.some((it) => /^readme(?:\.md|\.txt)?$/i.test(String(it?.name || "")))) {
      hasReadme = true;
    }

    // Process commits for timeline analysis (or include the verified head commit in verify mode)
    const recentCommits = Array.isArray(commits) && commits.length > 0
      ? commits.map((c) => ({
          sha: c.sha || "",
          shortSha: c.sha?.substring(0, 7) || "",
          message: (c.commit?.message || "").substring(0, 120),
          author: c.commit?.author?.name || c.author?.login || "Unknown",
          date: c.commit?.author?.date || null,
        }))
      : resolvedCommitObj?.sha
        ? [
            {
              sha: resolvedCommitObj.sha,
              shortSha: resolvedCommitObj.sha.substring(0, 7),
              message: (resolvedCommitObj.commit?.message || "Verified HEAD commit").substring(0, 120),
              author: resolvedCommitObj.commit?.author?.name || resolvedCommitObj.author?.login || repoOwnerLogin || "Owner",
              date: resolvedCommitObj.commit?.author?.date || null,
            },
          ]
        : [];

    const contributorsList = Array.isArray(contribs)
      ? contribs.map((c) => ({
          login: c.login || "",
          contributions: c.contributions || 0,
          avatarUrl: c.avatar_url || "",
        }))
      : [];

    const createdAt = r.created_at ? new Date(r.created_at) : new Date();
    const now = new Date();
    const repoAgeDays = Math.max(0, Math.floor((now - createdAt) / (1000 * 60 * 60 * 24)));

    const commitDates = recentCommits
      .map((c) => c.date)
      .filter(Boolean)
      .map((d) => new Date(d));

    let commitSpanDays = 0;
    if (commitDates.length >= 2) {
      const earliest = new Date(Math.min(...commitDates.map((d) => d.getTime())));
      const latest = new Date(Math.max(...commitDates.map((d) => d.getTime())));
      commitSpanDays = Math.ceil((latest - earliest) / (1000 * 60 * 60 * 24));
    }

    const provenance = {
      repoAgeDays,
      commitCount: recentCommits.length,
      contributorCount: contributorsList.length,
      commitSpanDays,
      isFork: r.fork || false,
      parentRepo: r.parent ? r.parent.full_name : null,
      hasRecentActivity: commitDates.some((d) => (now - d) / (1000 * 60 * 60 * 24) < 7),
      provenanceConfidence:
        repoAgeDays < 14 && recentCommits.length > 5
          ? "high"
          : repoAgeDays < 60
            ? "medium"
            : "low",
    };

    const inspectionPlan = buildStaticInspectionPlan({
      detectedProjectFiles,
      rootItems,
      langs,
      primaryLanguage: r.language || "",
      envVarNames,
      committedSecretFiles,
    });

    const verifiedAt = new Date().toISOString();
    const result = {
      valid: true,
      canonicalUrl,
      owner: repoOwnerLogin || owner,
      repoOwnerId,
      repoOwnerType,
      matchedTeamMemberGithubId,
      repo,
      fullName: r.full_name || `${repoOwnerLogin || owner}/${repo}`,
      description: r.description || "",
      visibility: r.private ? "private" : "public",
      defaultBranch: r.default_branch || "main",
      resolvedBranch,
      commitSha: resolvedCommitSha,
      verifiedAt,
      permissions: r.permissions
        ? {
            admin: Boolean(r.permissions.admin),
            push: Boolean(r.permissions.push),
            pull: Boolean(r.permissions.pull),
          }
        : null,
      detectedProjectFiles,
      inspectionPlan,
      requiredFilesPresent: detectedProjectFiles.length > 0,
      ownershipVerified: ownershipMatched,
      ownershipNote,
      accessMethod: r.private ? "oauth" : (authCtx.hasUserToken ? "oauth" : "public"),
      language: r.language || "Unknown",
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      pushedAt: r.pushed_at,
      stars: r.stargazers_count || 0,
      forks: r.forks_count || 0,
      openIssues: r.open_issues_count || 0,
      watchers: r.watchers_count || 0,
      size: r.size || 0,
      license: r.license ? r.license.spdx_id : null,
      languages: langs,
      recentCommits,
      contributors: contributorsList,
      hasReadme,
      readmePreview,
      topics: r.topics || [],
      provenance,
      rateLimit: latestRateLimit,
      diagnostics: {
        correlationId,
        authMode: authCtx.authMode,
        hasUserToken: authCtx.hasUserToken,
        fromVerificationCache: false,
        networkCallsCount,
        cacheHitsCount,
        revalidatedHitsCount,
        quotaCallsCount,
        endpointCategories,
        rateLimit: latestRateLimit,
      },
    };

    const cacheTtlMs = /^[a-fA-F0-9]{40}$/.test(requestedCommit)
      ? VERIFICATION_IMMUTABLE_TTL_MS
      : VERIFICATION_MUTABLE_TTL_MS;
    if (!bypassCache) {
      setVerificationCacheEntry(verifyCacheKey, {
        value: result,
        expiresAt: Date.now() + cacheTtlMs,
      });
    }

    return result;
  })().finally(() => {
    inFlightVerifications.delete(inFlightKey);
  });

  inFlightVerifications.set(inFlightKey, runPromise);
  return runPromise;
};

const PRE_DISPATCH_ALLOWED_MANIFESTS = new Set([
  "package.json",
  "requirements.txt",
  "requirements-dev.txt",
  "pyproject.toml",
  "poetry.lock",
  "pipfile",
  "environment.yml",
  "environment.yaml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "go.mod",
  "cargo.toml",
  "gemfile",
  "composer.json",
  "docker-compose.yml",
  "docker-compose.yaml",
  "compose.yml",
  "compose.yaml",
  "index.html",
]);

const PRE_DISPATCH_SNIPPET_CANDIDATES = new Set([
  "main.py",
  "app.py",
  "server.py",
  "infer.py",
  "train.py",
  "index.js",
  "server.js",
  "index.ts",
]);

const PRE_DISPATCH_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "target",
  ".venv",
  ".venv_sandbox",
  "venv",
  "__pycache__",
  ".pytest_cache",
]);

function isSafeRepoManifestPath(relPath) {
  const raw = String(relPath || "").trim();
  if (!raw || raw.length > 260 || raw.includes("\0") || raw.includes("\\") || raw.startsWith("/")) {
    return false;
  }
  const segs = raw.split("/").filter(Boolean);
  if (segs.length === 0) return false;
  for (const s of segs) {
    if (s === "." || s === "..") return false;
  }
  return true;
}

function isWithinInspectDepthAndDirs(relPath, maxDepth = 2) {
  const segs = String(relPath || "").trim().split("/").filter(Boolean);
  if (segs.length === 0 || segs.length > maxDepth + 1) return false;
  for (let i = 0; i < segs.length - 1; i++) {
    if (PRE_DISPATCH_SKIP_DIRS.has(segs[i].toLowerCase())) return false;
  }
  return true;
}

/**
 * Performs bounded, read-only GitHub REST API inspection of repository manifests
 * and minimal entry snippets strictly BEFORE worker scheduling.
 * Never clones full history, executes scripts, or exposes OAuth credentials.
 */
async function inspectRepositoryManifests(githubUrl, options = {}) {
  const {
    branch = "",
    commitSha = "",
    authToken = "",
    timeoutMs = 6000,
    maxDepth = 2,
    maxFiles = 15,
    maxFileBytes = 256 * 1024,
    maxTotalBytes = 1024 * 1024,
  } = options;

  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    return {
      ok: false,
      securityViolation: true,
      errorCode: "INVALID_GITHUB_URL",
      error: "Invalid GitHub repository URL for pre-dispatch inspection.",
      files: [],
    };
  }

  const deadlineMs = Date.now() + Math.max(500, Math.min(20000, Number(timeoutMs) || 6000));
  const checkDeadline = () => {
    if (Date.now() > deadlineMs) {
      const err = new Error(`Pre-dispatch manifest inspection timed out after ${timeoutMs}ms.`);
      err.isTimeout = true;
      err.errorCode = "PRE_DISPATCH_TIMEOUT";
      throw err;
    }
  };

  const { owner, repo } = parsed;
  const repoPath = `/repos/${owner}/${repo}`;
  const reqTimeout = Math.max(400, Math.min(5000, deadlineMs - Date.now()));
  const baseOpts = {
    authToken: typeof authToken === "string" ? authToken.trim() : "",
    allowPublicServerToken: true,
    timeoutMs: reqTimeout,
    maxRetries: 0,
  };

  try {
    checkDeadline();
    const repoRes = await githubApiClient.request(repoPath, baseOpts);
    const repoData = repoRes.data || {};
    const authCtx = githubApiClient.resolveAuthContext(baseOpts);
    if (repoData.private === true && !authCtx.hasUserToken && authCtx.authMode !== "server_privileged") {
      return {
        ok: false,
        errorCode: "REPOSITORY_ACCESS_FAILED",
        error: "Private repository requires authorized team member GitHub OAuth for pre-dispatch classification.",
        files: [],
      };
    }

    const resolvedBranch = String(branch || repoData.default_branch || "main").trim();
    const targetRef = String(commitSha || resolvedBranch).trim();

    checkDeadline();
    let candidateEntries = [];
    const unsafeManifestPaths = [];
    try {
      const treeRes = await githubApiClient.request(
        `${repoPath}/git/trees/${encodeURIComponent(targetRef)}?recursive=1`,
        { ...baseOpts, timeoutMs: Math.max(400, deadlineMs - Date.now()) }
      );
      const tree = Array.isArray(treeRes.data?.tree) ? treeRes.data.tree : [];
      for (const entry of tree) {
        const p = String(entry?.path || "");
        const base = p.split("/").pop()?.toLowerCase() || "";
        const isManifestName =
          PRE_DISPATCH_ALLOWED_MANIFESTS.has(base) || /^requirements.*\.txt$/.test(base);
        const isSnippetName = PRE_DISPATCH_SNIPPET_CANDIDATES.has(base);
        if (!isManifestName && !isSnippetName) continue;

        // Block symlinks (git mode 120000) and traversal/escaped manifest paths cleanly; skip deeper paths non-fatally
        if (entry?.mode === "120000" || !isSafeRepoManifestPath(p)) {
          if (isManifestName) unsafeManifestPaths.push(p || "<invalid>");
          continue;
        }
        if (!isWithinInspectDepthAndDirs(p, maxDepth)) continue;
        if (entry?.type !== "blob") continue;
        candidateEntries.push({
          path: p,
          size: Number(entry?.size || 0),
          isManifest: isManifestName,
        });
      }
    } catch (treeErr) {
      if (treeErr?.isTimeout || treeErr?.statusCode === 401 || treeErr?.statusCode === 429) throw treeErr;
      // Fallback to root directory listing when recursive tree API is unavailable
      checkDeadline();
      const contentsRes = await githubApiClient.request(
        `${repoPath}/contents?ref=${encodeURIComponent(targetRef)}`,
        { ...baseOpts, timeoutMs: Math.max(400, deadlineMs - Date.now()) }
      );
      const list = Array.isArray(contentsRes.data) ? contentsRes.data : [];
      for (const item of list) {
        const p = String(item?.path || item?.name || "");
        const base = p.split("/").pop()?.toLowerCase() || "";
        const isManifestName =
          PRE_DISPATCH_ALLOWED_MANIFESTS.has(base) || /^requirements.*\.txt$/.test(base);
        const isSnippetName = PRE_DISPATCH_SNIPPET_CANDIDATES.has(base);
        if (!isManifestName && !isSnippetName) continue;
        if (item?.type === "symlink" || !isSafeRepoManifestPath(p)) {
          if (isManifestName) unsafeManifestPaths.push(p || "<invalid>");
          continue;
        }
        if (!isWithinInspectDepthAndDirs(p, maxDepth)) continue;
        if (item?.type !== "file") continue;
        candidateEntries.push({
          path: p,
          size: Number(item?.size || 0),
          isManifest: isManifestName,
        });
      }
    }

    if (unsafeManifestPaths.length > 0 && candidateEntries.filter((c) => c.isManifest).length === 0) {
      return {
        ok: false,
        securityViolation: true,
        errorCode: "SECURITY_BLOCKED",
        error: `Rejected unsafe or symlink manifest path(s): ${unsafeManifestPaths.slice(0, 5).join(", ")}.`,
        files: [],
      };
    }

    // Prioritize manifests (shallowest first) followed by up to 3 shallow entry code snippets
    const manifestsToFetch = candidateEntries
      .filter((c) => c.isManifest)
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path))
      .slice(0, maxFiles);
    const remainingSlots = Math.max(0, maxFiles - manifestsToFetch.length);
    const snippetsToFetch = candidateEntries
      .filter((c) => !c.isManifest)
      .sort((a, b) => a.path.split("/").length - b.path.split("/").length || a.path.localeCompare(b.path))
      .slice(0, Math.min(3, remainingSlots));

    const toFetch = [...manifestsToFetch, ...snippetsToFetch];
    const fetchedFiles = [];
    let totalBytes = 0;

    for (const item of toFetch) {
      checkDeadline();
      if (item.size > maxFileBytes || totalBytes + item.size > maxTotalBytes) {
        continue;
      }
      const encPath = item.path.split("/").map((seg) => encodeURIComponent(seg)).join("/");
      const fileRes = await githubApiClient.request(
        `${repoPath}/contents/${encPath}?ref=${encodeURIComponent(targetRef)}`,
        { ...baseOpts, timeoutMs: Math.max(300, deadlineMs - Date.now()) }
      );
      const data = fileRes.data || {};
      if (data.type === "symlink") {
        if (item.isManifest) {
          unsafeManifestPaths.push(item.path);
          continue;
        }
        continue;
      }
      if (!data.content || data.encoding !== "base64") continue;
      const buf = Buffer.from(data.content, "base64");
      if (buf.length > maxFileBytes || totalBytes + buf.length > maxTotalBytes) continue;
      totalBytes += buf.length;
      fetchedFiles.push({
        path: item.path,
        content: buf,
      });
    }

    if (unsafeManifestPaths.length > 0 && fetchedFiles.length === 0) {
      return {
        ok: false,
        securityViolation: true,
        errorCode: "SECURITY_BLOCKED",
        error: `Rejected unsafe or symlink manifest path(s): ${unsafeManifestPaths.slice(0, 5).join(", ")}.`,
        files: [],
      };
    }

    const hasFetchedManifest = fetchedFiles.some((f) => {
      const b = f.path.split("/").pop()?.toLowerCase() || "";
      return PRE_DISPATCH_ALLOWED_MANIFESTS.has(b) || /^requirements.*\.txt$/.test(b);
    });

    return {
      ok: true,
      timedOut: false,
      securityViolation: unsafeManifestPaths.length > 0,
      unsafeManifestPaths,
      missingManifests: !hasFetchedManifest,
      resolvedBranch,
      commitSha: commitSha || "",
      files: fetchedFiles,
      totalBytes,
    };
  } catch (err) {
    const isTimeout = Boolean(err?.isTimeout || err?.name === "AbortError" || /timed out/i.test(err?.message || ""));
    return {
      ok: false,
      timedOut: isTimeout,
      securityViolation: false,
      errorCode: isTimeout ? "PRE_DISPATCH_TIMEOUT" : err?.errorCode || "REPOSITORY_ACCESS_FAILED",
      error: String(err?.message || "Pre-dispatch GitHub inspection failed.").slice(0, 300),
      files: [],
    };
  }
}

const verifyRepository = async (githubUrl, options = {}) =>
  analyzeRepository(githubUrl, { ...options, mode: "verify" });

module.exports = {
  parseGithubUrl,
  analyzeRepository,
  verifyRepository,
  inspectRepositoryManifests,
  buildStaticInspectionPlan,
  invalidateRepositoryCache,
  clearGithubCaches,
  PROJECT_MANIFEST_FILES,
};
