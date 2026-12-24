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
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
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
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registration-wizard", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useUnfinalizeTeam(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => teamsApi.unfinalizeTeam(hackathonId, teamId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registration-wizard", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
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
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registration-wizard", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useAddTeamMember(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, email }: { teamId: string; email: string }) =>
      teamsApi.addMember(hackathonId, teamId, email),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useRemoveTeamMember(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, memberId }: { teamId: string; memberId: string }) =>
      teamsApi.removeMember(hackathonId, teamId, memberId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useReplaceTeamMember(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      teamId,
      oldMemberId,
      newMemberEmail,
      reason,
    }: {
      teamId: string;
      oldMemberId: string;
      newMemberEmail: string;
      reason?: string;
    }) => teamsApi.replaceMember(hackathonId, teamId, oldMemberId, newMemberEmail, reason),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useRegenerateInviteCode(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => teamsApi.regenerateInviteCode(hackathonId, teamId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useRevokeInviteCode(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => teamsApi.revokeInviteCode(hackathonId, teamId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

export function useFinalizationStatus(
  hackathonId: string | undefined,
  includeSingleMemberCreatedTeams = false
) {
  return useQuery({
    queryKey: ["teams", "finalization-status", hackathonId, includeSingleMemberCreatedTeams],
    queryFn: () => teamsApi.getFinalizationStatus(hackathonId as string, includeSingleMemberCreatedTeams),
    enabled: !!hackathonId,
  });
}

export function useGenerateAiProposals(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (options?: { excludedMemberIds?: string[]; includeSingleMemberCreatedTeams?: boolean }) =>
      teamsApi.generateAiProposals(hackathonId, options),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
    },
  });
}

export function useRecalculateAiProposal(hackathonId: string) {
  return useMutation({
    mutationFn: (data: { memberIds: string[]; teamName?: string }) =>
      teamsApi.recalculateAiProposal(hackathonId, data),
  });
}

export function useApplyAiProposals(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      payload:
        | any[]
        | { acceptedProposals: any[]; includeSingleMemberCreatedTeams?: boolean }
    ) => {
      if (Array.isArray(payload)) {
        return teamsApi.applyAiProposals(hackathonId, payload);
      }
      return teamsApi.applyAiProposals(hackathonId, payload.acceptedProposals, {
        includeSingleMemberCreatedTeams: payload.includeSingleMemberCreatedTeams,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registrations", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useFinalizeRoster(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => teamsApi.finalizeRoster(hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "my", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registration-wizard", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useReassignMember(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      sourceTeamId: string;
      destinationTeamId: string;
      participantId: string;
      reason?: string;
    }) => teamsApi.reassignMember(hackathonId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["registrations", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useDeleteEmptyTeam(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (teamId: string) => teamsApi.deleteEmptyTeam(hackathonId, teamId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "finalization-status", hackathonId] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}



