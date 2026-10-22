import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { resultsApi } from "@/api/results";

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
      qc.invalidateQueries({ queryKey: ["results", "history", hackathonId] });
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
