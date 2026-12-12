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

  getFinalizationStatus: (hackathonId: string) =>
    apiClient
      .get<{
        success: boolean;
        hackathon: any;
        finalizationState: "not_started" | "in_progress" | "finalized";
        totalTeams: number;
        finalizedCount: number;
        formingCount: number;
        unassignedCount: number;
        teams: Team[];
        unassignedParticipants: any[];
      }>(`/teams/${hackathonId}/finalization-status`)
      .then((r) => r.data),

  generateAiProposals: (hackathonId: string, options?: { excludedMemberIds?: string[] }) =>
    apiClient
      .post<{
        success: boolean;
        totalUnassigned: number;
        proposedTeamsCount: number;
        unmatchedCount: number;
        minTeamSize?: number;
        maxTeamSize?: number;
        proposals: Array<{
          proposalId: string;
          tempId?: string;
          teamNumberSuggestion?: number;
          teamName: string;
          proposedTeamName: string;
          dominantDomain?: string;
          matchScore?: number;
          compatibilityScore?: number;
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
          }>;
          rationale: string;
          matchRationale?: string;
          sharedDomainExplanation?: string;
          complementarySkillsExplanation?: string;
          coveredPillars?: string[];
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
          skills: string[];
          experienceLevel: string;
          role: string;
          primaryRole?: string;
          contribution: string;
        }>;
        rationale: string;
        sharedDomainExplanation?: string;
        complementarySkillsExplanation?: string;
        coveredPillars?: string[];
        missingCoverage?: string[];
        warnings?: string[];
      }>(`/teams/${hackathonId}/ai-proposals/recalculate`, data)
      .then((r) => r.data),

  applyAiProposals: (hackathonId: string, acceptedProposals: Array<{ teamName: string; memberIds: string[] }>) =>
    apiClient
      .post<{ success: boolean; message: string; teams: Team[] }>(
        `/teams/${hackathonId}/ai-proposals/apply`,
        { acceptedProposals }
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

