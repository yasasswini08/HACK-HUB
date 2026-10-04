import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { aiReportsApi } from "@/api/aiReports";

export function useLeaderboard(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["aiReports", "leaderboard", hackathonId],
    queryFn: () => aiReportsApi.getLeaderboard(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useTeamAIReport(hackathonId: string | undefined, teamId: string | undefined) {
  return useQuery({
    queryKey: ["aiReports", hackathonId, teamId],
    queryFn: () => aiReportsApi.getForTeam(hackathonId as string, teamId as string),
    enabled: !!hackathonId && !!teamId,
  });
}

export function useGenerateAllReports(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => aiReportsApi.generateAll(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["aiReports"] }),
  });
}

export function useGenerateReport(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => aiReportsApi.generate(hackathonId, teamId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["aiReports"] }),
  });
}

export function useRegenerateReport(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => aiReportsApi.regenerate(hackathonId, teamId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["aiReports"] }),
  });
}
