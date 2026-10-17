// =============================================
// HackHub AI — Problem Bank API
// Mirrors backend/HackHub-AI/routes/problemRoutes.js
// =============================================
import apiClient from "./client";
import type { ProblemStatement } from "@/types";

export interface ProblemInput {
  title: string;
  description: string;
  domain?: string;
  difficulty?: "easy" | "medium" | "hard";
  requiredSkills?: string[];
  constraints?: string;
  expectedOutcome?: string;
  capacity?: number | null;
  hackathonId?: string;
}

export const problemsApi = {
  create: (payload: ProblemInput) =>
    apiClient.post<{ success: boolean; problem: ProblemStatement }>(`/problems`, payload).then((r) => r.data),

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
