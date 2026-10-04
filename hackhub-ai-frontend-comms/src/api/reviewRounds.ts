import apiClient from "./client";
import type { EvaluationCriterion, ReviewRound } from "@/types";

export interface CreateReviewRoundPayload {
  title: string;
  roundType: ReviewRound["roundType"];
  submissionType: ReviewRound["submissionType"];
  evaluationCriteria: Omit<EvaluationCriterion, "_id">[];
  deadline?: string;
}

export const reviewRoundsApi = {
  create: (hackathonId: string, data: CreateReviewRoundPayload) =>
    apiClient
      .post<{ success: boolean; message: string; reviewRound: ReviewRound }>(`/review-rounds/${hackathonId}`, data)
      .then((r) => r.data),

  activate: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; reviewRound: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/activate`
      )
      .then((r) => r.data),

  complete: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; reviewRound: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/complete`
      )
      .then((r) => r.data),

  getAll: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; totalRounds: number; reviewRounds: ReviewRound[] }>(`/review-rounds/${hackathonId}`)
      .then((r) => r.data),

  getCurrent: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; reviewRound: ReviewRound | null }>(
        `/review-rounds/${hackathonId}/current`
      )
      .then((r) => r.data),

  updateRoundSubmissionStatus: (hackathonId: string, roundId: string, status: "open" | "closed") =>
    apiClient.patch(`/review-rounds/${hackathonId}/${roundId}/submission-status`, { status }).then(r => r.data),
};
