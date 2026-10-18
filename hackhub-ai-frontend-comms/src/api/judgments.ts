import apiClient from "./client";
import type { Judgment, JudgmentConfidence, JudgmentDecision } from "@/types";

export interface CreateJudgmentPayload {
  teamId: string;
  decision: JudgmentDecision;
  notes?: string;
  internalComments?: string;
  decisionConfidence?: JudgmentConfidence;
  roundId?: string;
  roundNumber?: number;
  criterionScores?: { criterionKey: string; criterionName: string; score: number; maxScore: number; feedback?: string }[];
  totalScore?: number | null;
}

export interface UpdateJudgmentPayload {
  decision?: JudgmentDecision;
  notes?: string;
  internalComments?: string;
  decisionConfidence?: JudgmentConfidence;
  overrideReason?: string;
  criterionScores?: { criterionKey: string; criterionName: string; score: number; maxScore: number; feedback?: string }[];
  totalScore?: number | null;
}

export const judgmentsApi = {
  createDraft: (hackathonId: string, data: CreateJudgmentPayload) =>
    apiClient
      .post<{ success: boolean; message: string; judgment: Judgment }>(`/judgments/${hackathonId}`, data)
      .then((r) => r.data),

  updateDraft: (hackathonId: string, judgmentId: string, data: UpdateJudgmentPayload) =>
    apiClient
      .put<{ success: boolean; message: string; judgment: Judgment }>(
        `/judgments/${hackathonId}/${judgmentId}`,
        data
      )
      .then((r) => r.data),

  finalize: (hackathonId: string, judgmentId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; judgment: Judgment }>(
        `/judgments/${hackathonId}/${judgmentId}/finalize`
      )
      .then((r) => r.data),

  getForTeam: (hackathonId: string, teamId: string, roundId?: string, roundNumber?: number) =>
    apiClient
      .get<{ success: boolean; message?: string; judgment: Judgment | null }>(
        `/judgments/${hackathonId}/team/${teamId}`,
        { params: { roundId, roundNumber } }
      )
      .then((r) => r.data),

  getForRound: (hackathonId: string, roundId?: string, roundNumber?: number) =>
    apiClient
      .get<{
        success: boolean;
        reviewRound: unknown;
        roundNumber?: number;
        roundTitle?: string;
        summary: { total: number; finalized: number; draft: number; overridden: number };
        judgments: Judgment[];
      }>(`/judgments/${hackathonId}`, { params: { roundId, roundNumber } })
      .then((r) => r.data),
};
