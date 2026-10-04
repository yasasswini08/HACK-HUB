import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { reviewRoundsApi, type CreateReviewRoundPayload } from "@/api/reviewRounds";
import { hackathonKeys } from "./useHackathons";

export function useReviewRounds(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", hackathonId],
    queryFn: () => reviewRoundsApi.getAll(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useCurrentReviewRound(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["reviewRounds", "current", hackathonId],
    queryFn: () => reviewRoundsApi.getCurrent(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useCreateReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateReviewRoundPayload) => reviewRoundsApi.create(hackathonId, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] }),
  });
}

export function useActivateReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.activate(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useCompleteReviewRound(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundId: string) => reviewRoundsApi.complete(hackathonId, roundId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", hackathonId] });
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(hackathonId) });
    },
  });
}

export function useUpdateRoundSubmissionStatus(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ roundId, status }: { roundId: string; status: "open" | "closed" }) =>
      reviewRoundsApi.updateRoundSubmissionStatus(hackathonId, roundId, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons"] });
    },
  });
}
