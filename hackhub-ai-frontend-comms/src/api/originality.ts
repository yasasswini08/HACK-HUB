import apiClient from "./client";

export interface SimilarityMatch {
  _id?: string;
  matchType: "cross_team" | "previous_submission" | "external_source";
  matchedTeamId?: { _id: string; teamName: string; teamNumber: number };
  matchedTeamName: string;
  matchedSubmissionId?: string;
  matchedHackathonTitle?: string;
  externalSourceUrl?: string;
  overallSimilarity: number;
  matchedFiles: { currentFile: string; matchedFile: string; similarity: number }[];
  explanation: string;
}

export interface OriginalityProvenance {
  repoAgeDays: number;
  commitCount: number;
  contributorCount: number;
  commitSpanDays: number;
  isFork: boolean;
  parentRepo: string | null;
  hasPreHackathonActivity: boolean;
  preHackathonCommits: number;
  developmentTimeline: string;
  provenanceConfidence: "high" | "medium" | "low";
}

export interface OriginalitySignal {
  type: string;
  severity: "info" | "warning" | "critical";
  description: string;
}

export interface SignalBreakdownItem {
  score: number;
  confidence: number;
  description: string;
}

export interface SignalBreakdown {
  codeSimilarity: SignalBreakdownItem;
  provenance: SignalBreakdownItem;
  commitHistory: SignalBreakdownItem;
  documentation: SignalBreakdownItem;
  structural: SignalBreakdownItem;
}

export interface OriginalityFinding {
  id: string;
  type: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  evidence?: {
    submittedFile?: string;
    matchedSource?: string;
    matchedFile?: string;
    similarity?: number;
    matchedElements?: string[];
    sourceUrl?: string;
    commitSha?: string;
  };
}

export interface DecisionHistoryItem {
  decision: string;
  decidedBy?: { _id: string; name: string; email: string } | string;
  decidedAt: string;
  notes?: string;
}

export interface OriginalityReport {
  _id: string;
  hackathon: string;
  team: { _id: string; teamName: string; teamNumber: number; members?: { _id: string; name: string; email: string }[] };
  submission: { _id: string; title: string; githubLink?: string; status: string; submittedAt?: string };
  analyzedCommit?: string;
  status: "queued" | "collecting" | "analyzing" | "completed" | "failed" | "external_matching_unavailable" | "pending";
  riskLevel: "clear" | "low" | "medium" | "high" | "manual_review" | "under_review";
  confidence: number;
  originalityScore: number;
  signalBreakdown?: SignalBreakdown;
  provenance: OriginalityProvenance;
  findings?: OriginalityFinding[];
  recommendations?: string[];
  repositoryMetadata?: {
    owner: string;
    repo: string;
    defaultBranch: string;
    commitCount: number;
    contributorCount: number;
    isFork: boolean;
    parentRepo: string | null;
    repoAgeDays: number;
  };
  similarityMatches: SimilarityMatch[];
  maxSimilarity: number;
  summary: string;
  signals: OriginalitySignal[];
  organizerDecision: "pending" | "cleared" | "flagged" | "under_investigation" | "advance" | "manual_review" | "eliminate";
  organizerNotes: string;
  decidedBy?: { _id: string; name: string; email: string } | null;
  decidedAt?: string | null;
  decisionHistory?: DecisionHistoryItem[];
  screenedAt: string | null;
  screeningTimeMs: number;
  createdAt: string;
}

export interface OriginalityPreCheckItem {
  _id: string;
  hackathon: string;
  student: string;
  githubLink: string;
  analyzedCommit?: string;
  status: "queued" | "collecting" | "analyzing" | "completed" | "failed" | "external_matching_unavailable";
  riskLevel: "clear" | "low" | "medium" | "high" | "manual_review";
  confidence: number;
  originalityScore: number;
  signalBreakdown?: SignalBreakdown;
  signals: OriginalitySignal[];
  findings: OriginalityFinding[];
  recommendations: string[];
  repositoryMetadata?: {
    owner: string;
    repo: string;
    defaultBranch: string;
    commitCount: number;
    contributorCount: number;
    isFork: boolean;
    parentRepo: string | null;
    repoAgeDays: number;
  };
  summary: string;
  createdAt: string;
}

export interface PreCheckResult {
  riskLevel: "clear" | "low" | "medium" | "high" | "manual_review";
  originalityScore: number;
  confidence?: number;
  signalBreakdown?: SignalBreakdown;
  findings?: OriginalityFinding[];
  recommendations?: string[];
  repositoryMetadata?: {
    owner: string;
    repo: string;
    defaultBranch: string;
    commitCount: number;
    contributorCount: number;
    isFork: boolean;
    parentRepo: string | null;
    repoAgeDays: number;
  };
  summary?: string;
  repositorySignals?: { name: string; status: "pass" | "warn" | "info"; details: string }[];
  potentialConcerns?: { filePath: string; signal: string; source: string; reason: string; confidence: "high" | "medium" | "low" }[];
  recommendedAction?: string;
  provenance?: OriginalityProvenance;
  similarityMatches?: SimilarityMatch[];
}

export const originalityApi = {
  screenOne: (hackathonId: string, teamId: string) =>
    apiClient.post<{ success: boolean; report: OriginalityReport }>(`/originality/${hackathonId}/screen/${teamId}`).then(r => r.data),

  screenAll: (hackathonId: string) =>
    apiClient.post<{ success: boolean; results: { total: number; screened: number; skipped: number; failed: number } }>(`/originality/${hackathonId}/screen-all`).then(r => r.data),

  getReport: (hackathonId: string, teamId: string) =>
    apiClient.get<{ success: boolean; report: OriginalityReport }>(`/originality/${hackathonId}/${teamId}`).then(r => r.data),

  getAll: (hackathonId: string) =>
    apiClient.get<{ success: boolean; count: number; reports: OriginalityReport[] }>(`/originality/${hackathonId}`).then(r => r.data),

  updateDecision: (hackathonId: string, teamId: string, decision: string, notes: string) =>
    apiClient.patch<{ success: boolean; report: OriginalityReport }>(`/originality/${hackathonId}/${teamId}/decision`, { decision, notes }).then(r => r.data),

  runPreCheck: (hackathonId: string, data: { githubLink?: string; title?: string; description?: string }) =>
    apiClient.post<{ success: boolean; message: string; preCheck: OriginalityPreCheckItem }>(`/originality/${hackathonId}/precheck`, data).then(r => r.data),

  getPreCheckHistory: (hackathonId: string) =>
    apiClient.get<{ success: boolean; count: number; history: OriginalityPreCheckItem[] }>(`/originality/${hackathonId}/precheck/history`).then(r => r.data),

  getMyTeamReport: (hackathonId: string) =>
    apiClient.get<{ success: boolean; report: OriginalityReport }>(`/originality/${hackathonId}/my-team`).then(r => r.data),
};
