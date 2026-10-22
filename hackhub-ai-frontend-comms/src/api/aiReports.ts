import apiClient from "./client";
import type { AIReport } from "@/types";

export interface LeaderboardResponse {
  success: boolean;
  reviewRound: unknown;
  totalRanked: number;
  rankings: (AIReport & { rank: number })[];
}

export interface AIReportRoundOptions {
  roundId?: string;
  roundNumber?: number;
}

export const aiReportsApi = {
  generate: (hackathonId: string, teamId: string, options?: AIReportRoundOptions) =>
    apiClient
      .post<{ success: boolean; message: string; report: AIReport }>(
        `/ai-reports/${hackathonId}/team/${teamId}`,
        options || {}
      )
      .then((r) => r.data),

  generateAll: (hackathonId: string, options?: AIReportRoundOptions) =>
    apiClient
      .post<{ success: boolean; message: string; summary: unknown }>(
        `/ai-reports/${hackathonId}/generate-all`,
        options || {}
      )
      .then((r) => r.data),

  regenerate: (hackathonId: string, teamId: string, options?: AIReportRoundOptions) =>
    apiClient
      .post<{ success: boolean; message: string; report: AIReport }>(
        `/ai-reports/${hackathonId}/team/${teamId}/regenerate`,
        options || {}
      )
      .then((r) => r.data),

  getForTeam: (hackathonId: string, teamId: string, options?: AIReportRoundOptions) => {
    const params = new URLSearchParams();
    if (options?.roundId) params.append("roundId", options.roundId);
    if (options?.roundNumber) params.append("roundNumber", String(options.roundNumber));
    const query = params.toString() ? `?${params.toString()}` : "";
    return apiClient
      .get<{ success: boolean; message?: string; report: AIReport | null }>(
        `/ai-reports/${hackathonId}/team/${teamId}${query}`
      )
      .then((r) => r.data);
  },

  getLeaderboard: (hackathonId: string, options?: AIReportRoundOptions) => {
    const params = new URLSearchParams();
    if (options?.roundId) params.append("roundId", options.roundId);
    if (options?.roundNumber) params.append("roundNumber", String(options.roundNumber));
    const query = params.toString() ? `?${params.toString()}` : "";
    return apiClient
      .get<LeaderboardResponse>(`/ai-reports/${hackathonId}/leaderboard${query}`)
      .then((r) => r.data);
  },
};
