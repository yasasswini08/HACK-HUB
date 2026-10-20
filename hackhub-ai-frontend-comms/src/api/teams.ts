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

  replaceMember: (hackathonId: string, teamId: string, oldMemberId: string, newMemberEmail: string) =>
    apiClient
      .put<{ success: boolean; message: string; team: Team; newMember: any }>(
        `/teams/${hackathonId}/${teamId}/members/replace`,
        { oldMemberId, newMemberEmail }
      )
      .then((r) => r.data),
};

