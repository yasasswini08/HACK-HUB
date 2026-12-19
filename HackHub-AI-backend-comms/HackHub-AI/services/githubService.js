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
const analyzeRepository = async (githubUrl, options = {}) => {
  const {
    authToken = "",
    branch = "",
    commitSha = "",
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
    .filter((n) => PROJECT_MANIFEST_FILES.has(String(n).toLowerCase()) || /\.(js|ts|py|java|go)$/i.test(n));

  // Monorepo fallback: detect manifests up to depth 2 via git trees API if none found at root
  if (detectedProjectFiles.length === 0 && resolvedCommitSha) {
    try {
      const treeData = await githubFetch(
        `${repoUrl}/git/trees/${encodeURIComponent(resolvedCommitSha)}?recursive=1`,
        authToken,
        fetchOpts
      );
      const treeEntries = Array.isArray(treeData?.tree) ? treeData.tree : [];
      detectedProjectFiles = treeEntries
        .filter((e) => e?.type === "blob" && typeof e?.path === "string")
        .filter((e) => e.path.split("/").length <= 3)
        .filter((e) => {
          const base = e.path.split("/").pop().toLowerCase();
          return PROJECT_MANIFEST_FILES.has(base);
        })
        .slice(0, 25)
        .map((e) => e.path);
    } catch (_) {}
  }

  // Verify team ownership / collaborator alignment if team usernames are provided
  const normalizedTeamLogins = (teamGithubUsernames || [])
    .map((u) => String(u || "").trim().toLowerCase())
    .filter(Boolean);
  const contribLogins = (Array.isArray(contribs) ? contribs : []).map((c) => String(c.login || "").toLowerCase());
  const ownerLoginLower = String(owner || "").toLowerCase();
  const hasTeamHandles = normalizedTeamLogins.length > 0;
  const ownershipMatched =
    hasTeamHandles &&
    (normalizedTeamLogins.includes(ownerLoginLower) ||
      normalizedTeamLogins.some((u) => contribLogins.includes(u)));
  const ownershipNote = !hasTeamHandles
    ? "No verified team GitHub handles configured for ownership verification. Manual review recommended if required."
    : ownershipMatched
      ? `Verified against team GitHub identity (${normalizedTeamLogins.includes(ownerLoginLower) ? "repo owner" : "repository contributor"}).`
      : `Repository owner '@${owner}' does not match verified team GitHub handle(s) (${normalizedTeamLogins.join(", ")}). Organizer review advised.`;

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

  return {
    valid: true,
    canonicalUrl,
    owner,
    repo,
    fullName: r.full_name,
    description: r.description || "",
    visibility: r.private ? "private" : "public",
    defaultBranch: r.default_branch || "main",
    resolvedBranch,
    commitSha: resolvedCommitSha,
    detectedProjectFiles,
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
  PROJECT_MANIFEST_FILES,
};
