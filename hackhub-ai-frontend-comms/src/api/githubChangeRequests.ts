import apiClient from "./client";
import type { GithubChangeRequest } from "@/types";

export interface CreateChangeRequestPayload {
  proposedTicket: string;
  reason: string;
}

export interface ReviewChangeRequestPayload {
  decision: "approve" | "reject";
  reason?: string;
}

export const githubChangeRequestsApi = {
  create: (data: CreateChangeRequestPayload) =>
    apiClient
      .post<{ success: boolean; message: string; request: GithubChangeRequest }>(
        "/github-change-requests",
        data
      )
      .then((r) => r.data),

  getMy: () =>
    apiClient
      .get<{ success: boolean; requests: GithubChangeRequest[] }>(
        "/github-change-requests/my"
      )
      .then((r) => r.data),

  cancel: (id: string) =>
    apiClient
      .delete<{ success: boolean; message: string; request: GithubChangeRequest }>(
        `/github-change-requests/${id}/cancel`
      )
      .then((r) => r.data),

  getOrganizer: (params?: { status?: string; search?: string; page?: number; limit?: number }) =>
    apiClient
      .get<{
        success: boolean;
        requests: GithubChangeRequest[];
        counts: {
          pending: number;
          approved: number;
          rejected: number;
          cancelled: number;
          total: number;
        };
      }>("/github-change-requests/organizer", { params })
      .then((r) => r.data),

  review: (id: string, data: ReviewChangeRequestPayload) =>
    apiClient
      .patch<{ success: boolean; message: string; request: GithubChangeRequest }>(
        `/github-change-requests/${id}/review`,
        data
      )
      .then((r) => r.data),
};
