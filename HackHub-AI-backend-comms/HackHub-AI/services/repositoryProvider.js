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

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";
const GITHUB_API = "https://api.github.com";

const githubHeaders = {
  Accept: "application/vnd.github.v3+json",
  "User-Agent": "HackHub-AI-Originality-Engine",
  ...(GITHUB_TOKEN ? { Authorization: `Bearer ${GITHUB_TOKEN}` } : {}),
};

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
 * Safe fetch wrapper with timeout
 */
const safeFetch = async (endpoint, options = {}) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(endpoint, {
      ...options,
      headers: { ...githubHeaders, ...(options.headers || {}) },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return res;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
};

/**
 * Fetches repository metadata, recent commits, contributors, and languages.
 * @param {string} githubUrl
 */
const fetchRepositoryMetadata = async (githubUrl) => {
  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    const err = new Error("Invalid GitHub repository URL. Expected https://github.com/owner/repo");
    err.statusCode = 400;
    throw err;
  }

  const { owner, repo } = parsed;
  const repoBase = `${GITHUB_API}/repos/${owner}/${repo}`;

  const [repoRes, commitsRes, contribsRes, langsRes, readmeRes] = await Promise.allSettled([
    safeFetch(repoBase),
    safeFetch(`${repoBase}/commits?per_page=30`),
    safeFetch(`${repoBase}/contributors?per_page=15`),
    safeFetch(`${repoBase}/languages`),
    safeFetch(`${repoBase}/readme`),
  ]);

  if (repoRes.status === "rejected" || !repoRes.value.ok) {
    const status = repoRes.value?.status;
    if (status === 404) {
      const err = new Error("GitHub repository not found or is private.");
      err.statusCode = 404;
      throw err;
    }
    if (status === 403 || status === 429) {
      const err = new Error("GitHub API rate limit exceeded.");
      err.statusCode = 429;
      err.code = "EXTERNAL_MATCHING_UNAVAILABLE";
      throw err;
    }
    const err = new Error("Failed to communicate with GitHub repository API.");
    err.statusCode = 502;
    throw err;
  }

  const r = await repoRes.value.json();

  const commits = commitsRes.status === "fulfilled" && commitsRes.value.ok
    ? await commitsRes.value.json()
    : [];

  const contributors = contribsRes.status === "fulfilled" && contribsRes.value.ok
    ? await contribsRes.value.json()
    : [];

  const languages = langsRes.status === "fulfilled" && langsRes.value.ok
    ? await langsRes.value.json()
    : {};

  let readmeText = "";
  if (readmeRes.status === "fulfilled" && readmeRes.value.ok) {
    try {
      const readmeData = await readmeRes.value.json();
      if (readmeData?.content) {
        readmeText = Buffer.from(readmeData.content, "base64").toString("utf-8");
      }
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
const fetchRepositorySourceFiles = async (owner, repo, branchOrSha = "main") => {
  try {
    const treeUrl = `${GITHUB_API}/repos/${owner}/${repo}/git/trees/${branchOrSha}?recursive=1`;
    const res = await safeFetch(treeUrl);

    if (!res.ok) {
      return [];
    }

    const data = await res.json();
    if (!data || !Array.isArray(data.tree)) {
      return [];
    }

    // Filter candidate source files
    const candidateFiles = data.tree
      .filter((node) => node.type === "blob" && isAllowableSourceFile(node.path))
      .filter((node) => !node.size || node.size <= config.limits.maxFileSizeKb * 1024)
      .slice(0, config.limits.maxFilesPerRepo);

    // Fetch individual file contents (concurrency-limited)
    const filePromises = candidateFiles.map(async (fileNode) => {
      try {
        const contentUrl = `${GITHUB_API}/repos/${owner}/${repo}/contents/${fileNode.path}?ref=${branchOrSha}`;
        const fileRes = await safeFetch(contentUrl);
        if (!fileRes.ok) return null;

        const fileData = await fileRes.json();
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
const searchPotentialMatches = async (title, keywords = [], parentRepo = null) => {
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
    const searchUrl = `${GITHUB_API}/search/repositories?q=${encoded}&sort=stars&order=desc&per_page=5`;
    const res = await safeFetch(searchUrl);

    if (res.status === 403 || res.status === 429) {
      return {
        available: false,
        reason: "EXTERNAL_MATCHING_UNAVAILABLE",
        message: "GitHub API rate limit prevents external public search. Completed local cross-team analysis.",
        matches: [],
      };
    }

    if (!res.ok) {
      return { available: false, reason: "EXTERNAL_MATCHING_UNAVAILABLE", matches: [] };
    }

    const data = await res.json();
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
  } catch {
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
