// =============================================
// HackHub AI — Conversations API
// Mirrors backend/HackHub-AI/routes/conversationRoutes.js
// =============================================
import apiClient from "./client";
import type { Conversation, Message } from "@/types";

export const conversationsApi = {
  list: () =>
    apiClient.get<{ success: boolean; count: number; conversations: Conversation[] }>("/conversations").then((r) => r.data),

  getMessages: (conversationId: string) =>
    apiClient
      .get<{ success: boolean; count: number; messages: Message[] }>(`/conversations/${conversationId}/messages`)
      .then((r) => r.data),

  sendMessage: (conversationId: string, body: string) =>
    apiClient
      .post<{ success: boolean; message: Message }>(`/conversations/${conversationId}/messages`, { body })
      .then((r) => r.data),

  openOrganizerTeamThread: (hackathonId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(`/conversations/hackathons/${hackathonId}/organizer-team/${teamId}`)
      .then((r) => r.data),

  openMyOrganizerTeamThread: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(`/conversations/hackathons/${hackathonId}/organizer-team/mine`)
      .then((r) => r.data),

  openOrganizerJudgeThread: (hackathonId: string, judgeId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(`/conversations/hackathons/${hackathonId}/organizer-judge/${judgeId}`)
      .then((r) => r.data),

  openJudgeTeamThread: (hackathonId: string, judgeId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(
        `/conversations/hackathons/${hackathonId}/judge-team/${judgeId}/${teamId}`
      )
      .then((r) => r.data),

  openMyJudgeTeamThread: (hackathonId: string, judgeId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(`/conversations/hackathons/${hackathonId}/judge-team/${judgeId}/mine`)
      .then((r) => r.data),

  openAnnouncementThread: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; conversation: Conversation }>(`/conversations/hackathons/${hackathonId}/announcements`)
      .then((r) => r.data),
};
