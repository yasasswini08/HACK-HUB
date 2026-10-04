import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { advancementApi } from "@/api/advancement";

export function useAdvancementStatus(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["advancement", hackathonId],
    queryFn: () => advancementApi.getStatus(hackathonId!),
    enabled: !!hackathonId,
  });
}

export function useAdvanceTeams(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamIds: string[]) => advancementApi.advanceTeams(hackathonId, teamIds),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["advancement", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}
