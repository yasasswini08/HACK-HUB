import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { evaluationScoresApi, type CriterionScorePayload } from "@/api/evaluationScores";

export function useMyTeamEvaluationScore(
  hackathonId: string | undefined,
  roundId: string | undefined,
  teamId: string | undefined
) {
  return useQuery({
    queryKey: ["evaluationScores", "mine", hackathonId, roundId, teamId],
    queryFn: () => evaluationScoresApi.getMyScore(hackathonId as string, roundId as string, teamId as string),
    enabled: !!hackathonId && !!roundId && !!teamId,
  });
}

export function useMyRoundEvaluationScores(
  hackathonId: string | undefined,
  roundId: string | undefined
) {
  return useQuery({
    queryKey: ["evaluationScores", "roundMine", hackathonId, roundId],
    queryFn: () => evaluationScoresApi.getMyRoundScores(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useRoundScoreAggregates(
  hackathonId: string | undefined,
  roundId: string | undefined
) {
  return useQuery({
    queryKey: ["evaluationScores", "aggregates", hackathonId, roundId],
    queryFn: () => evaluationScoresApi.getRoundAggregates(hackathonId as string, roundId as string),
    enabled: !!hackathonId && !!roundId,
  });
}

export function useSubmitEvaluationScore(hackathonId: string, roundId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      teamId,
      criterionScores,
      overallComment,
      status,
    }: {
      teamId: string;
      criterionScores: CriterionScorePayload[];
      overallComment?: string;
      status: "draft" | "submitted";
    }) =>
      evaluationScoresApi.submitScore(hackathonId, roundId, teamId, {
        criterionScores,
        overallComment,
        status,
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["evaluationScores", "mine", hackathonId, roundId, vars.teamId] });
      qc.invalidateQueries({ queryKey: ["evaluationScores", "roundMine", hackathonId, roundId] });
      qc.invalidateQueries({ queryKey: ["evaluationScores", "aggregates", hackathonId, roundId] });
      qc.invalidateQueries({ queryKey: ["judgments", hackathonId] });
    },
  });
}
