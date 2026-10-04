import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { originalityApi } from "@/api/originality";

export function useOriginalityReports(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["originality", hackathonId],
    queryFn: () => originalityApi.getAll(hackathonId!),
    enabled: !!hackathonId,
  });
}

export function useOriginalityReport(hackathonId: string | undefined, teamId: string | undefined) {
  return useQuery({
    queryKey: ["originality", hackathonId, teamId],
    queryFn: () => originalityApi.getReport(hackathonId!, teamId!),
    enabled: !!hackathonId && !!teamId,
  });
}

export function useScreenSubmission(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => originalityApi.screenOne(hackathonId, teamId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["originality", hackathonId] }),
  });
}

export function useScreenAllSubmissions(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => originalityApi.screenAll(hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["originality", hackathonId] }),
  });
}

export function useUpdateOriginalityDecision(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, decision, notes }: { teamId: string; decision: string; notes: string }) =>
      originalityApi.updateDecision(hackathonId, teamId, decision, notes),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["originality", hackathonId] }),
  });
}

export function useStudentPreCheck(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { githubLink?: string; title?: string; description?: string }) =>
      originalityApi.runPreCheck(hackathonId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["originality-precheck-history", hackathonId] });
    },
  });
}

export function usePreCheckHistory(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["originality-precheck-history", hackathonId],
    queryFn: () => originalityApi.getPreCheckHistory(hackathonId!),
    enabled: !!hackathonId,
  });
}

export function useMyTeamOriginalityReport(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["originality-my-team", hackathonId],
    queryFn: () => originalityApi.getMyTeamReport(hackathonId!),
    enabled: !!hackathonId,
    retry: false,
  });
}

