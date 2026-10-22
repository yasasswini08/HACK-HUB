import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { submissionsApi, type SubmissionDraftPayload } from "@/api/submissions";

export function useMySubmission(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", "my", hackathonId],
    queryFn: () => submissionsApi.getMy(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useSaveDraft(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SubmissionDraftPayload) => submissionsApi.saveDraft(hackathonId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["submissions", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
    },
  });
}

export function useSubmitProject(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data?: { roundNumber?: number; roundId?: string } | void) =>
      submissionsApi.submit(hackathonId, data || undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["submissions", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
    },
  });
}

export function useTeamSubmission(hackathonId: string | undefined, teamId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", hackathonId, "team", teamId],
    queryFn: () => submissionsApi.getTeam(hackathonId!, teamId!),
    enabled: !!hackathonId && !!teamId,
  });
}

export function useHackathonSubmissions(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", hackathonId],
    queryFn: () => submissionsApi.getAll(hackathonId!),
    enabled: !!hackathonId,
  });
}
