// =============================================
// HackHub AI — Problem Bank API
// Mirrors backend/HackHub-AI/routes/problemRoutes.js
// =============================================
import apiClient from "./client";
import type { ProblemStatement } from "@/types";

export interface ProblemInput {
  title: string;
  summary?: string;
  description: string;
  domain?: string;
  category?: string;
  difficulty?: "easy" | "medium" | "hard";
  requiredSkills?: string[];
  tags?: string[];
  targetAudience?: string;
  motivation?: string;
  objectives?: string[];
  functionalRequirements?: string[];
  constraints?: string;
  expectedOutcome?: string;
  acceptanceCriteria?: string[];
  evaluationCriteria?: { criterion: string; weight: number; description?: string }[];
  recommendedTechnologies?: string[];
  estimatedScope?: string;
  capacity?: number | null;
  hackathonId?: string;
  submitForLibrary?: boolean;
}

export interface LibraryQueryParams {
  search?: string;
  domain?: string;
  difficulty?: string;
  tag?: string;
  page?: number;
  limit?: number;
  sort?: string;
}

export interface LibraryListResponse {
  success: boolean;
  problems: ProblemStatement[];
  total: number;
  page: number;
  totalPages: number;
  limit: number;
  domains: string[];
}

export const problemsApi = {
  create: (payload: ProblemInput) =>
    apiClient.post<{ success: boolean; problem: ProblemStatement }>(`/problems`, payload).then((r) => r.data),

  createCustom: (payload: ProblemInput) =>
    apiClient
      .post<{ success: boolean; problem: ProblemStatement; duplicateWarning?: any }>(`/problems/custom`, payload)
      .then((r) => r.data),

  listLibrary: (params?: LibraryQueryParams) =>
    apiClient.get<LibraryListResponse>(`/problems/library`, { params }).then((r) => r.data),

  getLibraryProblem: (id: string) =>
    apiClient.get<{ success: boolean; problem: ProblemStatement }>(`/problems/library/${id}`).then((r) => r.data),

  addToHackathonFromLibrary: (problemId: string, hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; alreadyExists: boolean; problem: ProblemStatement }>(
        `/problems/library/${problemId}/add-to-hackathon/${hackathonId}`
      )
      .then((r) => r.data),

  checkDuplicate: (title: string, hackathonId?: string) =>
    apiClient
      .get<{
        success: boolean;
        exists: boolean;
        exactMatch: boolean;
        hackathonMatch?: any;
        libraryMatch?: any;
        similarMatches?: any[];
      }>(`/problems/check-duplicate`, { params: { title, hackathonId } })
      .then((r) => r.data),

  update: (id: string, updates: Partial<ProblemInput>) =>
    apiClient.patch<{ success: boolean; problem: ProblemStatement }>(`/problems/${id}`, updates).then((r) => r.data),

  setStatus: (id: string, status: "active" | "disabled") =>
    apiClient
      .patch<{ success: boolean; problem: ProblemStatement }>(`/problems/${id}/status`, { status })
      .then((r) => r.data),

  associate: (id: string, hackathonId: string) =>
    apiClient
      .post<{ success: boolean; problem: ProblemStatement }>(`/problems/${id}/hackathons/${hackathonId}`)
      .then((r) => r.data),

  disassociate: (id: string, hackathonId: string) =>
    apiClient
      .delete<{ success: boolean; problem: ProblemStatement }>(`/problems/${id}/hackathons/${hackathonId}`)
      .then((r) => r.data),

  listForHackathon: (hackathonId: string, includeDisabled = false) =>
    apiClient
      .get<{ success: boolean; count: number; problems: ProblemStatement[] }>(
        `/problems/hackathon/${hackathonId}`,
        { params: { includeDisabled: includeDisabled ? "true" : "false" } }
      )
      .then((r) => r.data),

  delete: (id: string) =>
    apiClient.delete<{ success: boolean; message: string; id: string }>(`/problems/${id}`).then((r) => r.data),

  listMine: () =>
    apiClient.get<{ success: boolean; count: number; problems: ProblemStatement[] }>(`/problems/mine`).then((r) => r.data),
};
