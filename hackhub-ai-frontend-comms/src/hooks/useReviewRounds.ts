import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reviewRoundsApi, type CreateReviewRoundPayload } from "@/api/reviewRounds";
import { hackathonKeys } from "./useHackathons";

export function useReviewRounds(
  hackathonId: string | undefined,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ["reviewRounds", hackathonId],
    queryFn: () => reviewRoundsApi.getAll(hackathonId as string),
    enabled: !!hackathonId && (options?.enabled ?? true),
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useCurrentReviewRound(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", "current", hackathonId],
    queryFn: () => reviewRoundsApi.getCurrent(hackathonId as string),
    enabled: !!hackathonId,
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useCreateReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateReviewRoundPayload) => reviewRoundsApi.create(hackathonId, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] }),
  });
}

export function useActivateReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.activate(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["submissions", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useResetReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roundId, force }: { roundId: string; force?: boolean }) =>
      reviewRoundsApi.reset(hackathonId, roundId, force),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useCompleteReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.complete(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useUpdateRoundSubmissionStatus(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roundId, status }: { roundId: string; status: "open" | "closed" }) =>
      reviewRoundsApi.updateRoundSubmissionStatus(hackathonId, roundId, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["submissions", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}

export function useApproveCriteria(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roundId,
      data,
    }: {
      roundId: string;
      data: { criteria: any[]; problemStatement?: string; problemRequirements?: any[] };
    }) => reviewRoundsApi.approveCriteria(hackathonId, roundId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useAutoAssignJudges(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roundId,
      judgesPerTeam = 1,
      preview = false,
      enforceCOI = true,
      roleMode,
      judgeIds,
    }: {
      roundId: string;
      judgesPerTeam?: number;
      preview?: boolean;
      enforceCOI?: boolean;
      roleMode?: "judge" | "jury" | "evaluator";
      judgeIds?: string[];
    }) =>
      reviewRoundsApi.autoAssignJudges(hackathonId, roundId, {
        judgesPerTeam,
        preview,
        enforceCOI,
        roleMode,
        judgeIds,
      }),
    onSuccess: (_data, variables) => {
      if (!variables?.preview) {
        qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
        qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      }
    },
  });
}

export function useMyRoleContext(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", hackathonId, "my-role-context"],
    queryFn: () => reviewRoundsApi.getMyRoleContext(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useRoundAllocations(hackathonId: string | undefined, roundId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", hackathonId, roundId, "allocations"],
    queryFn: () => reviewRoundsApi.getRoundAllocations(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useRoundRankings(hackathonId: string | undefined, roundId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", hackathonId, roundId, "rankings"],
    queryFn: () => reviewRoundsApi.getRankings(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function usePublishRoundResults(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.publishResults(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["results", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export const usePublishResultsRound = usePublishRoundResults;

export function useQualifyRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roundId,
      data,
    }: {
      roundId: string;
      data: {
        ruleType: "minimum_score" | "top_n" | "top_percentage" | "combined" | "manual";
        minimumScore?: number;
        topN?: number;
        topPercentage?: number;
        manualDecisions?: Array<{ teamId: string; decision: "advance" | "eliminate"; reason?: string }>;
      };
    }) => reviewRoundsApi.qualifyRound(hackathonId, roundId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", hackathonId] });
    },
  });
}

export function useUpdateRoundSchedule(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roundId,
      data,
    }: {
      roundId: string;
      data: {
        startAt?: string;
        endAt?: string;
        startDate?: string;
        startTime?: string;
        endDate?: string;
        endTime?: string;
        evaluationStartAt?: string;
        evaluationStartDate?: string;
        evaluationStartTime?: string;
        evaluationEndAt?: string;
        evaluationEndDate?: string;
        evaluationEndTime?: string;
        resultsAnnouncementAt?: string;
        resultsAnnouncementDate?: string;
        resultsAnnouncementTime?: string;
        durationHours?: number;
        durationMinutes?: number;
        timezone?: string;
        purpose?: string;
        description?: string;
        title?: string;
        submissionType?: string;
        evaluatorType?: string;
        roundMode?: "online" | "offline";
        venueDetails?: string;
        advancementPolicy?: string;
        finalistCount?: number;
        shortlistQuotaPerJudge?: number;
        lastUpdatedAt?: string;
        force?: boolean;
      };
    }) => reviewRoundsApi.updateSchedule(hackathonId, roundId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: hackathonKeys.all });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
      qc.invalidateQueries({ queryKey: ["lifecycleStages", hackathonId] });
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
    },
  });
}

export function useLifecycleTimeline(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["lifecycleTimeline", hackathonId],
    queryFn: () => reviewRoundsApi.getTimeline(hackathonId as string),
    enabled: !!hackathonId,
    staleTime: 10_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useStartRoundEvaluation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.startEvaluation(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useUnlockNextRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roundId, activateNow }: { roundId: string; activateNow?: boolean }) =>
      reviewRoundsApi.unlockNext(hackathonId, roundId, { activateNow }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useUpdateRoundDeliveryMode(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      roundId,
      data,
    }: {
      roundId: string;
      data: { roundMode: "online" | "offline"; venueDetails?: string; confirmTransition?: boolean };
    }) => reviewRoundsApi.updateMode(hackathonId, roundId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}
