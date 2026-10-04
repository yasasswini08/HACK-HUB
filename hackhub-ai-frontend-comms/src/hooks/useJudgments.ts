import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { judgmentsApi, type CreateJudgmentPayload, type UpdateJudgmentPayload } from "@/api/judgments";

export function useJudgmentsForRound(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["judgments", hackathonId],
    queryFn: () => judgmentsApi.getForRound(hackathonId as string),
    enabled: !!hackathonId,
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
