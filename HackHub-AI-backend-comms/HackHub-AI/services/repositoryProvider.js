// =============================================
//   HackHub AI — Repository Source Provider
// =============================================
// Provider abstraction for collecting and inspecting
// source code repositories.
//
// Security & Architecture:
//   - Static inspection only — NEVER executes submitted code.
//   - Strict extension allowlist.
//   - Caps file sizes, file counts, and total payload to
//     prevent memory exhaustion / denial of service.
//   - Handles GitHub API rate limits gracefully with
//     EXTERNAL_MATCHING_UNAVAILABLE status.
// =============================================

const config = require("../config/originalityConfig");
const githubApiClient = require("./githubApiClient");

/**
 * Validates and extracts owner and repo from a GitHub URL.
 * @param {string} url
 * @returns {{ owner: string, repo: string, commitRef?: string } | null}
 */
const parseGithubUrl = (url) => {
  if (!url || typeof url !== "string") return null;

  let cleaned = url.trim().replace(/\/+$/, "").replace(/\.git$/, "").replace(/\/+$/, "");
  if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) {
    cleaned = "https://" + cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== "github.com" && host !== "www.github.com") return null;

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;

    const owner = parts[0];
    const repo = parts[1];

    let commitRef = null;
    const treeIdx = parts.indexOf("tree");
    if (treeIdx !== -1 && parts[treeIdx + 1]) {
      commitRef = parts[treeIdx + 1];
    }

    return { owner, repo, commitRef };
  } catch {
    return null;
  }
};

/**
 * Fetches repository metadata, recent commits, contributors, and languages
 * through the centralized GitHub API client (caching, ETag/304, rate-limit safety).
 * @param {string} githubUrl
 * @param {{ authToken?: string, correlationId?: string }} options
 */
const fetchRepositoryMetadata = async (githubUrl, { authToken = "", correlationId = null } = {}) => {
  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    const err = new Error("Invalid GitHub repository URL. Expected https://github.com/owner/repo");
    err.statusCode = 400;
    throw err;
  }

  const { owner, repo } = parsed;
  const repoPath = `/repos/${owner}/${repo}`;
  const reqOpts = {
    authToken,
    allowServerFallback: true,
    allowPublicServerToken: true,
    correlationId,
  };

  let repoRes;
  try {
    repoRes = await githubApiClient.request(repoPath, reqOpts);
  } catch (err) {
    if (err?.statusCode === 404) {
      const notFoundErr = new Error("GitHub repository not found or is private.");
      notFoundErr.statusCode = 404;
      throw notFoundErr;
    }
    if (err?.statusCode === 429 || err?.errorCode === "GITHUB_RATE_LIMIT") {
      const rateErr = new Error("GitHub API rate limit exceeded.");
      rateErr.statusCode = 429;
      rateErr.code = "EXTERNAL_MATCHING_UNAVAILABLE";
      throw rateErr;
    }
    const apiErr = new Error("Failed to communicate with GitHub repository API.");
    apiErr.statusCode = err?.statusCode || 502;
    throw apiErr;
  }

  const [commitsRes, contribsRes, langsRes, readmeRes] = await Promise.allSettled([
    githubApiClient.request(`${repoPath}/commits?per_page=30`, reqOpts),
    githubApiClient.request(`${repoPath}/contributors?per_page=15`, reqOpts),
    githubApiClient.request(`${repoPath}/languages`, reqOpts),
    githubApiClient.request(`${repoPath}/readme`, reqOpts),
  ]);

  const r = repoRes.data;

  const commits = commitsRes.status === "fulfilled" && Array.isArray(commitsRes.value?.data)
    ? commitsRes.value.data
    : [];

  const contributors = contribsRes.status === "fulfilled" && Array.isArray(contribsRes.value?.data)
    ? contribsRes.value.data
    : [];

  const languages = langsRes.status === "fulfilled" && langsRes.value?.data
    ? langsRes.value.data
    : {};

  let readmeText = "";
  if (readmeRes.status === "fulfilled" && readmeRes.value?.data?.content) {
    try {
      readmeText = Buffer.from(readmeRes.value.data.content, "base64").toString("utf-8");
    } catch {
      readmeText = "";
    }
  }

  const recentCommits = Array.isArray(commits)
    ? commits.map((c) => ({
        sha: c.sha ? c.sha.substring(0, 8) : "",
        fullSha: c.sha || "",
        message: c.commit?.message?.substring(0, 120) || "",
        author: c.commit?.author?.name || c.author?.login || "Contributor",
        date: c.commit?.author?.date || null,
      }))
    : [];

  const contributorsList = Array.isArray(contributors)
    ? contributors.map((u) => ({
        login: u.login || "contributor",
        contributions: u.contributions || 1,
        avatarUrl: u.avatar_url || "",
      }))
    : [];

  const createdAt = new Date(r.created_at);
  const now = new Date();
  const repoAgeDays = Math.max(0, Math.floor((now - createdAt) / (1000 * 60 * 60 * 24)));

  const commitDates = recentCommits.map((c) => c.date).filter(Boolean).map((d) => new Date(d));
  let commitSpanDays = 0;
  if (commitDates.length >= 2) {
    const earliest = Math.min(...commitDates.map((d) => d.getTime()));
    const latest = Math.max(...commitDates.map((d) => d.getTime()));
    commitSpanDays = Math.ceil((latest - earliest) / (1000 * 60 * 60 * 24));
  }

  const latestCommitSha = recentCommits[0]?.fullSha || r.default_branch;

  return {
    valid: true,
    owner,
    repo,
    fullName: r.full_name,
    description: r.description || "",
    defaultBranch: r.default_branch || "main",
    latestCommitSha,
    stars: r.stargazers_count || 0,
    forks: r.forks_count || 0,
    isFork: r.fork || false,
    parentRepo: r.parent ? r.parent.full_name : null,
    repoAgeDays,
    commitCount: recentCommits.length,
    contributorCount: contributorsList.length,
    commitSpanDays,
    languages,
    recentCommits,
    contributors: contributorsList,
    readmeText,
    hasReadme: readmeText.length > 0,
  };
};

