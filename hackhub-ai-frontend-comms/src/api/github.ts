import apiClient from "./client";

export interface RepoProvenance {
  repoAgeDays: number;
  commitCount: number;
  contributorCount: number;
  commitSpanDays: number;
  isFork: boolean;
  parentRepo: string | null;
  hasRecentActivity: boolean;
  provenanceConfidence: "high" | "medium" | "low";
}

export interface RepoCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface RepoContributor {
  login: string;
  contributions: number;
  avatarUrl: string;
}

export interface RepoAnalysis {
  valid: boolean;
  owner: string;
  repo: string;
  fullName: string;
  description: string;
  visibility: string;
  defaultBranch: string;
  language: string;
  createdAt: string;
  updatedAt: string;
  pushedAt: string;
  stars: number;
  forks: number;
  openIssues: number;
  watchers: number;
  size: number;
  license: string | null;
  languages: Record<string, number>;
  recentCommits: RepoCommit[];
  contributors: RepoContributor[];
  hasReadme: boolean;
  readmePreview: string;
  topics: string[];
  provenance: RepoProvenance;
}

export const githubApi = {
  analyze: (url: string) =>
    apiClient.get<{ success: boolean; analysis: RepoAnalysis }>("/github/analyze", { params: { url } }).then(r => r.data),
};
