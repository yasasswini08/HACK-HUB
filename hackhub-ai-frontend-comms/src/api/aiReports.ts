import apiClient from "./client";
import type { AIReport } from "@/types";

export interface LeaderboardResponse {
  success: boolean;
  reviewRound: unknown;
  totalRanked: number;
  rankings: (AIReport & { rank: number })[];
}

export const aiReportsApi = {
  generate: (hackathonId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; message: string; report: AIReport }>(`/ai-reports/${hackathonId}/team/${teamId}`)
      .then((r) => r.data),

  generateAll: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; summary: unknown }>(`/ai-reports/${hackathonId}/generate-all`)
      .then((r) => r.data),

  regenerate: (hackathonId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; message: string; report: AIReport }>(
        `/ai-reports/${hackathonId}/team/${teamId}/regenerate`
      )
      .then((r) => r.data),

  getForTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; report: AIReport | null }>(
        `/ai-reports/${hackathonId}/team/${teamId}`
      )
      .then((r) => r.data),

  getLeaderboard: (hackathonId: string) =>
    apiClient.get<LeaderboardResponse>(`/ai-reports/${hackathonId}/leaderboard`).then((r) => r.data),
};
