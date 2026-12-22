import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { judgmentsApi, type CreateJudgmentPayload, type UpdateJudgmentPayload } from "@/api/judgments";

export function useJudgmentsForRound(
  hackathonId: string | undefined,
  roundId?: string,
  roundNumber?: number,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ["judgments", hackathonId, roundId, roundNumber],
    queryFn: () => judgmentsApi.getForRound(hackathonId as string, roundId, roundNumber),
    enabled: !!hackathonId && (options?.enabled ?? true),
  });
}

export function useCreateJudgment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateJudgmentPayload) => judgmentsApi.createDraft(hackathonId, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["judgments", hackathonId] }),
  });
}

export function useUpdateJudgment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ judgmentId, data }: { judgmentId: string; data: UpdateJudgmentPayload }) =>
      judgmentsApi.updateDraft(hackathonId, judgmentId, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["judgments", hackathonId] }),
  });
}

export function useFinalizeJudgment(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (judgmentId: string) => judgmentsApi.finalize(hackathonId, judgmentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["judgments", hackathonId] }),
  });
}
