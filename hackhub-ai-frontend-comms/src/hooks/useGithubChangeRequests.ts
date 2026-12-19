import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  githubChangeRequestsApi,
  type CreateChangeRequestPayload,
  type ReviewChangeRequestPayload,
} from "@/api/githubChangeRequests";

export function useMyGithubChangeRequests(enabled = true) {
  return useQuery({
    queryKey: ["my-github-change-requests"],
    queryFn: () => githubChangeRequestsApi.getMy(),
    enabled,
  });
}

export function useCreateGithubChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateChangeRequestPayload) => githubChangeRequestsApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-github-change-requests"] });
    },
  });
}

export function useCancelGithubChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => githubChangeRequestsApi.cancel(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["my-github-change-requests"] });
    },
  });
}

export function useOrganizerGithubChangeRequests(params?: {
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}) {
  return useQuery({
    queryKey: ["organizer-github-change-requests", params],
    queryFn: () => githubChangeRequestsApi.getOrganizer(params),
  });
}

export function useReviewGithubChangeRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ReviewChangeRequestPayload }) =>
      githubChangeRequestsApi.review(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["organizer-github-change-requests"] });
    },
  });
}
