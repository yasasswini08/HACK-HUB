// =============================================
// HackHub AI — Allocation API
// Mirrors backend/HackHub-AI/routes/allocationRoutes.js
// =============================================
import apiClient from "./client";
import type { ProblemAllocation } from "@/types";

export const allocationsApi = {
  preview: (hackathonId: string, strategy?: string) =>
    apiClient
      .post<{
        success: boolean;
        allocation: ProblemAllocation;
        unassignedCount: number;
        allAssigned?: boolean;
        message?: string;
        stats?: {
          totalEligibleTeams: number;
          assignedTeamsCount: number;
          unassignedTeamsCount: number;
          proposedAssignmentsCount: number;
          activeProblemsCount: number;
        };
        previewToken?: string;
      }>(
        `/allocations/${hackathonId}/preview`,
        strategy ? { strategy } : {}
      )
      .then((r) => r.data),

  confirm: (hackathonId: string, allocationId: string, payload?: { previewToken?: string }) =>
    apiClient
      .post<{ success: boolean; allocation: ProblemAllocation }>(
        `/allocations/${hackathonId}/${allocationId}/confirm`,
        payload || {}
      )
      .then((r) => r.data),

  reassign: (
    hackathonId: string,
    payload: { teamId: string; problemId: string; reason?: string }
  ) =>
    apiClient
      .post<{ success: boolean; team: any; problem: any; allocation: ProblemAllocation }>(
        `/allocations/${hackathonId}/reassign`,
        payload
      )
      .then((r) => r.data),

  getActive: (hackathonId: string, includePreview = false) =>
    apiClient
      .get<{ success: boolean; allocation: ProblemAllocation | null }>(
        `/allocations/${hackathonId}${includePreview ? "?includePreview=true" : ""}`
      )
      .then((r) => r.data),
};
