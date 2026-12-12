import apiClient from "./client";

export interface CriterionScorePayload {
  criterionId: string;
  criterionName: string;
  score: number;
  maxScore: number;
  comment?: string;
}

export interface EvaluationScoreRecord {
  _id: string;
  hackathon: string;
  reviewRound: string;
  team: any;
  judge: string;
  criterionScores: CriterionScorePayload[];
  overallComment: string;
  totalScore: number;
  status: "draft" | "submitted";
  submittedAt: string | null;
  updatedAt: string;
}

export interface TeamScoreAggregate {
  team: { _id: string; teamName: string; teamNumber: number };
  judgeCount: number;
  averageScore: number | null;
  variance: number | null;
  highVariance: boolean;
  perJudge: Array<{
    judge: { _id: string; name: string; email: string };
    totalScore: number;
    criterionScores: CriterionScorePayload[];
    overallComment: string;
  }>;
}

export const evaluationScoresApi = {
  submitScore: (
    hackathonId: string,
    roundId: string,
    teamId: string,
    payload: {
      criterionScores: CriterionScorePayload[];
      overallComment?: string;
      status: "draft" | "submitted";
    }
  ) =>
    apiClient
      .put<{ success: boolean; evaluation: EvaluationScoreRecord }>(
        `/evaluation-scores/${hackathonId}/${roundId}/${teamId}`,
        payload
      )
      .then((r) => r.data),

  getMyScore: (hackathonId: string, roundId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; evaluation: EvaluationScoreRecord | null }>(
        `/evaluation-scores/${hackathonId}/${roundId}/${teamId}/mine`
      )
      .then((r) => r.data),

  getMyRoundScores: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{ success: boolean; count: number; evaluations: EvaluationScoreRecord[] }>(
        `/evaluation-scores/${hackathonId}/${roundId}/mine`
      )
      .then((r) => r.data),

  getRoundAggregates: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{ success: boolean; count: number; aggregates: TeamScoreAggregate[] }>(
        `/evaluation-scores/${hackathonId}/${roundId}/aggregates`
      )
      .then((r) => r.data),
};
