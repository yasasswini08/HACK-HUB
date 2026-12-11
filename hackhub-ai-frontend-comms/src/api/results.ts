import apiClient from "./client";
import type {
  LeaderboardEntry,
  RoundResult,
  RoundOverviewData,
  StudentRoundResultsData,
  QualificationRuleConfig,
  QualificationPreviewSnapshot,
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

export const qualificationApi = {
  getRule: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{ success: boolean; rule: QualificationRuleConfig }>(`/qualification/${hackathonId}/${roundId}/rule`)
      .then((r) => r.data),

  configureRule: (hackathonId: string, roundId: string, payload: Partial<QualificationRuleConfig>) =>
    apiClient
      .put<{ success: boolean; message: string; rule: QualificationRuleConfig }>(
        `/qualification/${hackathonId}/${roundId}/rule`,
        payload
      )
      .then((r) => r.data),

  getPreview: (hackathonId: string, roundId: string, refresh?: boolean) =>
    apiClient
      .get<{ success: boolean; preview: QualificationPreviewSnapshot }>(
        `/qualification/${hackathonId}/${roundId}/preview`,
        { params: refresh ? { refresh: "true" } : undefined }
      )
      .then((r) => r.data),

  generatePreview: (hackathonId: string, roundId: string, payload?: { wildcardTeamIds?: string[]; tieResolutionMap?: Record<string, string[]> }) =>
    apiClient
      .post<{ success: boolean; message: string; preview: QualificationPreviewSnapshot }>(
        `/qualification/${hackathonId}/${roundId}/preview`,
        payload || {}
      )
      .then((r) => r.data),

  updatePreviewSelections: (
    hackathonId: string,
    roundId: string,
    payload: { wildcardTeamIds?: string[]; tieResolutionMap?: Record<string, string[]> }
  ) =>
    apiClient
      .patch<{ success: boolean; message: string; preview: QualificationPreviewSnapshot }>(
        `/qualification/${hackathonId}/${roundId}/preview/selections`,
        payload
      )
      .then((r) => r.data),

  publishWithPreview: (hackathonId: string, roundId: string, confirmPublication: boolean) =>
    apiClient
      .post<{ success: boolean; message: string; publishedResult: RoundResult; qualifiedCount: number; notQualifiedCount: number }>(
        `/qualification/${hackathonId}/${roundId}/publish`,
        { confirmPublication }
      )
      .then((r) => r.data),

  correctPublishedResults: (
    hackathonId: string,
    roundId: string,
    payload: {
      correctionReason: string;
      corrections: Array<{ teamId: string; decision?: string; totalScore?: number; organizerReason?: string; isWildcard?: boolean }>;
    }
  ) =>
    apiClient
      .post<{ success: boolean; message: string; result: RoundResult }>(
        `/qualification/${hackathonId}/${roundId}/correct`,
        payload
      )
      .then((r) => r.data),
};
