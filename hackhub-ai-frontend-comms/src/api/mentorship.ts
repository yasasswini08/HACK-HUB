import apiClient from "./client";
import type { MentorshipSessionItem, MentorQueryItem, MentorFeedbackItem } from "@/types";

export const mentorshipApi = {
  getOrganizerOverview: (hackathonId: string, roundId?: string) =>
    apiClient
      .get<{
        success: boolean;
        round: any;
        mentors: Array<{
          mentorId: string;
          name: string;
          email: string;
          capacity: number;
          availabilityStatus: string;
          expertise: string[];
          assignedTeamsCount: number;
          assignedTeams: Array<{ assignmentId: string; teamId: string; teamName: string; teamNumber: number; roleMode: string }>;
          sessionsCount: number;
          queriesOpen: number;
          queriesAnswered: number;
          feedbackCount: number;
        }>;
        teams: any[];
        assignments: any[];
        sessions: MentorshipSessionItem[];
        queries: MentorQueryItem[];
        feedbacks: MentorFeedbackItem[];
        summary: {
          totalMentors: number;
          totalAssignedTeams: number;
          totalSessions: number;
          openQueries: number;
          totalFeedbacks: number;
        };
      }>(`/mentorship/${hackathonId}/organizer/overview`, { params: roundId ? { roundId } : undefined })
      .then((r) => r.data),

  assignMentor: (
    hackathonId: string,
    payload: {
      teamId: string;
      mentorId: string;
      roundId?: string;
      capacity?: number;
      availabilityStatus?: string;
      expertise?: string[];
      reassign?: boolean;
    }
  ) =>
    apiClient
      .post<{ success: boolean; message: string; assignment: any }>(
        `/mentorship/${hackathonId}/organizer/assign`,
        payload
      )
      .then((r) => r.data),

  updateMentorSettings: (
    hackathonId: string,
    mentorId: string,
    payload: { capacity?: number; availabilityStatus?: string; expertise?: string[] }
  ) =>
    apiClient
      .patch<{ success: boolean }>(`/mentorship/${hackathonId}/organizer/mentors/${mentorId}`, payload)
      .then((r) => r.data),

  removeAssignment: (hackathonId: string, assignmentId: string) =>
    apiClient
      .delete<{ success: boolean; message: string }>(
        `/mentorship/${hackathonId}/organizer/assignments/${assignmentId}`
      )
      .then((r) => r.data),

  getMentorWorkspace: (hackathonId: string, roundId?: string, roundNumber?: number) =>
    apiClient
      .get<{
        success: boolean;
        round: any;
        availableRounds?: Array<{ _id: string; roundNumber: number; title: string; status: string }>;
        canScore?: boolean;
        assignedTeams: Array<{
          assignmentId: string;
          roleMode: string;
          team: any;
          submission: any;
          executionSummary?: any;
          aiReport: any;
          openQueries: number;
          feedbackCount: number;
          latestFeedbackAt: string | null;
        }>;
        sessions: MentorshipSessionItem[];
        queries: MentorQueryItem[];
        feedbacks: MentorFeedbackItem[];
        nonScoringNotice: string;
      }>(`/mentorship/${hackathonId}/mentor/workspace`, {
        params: { ...(roundId ? { roundId } : {}), ...(roundNumber ? { roundNumber } : {}) },
      })
      .then((r) => r.data),

  createSession: (
    hackathonId: string,
    payload: {
      teamIds: string[];
      sessionType: "one_to_one" | "group";
      title: string;
      agenda?: string;
      scheduledAt: string;
      durationMinutes?: number;
      meetingLink?: string;
      location?: string;
      roundId?: string;
    }
  ) =>
    apiClient
      .post<{ success: boolean; session: MentorshipSessionItem }>(`/mentorship/${hackathonId}/sessions`, payload)
      .then((r) => r.data),

  updateSession: (sessionId: string, payload: { status?: string; summaryNotes?: string; meetingLink?: string }) =>
    apiClient
      .patch<{ success: boolean; session: MentorshipSessionItem }>(`/mentorship/sessions/${sessionId}`, payload)
      .then((r) => r.data),

  replyToQuery: (queryId: string, payload: { response: string; status?: "answered" | "resolved" }) =>
    apiClient
      .post<{ success: boolean; query: MentorQueryItem }>(`/mentorship/queries/${queryId}/reply`, payload)
      .then((r) => r.data),

  recordFeedback: (
    hackathonId: string,
    teamId: string,
    payload: {
      roundId?: string;
      roundNumber?: number;
      category?: "observation" | "concern" | "architecture" | "suggestion" | "general";
      strengthsObserved?: string[];
      technicalSuggestions?: string[];
      improvementRecommendations?: string[];
      concernsRaised?: string[];
      architectureSuggestions?: string;
      technologyRecommendations?: string[];
      followUpActions?: Array<{ actionText: string; addressed?: boolean } | string>;
      overallGuidanceNote?: string;
      isSharedWithTeam?: boolean;
      attachmentIds?: string[];
      attachments?: any[];
    }
  ) =>
    apiClient
      .post<{ success: boolean; feedback: MentorFeedbackItem }>(
        `/mentorship/${hackathonId}/teams/${teamId}/feedback`,
        payload
      )
      .then((r) => r.data),

  uploadMentorAttachment: (
    hackathonId: string,
    teamId: string,
    file: File,
    opts?: { roundId?: string; roundNumber?: number; feedbackId?: string }
  ) => {
    const formData = new FormData();
    formData.append("file", file);
    if (opts?.roundId) formData.append("roundId", opts.roundId);
    if (opts?.roundNumber) formData.append("roundNumber", String(opts.roundNumber));
    if (opts?.feedbackId) formData.append("feedbackId", opts.feedbackId);
    return apiClient
      .post<{ success: boolean; attachment: any; internalAttachment?: any }>(
        `/mentorship/${hackathonId}/teams/${teamId}/feedback/upload`,
        formData,
        { headers: { "Content-Type": "multipart/form-data" } }
      )
      .then((r) => r.data);
  },

  downloadMentorAttachmentBlob: (feedbackId: string, attachmentId: string) =>
    apiClient
      .get<Blob>(`/mentorship/attachments/${feedbackId}/${attachmentId}`, { responseType: "blob" })
      .then((r) => r.data),

  getStudentDashboard: (hackathonId: string) =>
    apiClient
      .get<{
        success: boolean;
        teamId: string;
        teamName: string;
        assignedMentor: {
          mentorId: string;
          name: string;
          email: string;
          availabilityStatus: string;
          expertise: string[];
        } | null;
        sessions: MentorshipSessionItem[];
        queries: MentorQueryItem[];
        feedbacks: MentorFeedbackItem[];
        nonScoringNotice: string;
      }>(`/mentorship/${hackathonId}/student/dashboard`)
      .then((r) => r.data),

  submitStudentQuery: (hackathonId: string, payload: { subject: string; question: string }) =>
    apiClient
      .post<{ success: boolean; query: MentorQueryItem }>(`/mentorship/${hackathonId}/student/queries`, payload)
      .then((r) => r.data),

  updateFollowUpAction: (feedbackId: string, actionId: string, payload: { addressed?: boolean; teamNote?: string }) =>
    apiClient
      .patch<{ success: boolean; feedback: MentorFeedbackItem }>(
        `/mentorship/feedback/${feedbackId}/actions/${actionId}`,
        payload
      )
      .then((r) => r.data),

  smartAllocate: (
    hackathonId: string,
    payload?: {
      preview?: boolean;
      regenerate?: boolean;
      roundId?: string;
      defaultCapacity?: number;
      mentorIds?: string[];
    }
  ) =>
    apiClient
      .post<{
        success: boolean;
        previewOnly: boolean;
        roundId?: string;
        preservedCount?: number;
        assignedCount?: number;
        proposals: Array<{
          teamId: string;
          teamName: string;
          teamDomain?: string;
          mentorId: string;
          mentorName: string;
          mentorEmail?: string;
          matchScore?: number;
          matchReason?: string;
        }>;
        skippedTeams: Array<{ teamId: string; teamName: string; reason: string }>;
      }>(`/mentorship/${hackathonId}/organizer/smart-allocate`, payload || {})
      .then((r) => r.data),
};
