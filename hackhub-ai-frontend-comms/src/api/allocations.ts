// =============================================
// HackHub AI — Allocation API
// Mirrors backend/HackHub-AI/routes/allocationRoutes.js
// =============================================
import apiClient from "./client";
import type { ProblemAllocation } from "@/types";

export const allocationsApi = {
  preview: (hackathonId: string, strategy?: string) =>
    apiClient
      .post<{ success: boolean; allocation: ProblemAllocation; unassignedCount: number }>(
        `/allocations/${hackathonId}/preview`,
        strategy ? { strategy } : {}
      )
      .then((r) => r.data),

  confirm: (hackathonId: string, allocationId: string) =>
    apiClient
      .post<{ success: boolean; allocation: ProblemAllocation }>(`/allocations/${hackathonId}/${allocationId}/confirm`)
      .then((r) => r.data),

  getActive: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; allocation: ProblemAllocation | null }>(`/allocations/${hackathonId}`)
      .then((r) => r.data),
};
