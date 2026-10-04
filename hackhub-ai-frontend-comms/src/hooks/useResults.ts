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
