import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { teamsApi } from "@/api/teams";
import { hackathonKeys } from "./useHackathons";

export function useMyTeam(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["teams", "my", hackathonId],
    queryFn: () => teamsApi.getMyTeam(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useHackathonTeams(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["teams", "hackathon", hackathonId],
    queryFn: () => teamsApi.getHackathonTeams(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useFormTeams(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => teamsApi.formTeams(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useFinalizeTeam(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => teamsApi.finalizeTeam(hackathonId, teamId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useFinalizeTeams(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamIds?: string[] | void) => teamsApi.finalizeTeams(hackathonId, teamIds || undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}


