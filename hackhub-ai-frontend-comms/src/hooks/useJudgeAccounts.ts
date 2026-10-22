import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { judgeAccountsApi } from "@/api/judgeAccounts";

const judgeKeys = (hackathonId: string) => ["judge-accounts", hackathonId];

export function useJudgeAccounts(hackathonId: string | undefined) {
  return useQuery({
    queryKey: judgeKeys(hackathonId as string),
    queryFn: () => judgeAccountsApi.list(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useCreateJudge(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; email: string }) =>
      judgeAccountsApi.create(hackathonId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: judgeKeys(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}

export function useResendJudgeActivation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (judgeId: string) =>
      judgeAccountsApi.resendActivation(hackathonId, judgeId),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: judgeKeys(hackathonId) }),
  });
}

export function useRemoveJudge(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (judgeId: string) =>
      judgeAccountsApi.remove(hackathonId, judgeId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: judgeKeys(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}
