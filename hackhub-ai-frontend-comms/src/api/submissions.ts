import apiClient from "./client";
import type { Submission, SubmissionAttachment } from "@/types";

export interface SubmissionDraftPayload {
  title?: string;
  description?: string;
  githubLink?: string;
  demoLink?: string;
  presentationLink?: string;
  videoLink?: string;
  problemStatementText?: string;
  proposedSolution?: string;
  coreInnovation?: string;
  pitchDeckUrl?: string;
  ideaDocumentUrl?: string;
  architectureDocumentUrl?: string;
  implementationApproach?: string;
  techStack?: string[] | string;
  modelDetails?: string;
  attachments?: SubmissionAttachment[];
  roundNumber?: number;
  roundId?: string;
}

export const submissionsApi = {
  // PUT /api/submissions/draft/:hackathonId — create or update draft
  saveDraft: (hackathonId: string, data: SubmissionDraftPayload) =>
    apiClient
      .put<{ success: boolean; message: string; action: string; version: number; status: string; submission: Submission }>(
        `/submissions/draft/${hackathonId}`,
        data
      )
      .then((r) => r.data),

  // POST /api/submissions/submit/:hackathonId — lock in final submission
  submit: (hackathonId: string, data?: { roundNumber?: number; roundId?: string }) =>
    apiClient
      .post<{ success: boolean; message: string; status: string; version: number; submittedAt: string; submission: Submission }>(
        `/submissions/submit/${hackathonId}`,
        data || {}
      )
      .then((r) => r.data),

  // GET /api/submissions/my/:hackathonId — view own team submission
  getMy: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; submission: Submission | null }>(`/submissions/my/${hackathonId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId/team/:teamId — view specific team submission
  getTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; submission: Submission | null }>(`/submissions/${hackathonId}/team/${teamId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId — view all hackathon submissions
  getAll: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; submissions: Submission[] }>(`/submissions/${hackathonId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId/history/:teamId — view submission version history
  getHistory: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; count: number; history: import("@/types").SubmissionVersion[] }>(
        `/submissions/${hackathonId}/history/${teamId}`
      )
      .then((r) => r.data),
};
