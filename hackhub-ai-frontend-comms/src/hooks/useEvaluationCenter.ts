import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { evaluationCenterApi, type Round1RubricCriterionInput } from "@/api/evaluationCenter";

export function useRubricTemplates() {
  return useQuery({
    queryKey: ["evaluationCenter", "rubricTemplates"],
    queryFn: () => evaluationCenterApi.getRubricTemplates(),
  });
}

export function useEvaluationCenterOverview(
  hackathonId: string | undefined,
  params?: { roundId?: string; status?: string; domain?: string; onlyExceptions?: boolean; search?: string }
) {
  return useQuery({
    queryKey: ["evaluationCenter", "overview", hackathonId, params],
    queryFn: () => evaluationCenterApi.getOverview(hackathonId as string, params),
    enabled: !!hackathonId,
  });
}

export function useConfigureRound1Rubric(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      evaluationDomain?: string;
      evaluationCriteria?: Round1RubricCriterionInput[];
      scoringScale?: { min: number; max: number } | number;
      roundVisibility?: "public" | "participants_only" | "organizers_only" | string;
      mentorshipEnabled?: boolean;
      exceptionRules?: Record<string, unknown>;
    }) => evaluationCenterApi.configureRound1Rubric(hackathonId, roundId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds"] });
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function useRetryTeamEvaluation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, roundId }: { teamId: string; roundId?: string }) =>
      evaluationCenterApi.retryTeamEvaluation(hackathonId, teamId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
      qc.invalidateQueries({ queryKey: ["aiReports"] });
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function useEvaluationExceptions(
  hackathonId: string | undefined,
  params?: { roundId?: string; status?: string; exceptionType?: string }
) {
  return useQuery({
    queryKey: ["evaluationCenter", "exceptions", hackathonId, params],
    queryFn: () => evaluationCenterApi.listExceptions(hackathonId as string, params),
    enabled: !!hackathonId,
  });
}

export function useReviewException() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      exceptionId,
      action,
      resolutionNote,
    }: {
      exceptionId: string;
      action: "retry" | "resolve" | "waive";
      resolutionNote?: string;
    }) => evaluationCenterApi.reviewException(exceptionId, { action, resolutionNote }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function useBenchmarkSamples(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["evaluationCenter", "datasets", hackathonId],
    queryFn: () => evaluationCenterApi.listDatasetSamples(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useCreateBenchmarkSample(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => evaluationCenterApi.createDatasetSample(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "datasets", hackathonId] }),
  });
}

export function useSeedSyntheticSamples(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => evaluationCenterApi.seedSyntheticSamples(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "datasets", hackathonId] }),
  });
}

export function useReviewDatasetSample(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sampleId, decision, rejectionReason }: { sampleId: string; decision: "approved" | "rejected"; rejectionReason?: string }) =>
      evaluationCenterApi.reviewDatasetSample(sampleId, { decision, rejectionReason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "datasets", hackathonId] }),
  });
}

export function useModelVersions(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["evaluationCenter", "models", hackathonId],
    queryFn: () => evaluationCenterApi.listModelVersions(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useCreateModelVersion(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Record<string, unknown>) => evaluationCenterApi.createModelVersion(hackathonId, payload),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "models", hackathonId] }),
  });
}

export function useRunBlindBenchmark(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ modelVersionId, qualifyingCutoff, toleranceBand }: { modelVersionId: string; qualifyingCutoff?: number; toleranceBand?: number }) =>
      evaluationCenterApi.runBlindBenchmark(hackathonId, modelVersionId, { qualifyingCutoff, toleranceBand }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "models", hackathonId] }),
  });
}

export function useDeployModelVersion(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (modelVersionId: string) => evaluationCenterApi.deployModelVersion(hackathonId, modelVersionId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "models", hackathonId] }),
  });
}

export function useRollbackModelVersion(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (modelVersionId: string) => evaluationCenterApi.rollbackModelVersion(hackathonId, modelVersionId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["evaluationCenter", "models", hackathonId] }),
  });
}

export function useEvaluationReadiness(hackathonId: string | undefined, roundId?: string) {
  return useQuery({
    queryKey: ["evaluationCenter", "readiness", hackathonId, roundId],
    queryFn: () => evaluationCenterApi.getReadiness(hackathonId as string, roundId),
    enabled: !!hackathonId,
    refetchInterval: (query) => (query.state.data?.readiness?.isBatchRunning ? 3000 : false),
    refetchIntervalInBackground: false,
  });
}

export function useLatestEvaluationBatch(hackathonId: string | undefined, roundId?: string) {
  return useQuery({
    queryKey: ["evaluationCenter", "latestBatch", hackathonId, roundId],
    queryFn: () => evaluationCenterApi.getLatestBatch(hackathonId as string, roundId),
    enabled: !!hackathonId,
    refetchInterval: (query) => {
      const status = query.state.data?.batch?.status;
      return status === "queued" || status === "running" ? 3000 : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useStartAIEvaluationBatch(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload?: {
      roundId?: string;
      roundNumber?: number;
      allowEarlyEvaluation?: boolean;
      forceRegenerate?: boolean;
      idempotencyKey?: string;
    }) => evaluationCenterApi.startBatch(hackathonId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
      qc.invalidateQueries({ queryKey: ["aiReports", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
    },
  });
}
