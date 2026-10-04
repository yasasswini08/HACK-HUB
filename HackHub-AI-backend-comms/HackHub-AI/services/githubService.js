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

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || "";

const GITHUB_API = "https://api.github.com";

// Helper: make authenticated GitHub API request
const githubFetch = async (url) => {
  const headers = {
    Accept: "application/vnd.github.v3+json",
    "User-Agent": "HackHub-AI",
  };
  if (GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${GITHUB_TOKEN}`;
  }

  const response = await fetch(url, { headers });

  if (response.status === 404) {
    const err = new Error("Repository not found. Ensure the URL is correct and the repository is public.");
    err.statusCode = 404;
    throw err;
  }
  if (response.status === 403) {
    const err = new Error("GitHub API rate limit exceeded. Try again later.");
    err.statusCode = 429;
    throw err;
  }
  if (!response.ok) {
    const err = new Error(`GitHub API error: ${response.status} ${response.statusText}`);
    err.statusCode = 502;
    throw err;
  }

  return response.json();
};


// =============================================
// parseGithubUrl(url)
// =============================================
// Extracts owner and repo from a GitHub URL.
// Handles:
//   https://github.com/owner/repo
//   https://github.com/owner/repo.git
//   https://github.com/owner/repo/tree/main
//   github.com/owner/repo
const parseGithubUrl = (url) => {
  if (!url) return null;

  // Normalize
  let cleaned = url.trim().replace(/\.git$/, "");
  if (!cleaned.startsWith("http")) {
    cleaned = "https://" + cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (!parsed.hostname.includes("github.com")) return null;

    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length < 2) return null;

    return { owner: parts[0], repo: parts[1] };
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
const analyzeRepository = async (githubUrl) => {
  const parsed = parseGithubUrl(githubUrl);
  if (!parsed) {
    const err = new Error("Invalid GitHub URL. Expected format: https://github.com/owner/repo");
    err.statusCode = 400;
    throw err;
  }

  const { owner, repo } = parsed;
  const repoUrl = `${GITHUB_API}/repos/${owner}/${repo}`;

  // Fetch repo metadata, languages, commits, contributors, README in parallel
  const [repoData, languages, commitsData, contributorsData, readmeData] =
    await Promise.allSettled([
      githubFetch(repoUrl),
      githubFetch(`${repoUrl}/languages`),
      githubFetch(`${repoUrl}/commits?per_page=30`),
      githubFetch(`${repoUrl}/contributors?per_page=20`),
      githubFetch(`${repoUrl}/readme`),
    ]);

  if (repoData.status === "rejected") {
    throw repoData.reason;
  }

  const r = repoData.value;
  const langs = languages.status === "fulfilled" ? languages.value : {};
  const commits = commitsData.status === "fulfilled" ? commitsData.value : [];
  const contribs = contributorsData.status === "fulfilled" ? contributorsData.value : [];
  const readme = readmeData.status === "fulfilled" ? readmeData.value : null;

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
        sha: c.sha?.substring(0, 7) || "",
        message: (c.commit?.message || "").substring(0, 100),
        author: c.commit?.author?.name || "Unknown",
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

  // Commit frequency analysis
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
    commitCount: recentCommits.length, // from the page we fetched
    contributorCount: contributorsList.length,
    commitSpanDays,
    isFork: r.fork || false,
    parentRepo: r.parent ? r.parent.full_name : null,
    hasRecentActivity: commitDates.some(
      (d) => (now - d) / (1000 * 60 * 60 * 24) < 7
    ),
    // Confidence: higher when repo is young, has few commits,
    // and was created near hackathon start
    provenanceConfidence:
      repoAgeDays < 14 && recentCommits.length > 5
        ? "high"
        : repoAgeDays < 60
          ? "medium"
          : "low",
  };

  return {
    valid: true,
    owner,
    repo,
    fullName: r.full_name,
    description: r.description || "",
    visibility: r.private ? "private" : "public",
    defaultBranch: r.default_branch || "main",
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
};
