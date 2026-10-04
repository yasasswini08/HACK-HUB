import apiClient from "./client";

export interface AdvancementTeam {
  _id: string;
  teamName: string;
  teamNumber: number;
  status: "forming" | "active" | "eliminated" | "winner";
  memberCount: number;
  members: { _id: string; name: string; email: string; experienceLevel?: string }[];
}

export const advancementApi = {
  advanceTeams: (hackathonId: string, teamIds: string[]) =>
    apiClient.post<{ success: boolean; advanced: number; eliminated: number }>(`/advancement/${hackathonId}/advance`, { teamIds }).then(r => r.data),

  getStatus: (hackathonId: string) =>
    apiClient.get<{ success: boolean; summary: { total: number; active: number; eliminated: number; winners: number; forming: number }; teams: AdvancementTeam[] }>(`/advancement/${hackathonId}/status`).then(r => r.data),
};
