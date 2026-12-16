import apiClient from "./client";
import type { Team } from "@/types";

export const teamsApi = {
  formTeams: (hackathonId: string) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        totalStudents: number;
        totalTeams: number;
        averageTeamSize: number;
        teamsCreated: unknown;
      }>(`/teams/form/${hackathonId}`)
      .then((r) => r.data),

  getHackathonTeams: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; teams: Team[] }>(`/teams/${hackathonId}`)
      .then((r) => r.data),

  getMyTeam: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; team: Team | null }>(`/teams/my/${hackathonId}`)
      .then((r) => r.data),

  finalizeTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; team: Team }>(
        `/teams/${hackathonId}/${teamId}/finalize`
      )
      .then((r) => r.data),

  unfinalizeTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; team: Team }>(
        `/teams/${hackathonId}/${teamId}/unfinalize`
      )
      .then((r) => r.data),

  finalizeTeams: (hackathonId: string, teamIds?: string[]) =>
    apiClient
      .post<{ success: boolean; message: string; modifiedCount: number; teams: Team[] }>(
        `/teams/${hackathonId}/finalize`,
        { teamIds }
      )
      .then((r) => r.data),

  changeTeamLeader: (hackathonId: string, teamId: string, newLeaderId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; team: Team; leader: any }>(
        `/teams/${hackathonId}/${teamId}/leader`,
        { newLeaderId }
      )
      .then((r) => r.data),

  addMember: (hackathonId: string, teamId: string, email: string) =>
    apiClient
      .post<{ success: boolean; message: string; team: Team; addedMember: any }>(
        `/teams/${hackathonId}/${teamId}/members`,
        { email }
      )
      .then((r) => r.data),

  removeMember: (hackathonId: string, teamId: string, memberId: string) =>
    apiClient
      .delete<{ success: boolean; message: string; team: Team; removedMemberId: string }>(
        `/teams/${hackathonId}/${teamId}/members/${memberId}`
      )
      .then((r) => r.data),

  replaceMember: (hackathonId: string, teamId: string, oldMemberId: string, newMemberEmail: string, reason?: string) =>
    apiClient
      .put<{ success: boolean; message: string; team: Team; newMember: any }>(
        `/teams/${hackathonId}/${teamId}/members/replace`,
        { oldMemberId, newMemberEmail, reason }
      )
      .then((r) => r.data),

  validateMember: (hackathonId: string, email: string) =>
    apiClient
      .post<{ success: boolean; valid: boolean; user?: any; message?: string; code?: string }>(
        `/teams/${hackathonId}/validate-member`,
        { email }
      )
      .then((r) => r.data),

  inviteByEmail: (hackathonId: string, teamId: string, email: string) =>
    apiClient
      .post<{ success: boolean; message: string; inviteCode: string; invitation: any; team: Team }>(
        `/teams/${hackathonId}/${teamId}/invite`,
        { email }
      )
      .then((r) => r.data),

  updateTeamName: (hackathonId: string, teamId: string, teamName: string) =>
    apiClient
      .patch<{ success: boolean; message: string; team: Team }>(
        `/teams/${hackathonId}/${teamId}/name`,
        { teamName }
      )
      .then((r) => r.data),

  joinByCode: (hackathonId: string, inviteCode: string) =>
    apiClient
      .post<{ success: boolean; message: string; team: Team; registration: any }>(
        `/teams/${hackathonId}/join-by-code`,
        { inviteCode }
      )
      .then((r) => r.data),

  regenerateInviteCode: (hackathonId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; message: string; inviteCode: string; team: Team }>(
        `/teams/${hackathonId}/${teamId}/invite-code/regenerate`
      )
      .then((r) => r.data),

  revokeInviteCode: (hackathonId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; message: string; team: Team }>(
        `/teams/${hackathonId}/${teamId}/invite-code/revoke`
      )
      .then((r) => r.data),

  getFinalizationStatus: (hackathonId: string, includeSingleMemberCreatedTeams = false) =>
    apiClient
      .get<{
        success: boolean;
        hackathon: any;
        finalizationState: "not_started" | "in_progress" | "finalized";
        totalTeams: number;
        finalizedCount: number;
        formingCount: number;
        totalParticipants?: number;
        multiMemberTeamsCount?: number;
        soloTeamsCount?: number;
        unassignedCount: number;
        eligibleSoloCount?: number;
        eligibleBreakdown?: {
          unassignedCount: number;
          soloTeamEligibleCount: number;
          customSingleMemberEligibleCount: number;
          optionalCustomPendingPermissionCount: number;
        };
        optionalSingleMemberCustomTeams?: Array<{
          _id: string;
          studentId: string;
          name: string;
          email: string;
          teamId: string;
          teamName: string;
        }>;
        teams: Team[];
        unassignedParticipants: any[];
        eligibleSoloParticipants?: Array<{
          _id: string;
          studentId?: string;
          name: string;
          email: string;
          preferredDomain?: string;
          skills: string[];
          experienceLevel?: string;
          role?: string;
          sourceType?: string;
          currentTeamId?: string | null;
          currentTeamName?: string | null;
          teamFormationMode?: string | null;
        }>;
      }>(`/teams/${hackathonId}/finalization-status`, {
        params: includeSingleMemberCreatedTeams ? { includeSingleMemberCreatedTeams: "true" } : undefined,
      })
      .then((r) => r.data),

  generateAiProposals: (
    hackathonId: string,
    options?: { excludedMemberIds?: string[]; includeSingleMemberCreatedTeams?: boolean }
  ) =>
    apiClient
      .post<{
        success: boolean;
        totalParticipants?: number;
        existingMultiMemberTeamsCount?: number;
        finalizedTeamsCount?: number;
        totalUnassigned: number;
        eligibleSoloCount?: number;
        eligibleBreakdown?: {
          unassignedCount: number;
          soloTeamEligibleCount: number;
          customSingleMemberEligibleCount: number;
          optionalCustomPendingPermissionCount: number;
        };
        optionalSingleMemberCustomTeams?: Array<{
          _id: string;
          studentId: string;
          name: string;
          email: string;
          teamId: string;
          teamName: string;
        }>;
        proposedTeamsCount: number;
        matchedParticipantsCount?: number;
        remainingSoloCount?: number;
        unmatchedCount: number;
        minTeamSize?: number;
        maxTeamSize?: number;
        effectiveMinTeamSize?: number;
        matchingStrategy?: string;
        summary?: {
          totalParticipants?: number;
          existingMultiMemberTeamsCount?: number;
          finalizedTeamsCount?: number;
          totalEligible?: number;
          proposedTeams?: number;
          matchedParticipantsCount?: number;
          unmatchedCount?: number;
          excludedCount?: number;
          matchingStrategy?: string;
          complementaryProposalsCount?: number;
          fallbackProposalsCount?: number;
        };
        proposals: Array<{
          proposalId: string;
          tempId?: string;
          teamNumberSuggestion?: number;
          teamName: string;
          proposedTeamName: string;
          dominantDomain?: string;
          matchScore?: number;
          compatibilityScore?: number;
          matchingStrategy?: "complementary" | "fallback" | "none" | string;
          strategyLabel?: string;
          size?: number;
          memberCount?: number;
          memberIds?: string[];
          members: Array<{
            _id: string;
            studentId?: string;
            name: string;
            email: string;
            preferredDomain?: string;
            isInferredDomain?: boolean;
            skills: string[];
            experienceLevel: string;
            role: string;
            primaryRole?: string;
            contribution: string;
            teamFormationMode?: string | null;
            sourceType?: string;
            currentTeamId?: string | null;
            currentTeamName?: string | null;
          }>;
          rationale: string;
          matchRationale?: string;
          sharedDomainExplanation?: string;
          complementarySkillsExplanation?: string;
          memberSummaries?: string[];
          coveredPillars?: string[];
          coveredPillarLabels?: string[];
          missingCoverage?: string[];
          warnings?: string[];
          complementarySkills: string[];
          domainInterests: string[];
          averageTeamExperience: string;
        }>;
        unmatched: Array<{
          _id: string;
          studentId?: string;
          name: string;
          email: string;
          preferredDomain?: string;
          skills: string[];
          experienceLevel: string;
          role?: string;
          sourceType?: string;
          currentTeamId?: string | null;
          currentTeamName?: string | null;
          reason: string;
        }>;
        message?: string;
      }>(`/teams/${hackathonId}/ai-proposals/generate`, options || {})
      .then((r) => r.data),

  recalculateAiProposal: (hackathonId: string, data: { memberIds: string[]; teamName?: string }) =>
    apiClient
      .post<{
        success: boolean;
        matchScore: number;
        compatibilityScore: number;
        matchingStrategy?: string;
        strategyLabel?: string;
        teamName: string;
        proposedTeamName: string;
        dominantDomain: string;
        size: number;
        isSizeValid: boolean;
        members: Array<{
          _id: string;
          studentId?: string;
          name: string;
          email: string;
          preferredDomain?: string;
          isInferredDomain?: boolean;
          skills: string[];
          experienceLevel: string;
          role: string;
          primaryRole?: string;
          contribution: string;
        }>;
        rationale: string;
        matchRationale?: string;
        sharedDomainExplanation?: string;
        complementarySkillsExplanation?: string;
        memberSummaries?: string[];
        coveredPillars?: string[];
        coveredPillarLabels?: string[];
        missingCoverage?: string[];
        warnings?: string[];
        complementarySkills?: string[];
      }>(`/teams/${hackathonId}/ai-proposals/recalculate`, data)
      .then((r) => r.data),

  applyAiProposals: (
    hackathonId: string,
    acceptedProposals: Array<{ teamName: string; memberIds: string[] }>,
    options?: { includeSingleMemberCreatedTeams?: boolean }
  ) =>
    apiClient
      .post<{ success: boolean; message: string; consolidatedSoloCount?: number; teams: Team[] }>(
        `/teams/${hackathonId}/ai-proposals/apply`,
        {
          acceptedProposals,
          ...(options?.includeSingleMemberCreatedTeams !== undefined
            ? { includeSingleMemberCreatedTeams: options.includeSingleMemberCreatedTeams }
            : {}),
        }
      )
      .then((r) => r.data),

  finalizeRoster: (hackathonId: string) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        finalizedCount: number;
        alreadyFinalized?: boolean;
        teams: Team[];
        invalidTeams?: Array<{
          _id: string;
          teamName: string;
          teamNumber?: number;
          memberCount: number;
          reason: string;
        }>;
      }>(`/teams/${hackathonId}/finalize-roster`)
      .then((r) => r.data),

  reassignMember: (
    hackathonId: string,
    data: {
      sourceTeamId: string;
      destinationTeamId: string;
      participantId: string;
      reason?: string;
    }
  ) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        sourceTeam: Team;
        destinationTeam: Team;
        teams: Team[];
      }>(`/teams/${hackathonId}/reassign-member`, data)
      .then((r) => r.data),

  deleteEmptyTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .delete<{
        success: boolean;
        message: string;
        teamId: string;
        teams: Team[];
      }>(`/teams/${hackathonId}/${teamId}/empty`)
      .then((r) => r.data),
};

