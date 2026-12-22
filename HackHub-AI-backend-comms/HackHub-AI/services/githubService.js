// =============================================
//      HackHub AI — GitHub Service
// =============================================
// Fetches repository metadata from the GitHub API
// for a submitted project URL.
//
// Architecture:
//   githubService.analyzeRepository(githubUrl)
//     → GitHub REST API
//     → Structured metadata object
//
// Requires: GITHUB_TOKEN environment variable
// for authenticated API access (higher rate limits).
//
// SECURITY: Never executes repository code.
// All analysis is metadata-based (static).
// =============================================

const GITHUB_API = "https://api.github.com";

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
  "dockerfile",
  "docker-compose.yml",
  "docker-compose.yaml",
  "readme.md",
  "index.html",
  "main.py",
  "app.py",
  "server.js",
]);

// Helper: make authenticated GitHub API request (per-call OAuth token takes priority over global server token when allowed)
const githubFetch = async (url, authToken = "", { allowServerFallback = true } = {}) => {
  const callerToken = typeof authToken === "string" ? authToken.trim() : "";
  const effectiveToken = callerToken || (allowServerFallback ? (process.env.GITHUB_TOKEN || "").trim() : "");
  const headers = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "HackHub-AI",
  };
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }

  let response;
  try {
    response = await fetch(url, { headers });
  } catch (netErr) {
    const err = new Error(`Unable to reach GitHub API: ${netErr.message}`);
    err.statusCode = 502;
    err.errorCode = "REPO_UNREACHABLE";
    throw err;
  }

  if (response.status === 404) {
    const err = new Error(
      effectiveToken
        ? "Repository or commit not found, or your connected GitHub account lacks access to this private repository."
        : "Repository not found or is private. Connect GitHub private repository access via OAuth or verify the URL."
    );
    err.statusCode = 404;
    err.errorCode = effectiveToken ? "REPO_NOT_FOUND" : "REPO_NOT_FOUND_OR_PRIVATE";
    throw err;
  }
  if (response.status === 401 || response.status === 403) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining === "0") {
      const err = new Error("GitHub API rate limit exceeded. Try again later or connect GitHub OAuth.");
      err.statusCode = 429;
      err.errorCode = "GITHUB_RATE_LIMIT";
      throw err;
    }
    const err = new Error("GitHub access denied for this repository. Reconnect GitHub OAuth with repository scope.");
    err.statusCode = 403;
    err.errorCode = "REPO_PRIVATE_OAUTH_REQUIRED";
    throw err;
  }
  if (!response.ok) {
    const err = new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    err.statusCode = 502;
    err.errorCode = "GITHUB_API_ERROR";
    throw err;
  }

  return response.json();
};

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


// =============================================
// analyzeRepository(githubUrl)
// =============================================
// Main function: fetches comprehensive repo metadata.
//
// Returns:
//   {
//     valid: true,
//     owner, repo, fullName, description,
//     visibility, defaultBranch, language,
//     createdAt, updatedAt, pushedAt,
//     stars, forks, openIssues, watchers,
//     size, license,
//     languages: { JavaScript: 45000, ... },
//     commitCount, recentCommits: [...],
//     contributors: [...],
//     hasReadme, readmePreview,
//     topics,
//     provenance: { ... }
//   }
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
    ? (isMonorepo || components.length > 0 || hasPackageJson || hasRequirementsTxt || hasPom || hasGradle ? "high" : "medium")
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

