import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { resultsApi, qualificationApi } from "@/api/results";
import { hackathonKeys } from "./useHackathons";
import type { QualificationRuleConfig } from "@/types";

export function useLatestResults(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["results", hackathonId],
    queryFn: () => resultsApi.getLatest(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useMyResult(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["results", "my", hackathonId],
    queryFn: () => resultsApi.getMyResult(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useResultHistory(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["results", "history", hackathonId],
    queryFn: () => resultsApi.getHistory(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function usePublishResults(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => resultsApi.publish(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["results", hackathonId] });
      qc.invalidateQueries({ queryKey: ["results", "history", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useRoundResultsOverview(hackathonId: string | undefined, roundId: string | undefined) {
  return useQuery({
    queryKey: ["results", hackathonId, "round", roundId],
    queryFn: () => resultsApi.getRoundOverview(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useSetTeamDecision(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      teamId: string;
      decision: "advance" | "eliminate" | "disqualify" | "hold";
      reason?: string;
      disqualificationDetails?: {
        category?: string;
        violatedRule?: string;
        evidence?: string;
        notes?: string;
      };
    }) => resultsApi.setTeamDecision(hackathonId, roundId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["results", hackathonId, "round", roundId] });
      qc.invalidateQueries({ queryKey: ["results", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
    },
  });
}

export function usePublishRoundResults(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => resultsApi.publishRound(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["results", hackathonId, "round", roundId] });
      qc.invalidateQueries({ queryKey: ["results", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["results", "history", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useStudentRoundResults(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["results", "student-rounds", hackathonId],
    queryFn: () => resultsApi.getStudentRoundResults(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useQualificationRule(hackathonId: string | undefined, roundId: string | undefined) {
  return useQuery({
    queryKey: ["qualification", "rule", hackathonId, roundId],
    queryFn: () => qualificationApi.getRule(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useConfigureQualificationRule(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: Partial<QualificationRuleConfig>) =>
      qualificationApi.configureRule(hackathonId, roundId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function useQualificationPreview(hackathonId: string | undefined, roundId: string | undefined) {
  return useQuery({
    queryKey: ["qualification", "preview", hackathonId, roundId],
    queryFn: () => qualificationApi.getPreview(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useGenerateQualificationPreview(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload?: { wildcardTeamIds?: string[]; tieResolutionMap?: Record<string, string[]> }) =>
      qualificationApi.generatePreview(hackathonId, roundId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function useUpdateQualificationSelections(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { wildcardTeamIds?: string[]; tieResolutionMap?: Record<string, string[]> }) =>
      qualificationApi.updatePreviewSelections(hackathonId, roundId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}

export function usePublishQualificationResults(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (confirmPublication: boolean) =>
      qualificationApi.publishWithPreview(hackathonId, roundId, confirmPublication),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["qualification"] });
      qc.invalidateQueries({ queryKey: ["results"] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "lifecycle-history"] });
    },
  });
}

export function useCorrectPublishedResults(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      correctionReason: string;
      corrections: Array<{ teamId: string; decision?: string; totalScore?: number; organizerReason?: string; isWildcard?: boolean }>;
    }) => qualificationApi.correctPublishedResults(hackathonId, roundId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["results"] });
      qc.invalidateQueries({ queryKey: ["qualification"] });
    },
  });
}
