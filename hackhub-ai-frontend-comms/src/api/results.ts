import apiClient from "./client";
import type { LeaderboardEntry, RoundResult } from "@/types";

export const resultsApi = {
  publish: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; result: RoundResult }>(`/results/${hackathonId}/publish`)
      .then((r) => r.data),

  getLatest: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; result: RoundResult | null }>(`/results/${hackathonId}`)
      .then((r) => r.data),

  getHistory: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; reviewRound: unknown; totalVersions: number; history: unknown[] }>(
        `/results/${hackathonId}/history`
      )
      .then((r) => r.data),

  getTeamResult: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; entry: LeaderboardEntry | null }>(
        `/results/${hackathonId}/team/${teamId}`
      )
      .then((r) => r.data),

  getMyResult: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; entry: LeaderboardEntry | null }>(`/results/my/${hackathonId}`)
      .then((r) => r.data),
};
