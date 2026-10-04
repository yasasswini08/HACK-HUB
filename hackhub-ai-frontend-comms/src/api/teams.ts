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
};

