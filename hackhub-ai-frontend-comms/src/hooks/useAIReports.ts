import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { aiReportsApi, type AIReportRoundOptions } from "@/api/aiReports";

export function useLeaderboard(hackathonId: string | undefined, options?: AIReportRoundOptions) {
  return useQuery({
    queryKey: ["aiReports", "leaderboard", hackathonId, options?.roundId, options?.roundNumber],
    queryFn: () => aiReportsApi.getLeaderboard(hackathonId as string, options),
    enabled: !!hackathonId,
  });
}

export function useTeamAIReport(
  hackathonId: string | undefined,
  teamId: string | undefined,
  options?: AIReportRoundOptions
) {
  return useQuery({
    queryKey: ["aiReports", hackathonId, teamId, options?.roundId, options?.roundNumber],
    queryFn: () => aiReportsApi.getForTeam(hackathonId as string, teamId as string, options),
    enabled: !!hackathonId && !!teamId,
  });
}

export function useGenerateAllReports(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (options?: AIReportRoundOptions | void) =>
      aiReportsApi.generateAll(hackathonId, options || undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["aiReports"] });
      qc.invalidateQueries({ queryKey: ["judgments"] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
      qc.invalidateQueries({ queryKey: ["results"] });
    },
  });
}

export function useGenerateReport(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { teamId: string; roundId?: string; roundNumber?: number }) => {
      if (typeof arg === "string") {
        return aiReportsApi.generate(hackathonId, arg);
      }
      return aiReportsApi.generate(hackathonId, arg.teamId, {
        roundId: arg.roundId,
        roundNumber: arg.roundNumber,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["aiReports"] });
      qc.invalidateQueries({ queryKey: ["judgments"] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
      qc.invalidateQueries({ queryKey: ["results"] });
    },
  });
}

export function useRegenerateReport(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (arg: string | { teamId: string; roundId?: string; roundNumber?: number }) => {
      if (typeof arg === "string") {
        return aiReportsApi.regenerate(hackathonId, arg);
      }
      return aiReportsApi.regenerate(hackathonId, arg.teamId, {
        roundId: arg.roundId,
        roundNumber: arg.roundNumber,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["aiReports"] });
      qc.invalidateQueries({ queryKey: ["judgments"] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
      qc.invalidateQueries({ queryKey: ["results"] });
    },
  });
}