const analyzeRepository = async (githubUrl, options = {}) => {
  const {
    authToken = "",
    branch = "",
    commitSha = "",
    teamMemberGithubIds,
    teamGithubUsernames = [],
    allowServerFallback = true,
  } = options;
  const fetchOpts = { allowServerFallback };
  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    const err = new Error("Invalid GitHub URL. Expected format: https://github.com/owner/repo");
    err.statusCode = 400;
    err.errorCode = "INVALID_GITHUB_URL";
    throw err;
  }

  const { owner, repo, canonicalUrl, branchFromUrl, commitFromUrl } = parsed;
  const repoUrl = `${GITHUB_API}/repos/${owner}/${repo}`;
  const requestedBranch = String(branch || branchFromUrl || "").trim();
  const requestedCommit = String(commitSha || commitFromUrl || "").trim();

  // Fetch repo metadata first so invalid/private repositories fail fast cleanly
  const r = await githubFetch(repoUrl, authToken, fetchOpts);
  const resolvedBranch = requestedBranch || r.default_branch || "main";
  const targetRef = requestedCommit || resolvedBranch;

  const [languages, commitsData, contributorsData, readmeData, contentsData, headCommitData] =
    await Promise.allSettled([
      githubFetch(`${repoUrl}/languages`, authToken, fetchOpts),
      githubFetch(`${repoUrl}/commits?sha=${encodeURIComponent(resolvedBranch)}&per_page=15`, authToken, fetchOpts),
      githubFetch(`${repoUrl}/contributors?per_page=20`, authToken, fetchOpts),
      githubFetch(`${repoUrl}/readme?ref=${encodeURIComponent(targetRef)}`, authToken, fetchOpts),
      githubFetch(`${repoUrl}/contents?ref=${encodeURIComponent(targetRef)}`, authToken, fetchOpts),
      githubFetch(`${repoUrl}/commits/${encodeURIComponent(targetRef)}`, authToken, fetchOpts),
    ]);

  if (requestedCommit && headCommitData.status === "rejected") {
    const reason = headCommitData.reason;
    if (reason && reason.statusCode && reason.statusCode !== 404) {
      throw reason;
    }
    const err = new Error(`Commit SHA '${requestedCommit}' was not found in repository ${owner}/${repo}.`);
    err.statusCode = 400;
    err.errorCode = "COMMIT_NOT_FOUND";
    throw err;
  }
  if (requestedBranch && headCommitData.status === "rejected" && commitsData.status === "rejected") {
    const reason = headCommitData.reason || commitsData.reason;
    if (reason && reason.statusCode && reason.statusCode !== 404) {
      throw reason;
    }
    const err = new Error(`Branch '${requestedBranch}' was not found in repository ${owner}/${repo}.`);
    err.statusCode = 400;
    err.errorCode = "BRANCH_NOT_FOUND";
    throw err;
  }

  const langs = languages.status === "fulfilled" ? languages.value : {};
  const commits = commitsData.status === "fulfilled" ? commitsData.value : [];
  const contribs = contributorsData.status === "fulfilled" ? contributorsData.value : [];
  const readme = readmeData.status === "fulfilled" ? readmeData.value : null;
  const rootItems = contentsData.status === "fulfilled" && Array.isArray(contentsData.value) ? contentsData.value : [];
  const resolvedCommitObj = headCommitData.status === "fulfilled" ? headCommitData.value : (Array.isArray(commits) && commits[0]) || null;
  const resolvedCommitSha = resolvedCommitObj?.sha || requestedCommit || "";

  let detectedProjectFiles = rootItems
    .map((item) => item?.name || "")
    .filter((n) =>
      PROJECT_MANIFEST_FILES.has(String(n).toLowerCase()) ||
      /^(?:vite|next)\.config\.(?:js|mjs|cjs|ts)$/i.test(n) ||
      /^tsconfig\.json$/i.test(n) ||
      /\.(js|ts|py|java|go)$/i.test(n)
    );

  // Also scan depth<=2 tree for monorepos and extra config manifests without reading secret files
  let treeEntries = [];
  if (resolvedCommitSha) {
    try {
      const treeData = await githubFetch(
        `${repoUrl}/git/trees/${encodeURIComponent(resolvedCommitSha)}?recursive=1`,
        authToken,
        fetchOpts
      );
      treeEntries = Array.isArray(treeData?.tree) ? treeData.tree : [];
      const treeManifests = treeEntries
        .filter((e) => e?.type === "blob" && typeof e?.path === "string")
        .filter((e) => e.path.split("/").length <= 3)
        .filter((e) => {
          const base = e.path.split("/").pop().toLowerCase();
          return (
            PROJECT_MANIFEST_FILES.has(base) ||
            /^(?:vite|next)\.config\.(?:js|mjs|cjs|ts)$/i.test(base) ||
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
    } catch (_) {}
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
  if (envExampleItem?.name) {
    try {
      const envExData = await githubFetch(
        `${repoUrl}/contents/${encodeURIComponent(envExampleItem.name)}?ref=${encodeURIComponent(targetRef)}`,
        authToken,
        fetchOpts
      );
      if (envExData?.content) {
        const decodedEnv = Buffer.from(envExData.content, "base64").toString("utf8").slice(0, 16384);
        for (const line of decodedEnv.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith("#")) continue;
          const m = trimmed.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]{1,64})\s*=/);
          if (m) envVarNames.push(m[1]);
        }
      }
    } catch (_) {}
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
        const [tokenUser, orgMembership] = await Promise.all([
          githubFetch(`${GITHUB_API}/user`, tokenStr, { allowServerFallback: false }),
          githubFetch(
            `${GITHUB_API}/user/memberships/orgs/${encodeURIComponent(repoOwnerLogin)}`,
            tokenStr,
            { allowServerFallback: false }
          ),
        ]);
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
      } catch (_) {}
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
  }

  // Process commits for timeline analysis
  const recentCommits = Array.isArray(commits)
    ? commits.map((c) => ({
        sha: c.sha || "",
        shortSha: c.sha?.substring(0, 7) || "",
        message: (c.commit?.message || "").substring(0, 120),
        author: c.commit?.author?.name || c.author?.login || "Unknown",
        date: c.commit?.author?.date || null,
      }))
    : [];

  // Process contributors
  const contributorsList = Array.isArray(contribs)
    ? contribs.map((c) => ({
        login: c.login || "",
        contributions: c.contributions || 0,
        avatarUrl: c.avatar_url || "",
      }))
    : [];

  // Calculate provenance signals
  const createdAt = new Date(r.created_at);
  const now = new Date();
  const repoAgeDays = Math.floor((now - createdAt) / (1000 * 60 * 60 * 24));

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

  return {
    valid: true,
    canonicalUrl,
    owner: repoOwnerLogin || owner,
    repoOwnerId,
    repoOwnerType,
    matchedTeamMemberGithubId,
    repo,
    fullName: r.full_name,
    description: r.description || "",
    visibility: r.private ? "private" : "public",
    defaultBranch: r.default_branch || "main",
    resolvedBranch,
    commitSha: resolvedCommitSha,
    detectedProjectFiles,
    inspectionPlan,
    requiredFilesPresent: detectedProjectFiles.length > 0,
    ownershipVerified: ownershipMatched,
    ownershipNote,
    accessMethod: r.private ? "oauth" : (authToken ? "oauth" : "public"),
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
  };
};


module.exports = {
  parseGithubUrl,
  analyzeRepository,
  buildStaticInspectionPlan,
  PROJECT_MANIFEST_FILES,
};
