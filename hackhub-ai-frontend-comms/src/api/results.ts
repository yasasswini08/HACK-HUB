import apiClient from "./client";
import type {
  LeaderboardEntry,
  RoundResult,
  RoundOverviewData,
  StudentRoundResultsData,
} from "@/types";

export const resultsApi = {
  publish: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; result: RoundResult }>(`/results/${hackathonId}/publish`)
      .then((r) => r.data),

  getLatest: (hackathonId: string, roundId?: string) =>
    apiClient
      .get<{ success: boolean; message?: string; result: RoundResult | null }>(`/results/${hackathonId}`, {
        params: roundId ? { roundId } : undefined,
      })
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

  getRoundOverview: (hackathonId: string, roundId: string) =>
    apiClient
      .get<RoundOverviewData & { success: boolean }>(`/results/${hackathonId}/round/${roundId}`)
      .then((r) => r.data),

  setTeamDecision: (
    hackathonId: string,
    roundId: string,
    data: {
      teamId: string;
      decision: "advance" | "eliminate" | "disqualify" | "hold";
      reason?: string;
      disqualificationDetails?: {
        category?: string;
        violatedRule?: string;
        evidence?: string;
        notes?: string;
      };
    }
  ) =>
    apiClient
      .post<{ success: boolean; message: string; teamId: string; decision: string }>(
        `/results/${hackathonId}/round/${roundId}/decision`,
        data
      )
      .then((r) => r.data),

  publishRound: (hackathonId: string, roundId: string) =>
    apiClient
      .post<{ success: boolean; message: string; result: RoundResult }>(
        `/results/${hackathonId}/round/${roundId}/publish`
      )
      .then((r) => r.data),

  getStudentRoundResults: (hackathonId: string) =>
    apiClient
      .get<StudentRoundResultsData & { success: boolean }>(`/results/my/${hackathonId}/rounds`)
      .then((r) => r.data),
};
