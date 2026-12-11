import apiClient from "./client";
import type {
  Round1RubricCriterionInput,
  EvaluationCenterOverviewMetrics,
  EvaluationCenterRow,
  EvaluationExceptionItem,
  BenchmarkSampleItem,
  ModelVersionItem,
} from "@/types";

export const evaluationCenterApi = {
  getRubricTemplates: () =>
    apiClient
      .get<{ success: boolean; domains: string[]; templates: Record<string, Round1RubricCriterionInput[]> }>(
        `/evaluation-center/rubric-templates`
      )
      .then((r) => r.data),

  configureRound1Rubric: (
    hackathonId: string,
    roundId: string,
    payload: {
      evaluationDomain?: string;
      evaluationCriteria?: Round1RubricCriterionInput[];
      scoringScale?: { min: number; max: number };
      roundVisibility?: "public" | "participants_only" | "organizers_only";
      mentorshipEnabled?: boolean;
      exceptionRules?: Record<string, unknown>;
    }
  ) =>
    apiClient
      .put<{ success: boolean; message: string; round: unknown }>(
        `/evaluation-center/${hackathonId}/rounds/${roundId}/rubric`,
        payload
      )
      .then((r) => r.data),

  getOverview: (
    hackathonId: string,
    params?: { roundId?: string; status?: string; domain?: string; onlyExceptions?: boolean; search?: string }
  ) =>
    apiClient
      .get<{
        success: boolean;
        round: any;
        overview: EvaluationCenterOverviewMetrics;
        evaluations: EvaluationCenterRow[];
      }>(`/evaluation-center/${hackathonId}/overview`, { params })
      .then((r) => r.data),

  retryTeamEvaluation: (hackathonId: string, teamId: string, roundId?: string) =>
    apiClient
      .post<{ success: boolean; message: string; report: any }>(
        `/evaluation-center/${hackathonId}/teams/${teamId}/retry`,
        { roundId }
      )
      .then((r) => r.data),

  listExceptions: (hackathonId: string, params?: { roundId?: string; status?: string; exceptionType?: string }) =>
    apiClient
      .get<{ success: boolean; exceptions: EvaluationExceptionItem[] }>(
        `/evaluation-center/${hackathonId}/exceptions`,
        { params }
      )
      .then((r) => r.data),

  reviewException: (
    exceptionId: string,
    payload: { action: "retry" | "resolve" | "waive"; resolutionNote?: string }
  ) =>
    apiClient
      .patch<{ success: boolean; message: string; exception: EvaluationExceptionItem }>(
        `/evaluation-center/exceptions/${exceptionId}`,
        payload
      )
      .then((r) => r.data),

  listDatasetSamples: (
    hackathonId: string,
    params?: { domain?: string; datasetSplit?: string; sampleSource?: string; approvalStatus?: string }
  ) =>
    apiClient
      .get<{ success: boolean; samples: BenchmarkSampleItem[] }>(
        `/evaluation-center/${hackathonId}/datasets`,
        { params }
      )
      .then((r) => r.data),

  createDatasetSample: (hackathonId: string, payload: Record<string, unknown>) =>
    apiClient
      .post<{ success: boolean; sample: BenchmarkSampleItem }>(
        `/evaluation-center/${hackathonId}/datasets`,
        payload
      )
      .then((r) => r.data),

  seedSyntheticSamples: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; samples: BenchmarkSampleItem[] }>(
        `/evaluation-center/${hackathonId}/datasets/seed-synthetic`
      )
      .then((r) => r.data),

  reviewDatasetSample: (sampleId: string, payload: { decision: "approved" | "rejected"; rejectionReason?: string }) =>
    apiClient
      .patch<{ success: boolean; message: string; sample: BenchmarkSampleItem }>(
        `/evaluation-center/datasets/${sampleId}/review`,
        payload
      )
      .then((r) => r.data),

  listModelVersions: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; models: ModelVersionItem[] }>(`/evaluation-center/${hackathonId}/models`)
      .then((r) => r.data),

  createModelVersion: (hackathonId: string, payload: Record<string, unknown>) =>
    apiClient
      .post<{ success: boolean; model: ModelVersionItem }>(`/evaluation-center/${hackathonId}/models`, payload)
      .then((r) => r.data),

  runBlindBenchmark: (hackathonId: string, modelVersionId: string, payload?: { qualifyingCutoff?: number; toleranceBand?: number }) =>
    apiClient
      .post<{ success: boolean; message: string; benchmarkRun: any }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/benchmark`,
        payload || {}
      )
      .then((r) => r.data),

  deployModelVersion: (hackathonId: string, modelVersionId: string) =>
    apiClient
      .post<{ success: boolean; message: string; model: ModelVersionItem }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/deploy`
      )
      .then((r) => r.data),

  rollbackModelVersion: (hackathonId: string, modelVersionId: string) =>
    apiClient
      .post<{ success: boolean; message: string; restoredModel: ModelVersionItem }>(
        `/evaluation-center/${hackathonId}/models/${modelVersionId}/rollback`
      )
      .then((r) => r.data),
};