/**
 * Checks if a path is an allowable source file.
 */
const isAllowableSourceFile = (path) => {
  if (!path) return false;

  // Check ignored directory patterns
  for (const pattern of config.ignoredPatterns) {
    if (path.includes(pattern)) return false;
  }

  // Check extension allowlist
  const lower = path.toLowerCase();
  return config.supportedExtensions.some((ext) => lower.endsWith(ext));
};

/**
 * Fetches the repository tree and collects source files.
 * @param {string} owner
 * @param {string} repo
 * @param {string} branchOrSha
 * @returns {Promise<Array<{ path: string, content: string, size: number }>>}
 */
const fetchRepositorySourceFiles = async (
  owner,
  repo,
  branchOrSha = "main",
  { authToken = "", correlationId = null } = {}
) => {
  try {
    const reqOpts = {
      authToken,
      allowServerFallback: true,
      allowPublicServerToken: true,
      correlationId,
    };
    const treeRes = await githubApiClient.request(
      `/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branchOrSha)}?recursive=1`,
      reqOpts
    );
    const data = treeRes?.data;
    if (!data || !Array.isArray(data.tree)) {
      return [];
    }

    // Filter candidate source files
    const candidateFiles = data.tree
      .filter((node) => node.type === "blob" && isAllowableSourceFile(node.path))
      .filter((node) => !node.size || node.size <= config.limits.maxFileSizeKb * 1024)
      .slice(0, config.limits.maxFilesPerRepo);

    // Fetch individual file contents (cached via central client)
    const filePromises = candidateFiles.map(async (fileNode) => {
      try {
        const contentPath = `/repos/${owner}/${repo}/contents/${fileNode.path}?ref=${encodeURIComponent(branchOrSha)}`;
        const fileRes = await githubApiClient.request(contentPath, reqOpts);
        const fileData = fileRes?.data;
        if (fileData?.content) {
          const content = Buffer.from(fileData.content, "base64").toString("utf-8");
          return {
            path: fileNode.path,
            content,
            size: content.length,
          };
        }
      } catch {
        return null;
      }
      return null;
    });

    const results = await Promise.all(filePromises);
    return results.filter(Boolean);
  } catch (err) {
    console.warn(`[repositoryProvider] Tree fetch failed for ${owner}/${repo}: ${err.message}`);
    return [];
  }
};

/**
 * Searches GitHub for potential public match repositories.
 * Returns legitimate EXTERNAL_MATCHING_UNAVAILABLE if rate limited.
 */
const searchPotentialMatches = async (title, keywords = [], parentRepo = null, { authToken = "" } = {}) => {
  if (parentRepo) {
    return {
      available: true,
      matches: [
        {
          fullName: parentRepo,
          url: `https://github.com/${parentRepo}`,
          sourceType: "upstream_parent_fork",
          similarityHint: 0.95,
        },
      ],
    };
  }

  // Construct search query
  const queryTerms = [title, ...keywords].filter(Boolean).join(" ").trim();
  if (!queryTerms || queryTerms.length < 4) {
    return { available: true, matches: [] };
  }

  try {
    const encoded = encodeURIComponent(queryTerms.substring(0, 60));
    const searchRes = await githubApiClient.request(
      `/search/repositories?q=${encoded}&sort=stars&order=desc&per_page=5`,
      { authToken, allowServerFallback: true, allowPublicServerToken: true }
    );
    const data = searchRes?.data || {};
    const matches = Array.isArray(data.items)
      ? data.items.map((item) => ({
          fullName: item.full_name,
          url: item.html_url,
          description: item.description || "",
          stars: item.stargazers_count,
          sourceType: "public_github_search",
        }))
      : [];

    return { available: true, matches };
  } catch (err) {
    if (err?.statusCode === 429 || err?.errorCode === "GITHUB_RATE_LIMIT") {
      return {
        available: false,
        reason: "EXTERNAL_MATCHING_UNAVAILABLE",
        message: "GitHub API rate limit prevents external public search. Completed local cross-team analysis.",
        matches: [],
      };
    }
    return {
      available: false,
      reason: "EXTERNAL_MATCHING_UNAVAILABLE",
      matches: [],
    };
  }
};

module.exports = {
  parseGithubUrl,
  fetchRepositoryMetadata,
  fetchRepositorySourceFiles,
  searchPotentialMatches,
};
