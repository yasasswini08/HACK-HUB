import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hackathonsApi, type CreateHackathonPayload, type UpdateHackathonPayload } from "@/api/hackathons";
import type { HackathonStatus, SubmissionPortalStatus, LifecycleStage } from "@/types";

export const hackathonKeys = {
  all: ["hackathons"] as const,
  detail: (id: string) => ["hackathons", id] as const,
  assigned: ["hackathons", "assigned"] as const,
};

export function useHackathons() {
  return useQuery({
    queryKey: hackathonKeys.all,
    queryFn: () => hackathonsApi.getAll(),
    staleTime: 30_000,
  });
}

export function useHackathon(id: string | undefined) {
  return useQuery({
    queryKey: hackathonKeys.detail(id ?? ""),
    queryFn: () => hackathonsApi.getById(id as string),
    enabled: !!id,
    staleTime: 10_000,
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
}

export function useAssignedHackathons() {
  return useQuery({
    queryKey: hackathonKeys.assigned,
    queryFn: () => hackathonsApi.getAssigned(),
    staleTime: 30_000,
  });
}

// ---------------------------------------------
// useHackathonTimer — server-authoritative countdown
// data (spec Part G). Polls periodically since the
// underlying phase (scheduled/open/live/ended) can
// change without the user doing anything.
// ---------------------------------------------
export function useHackathonTimer(id: string | undefined) {
  return useQuery({
    queryKey: ["hackathons", id, "timer"],
    queryFn: () => hackathonsApi.getTimer(id as string),
    enabled: !!id,
    staleTime: 15_000,
    refetchInterval: 30_000, // re-sync with the server every 30s to correct drift
    refetchIntervalInBackground: false,
  });
}

// ---------------------------------------------
// Lifecycle (Phase 5)
// ---------------------------------------------
export function useTransitionLifecycle(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      targetStage,
      reason,
      allowEarlyStart,
    }: {
      targetStage: LifecycleStage;
      reason?: string;
      allowEarlyStart?: boolean;
    }) => hackathonsApi.transitionLifecycle(id, targetStage, reason, allowEarlyStart),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "lifecycle-history"] });
      qc.invalidateQueries({ queryKey: ["allocation", id] });
      qc.invalidateQueries({ queryKey: ["teams", id] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", id] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", id] });
      qc.invalidateQueries({ queryKey: ["student-workspace", id] });
    },
    onError: () => {
      // Invalidate queries to sync authoritative server state on any rejection (Case D)
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: ["allocation", id] });
      qc.invalidateQueries({ queryKey: ["teams", id] });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "timer"] });
    },
  });
}

export function useLifecycleHistory(id: string | undefined) {
  return useQuery({
    queryKey: ["hackathons", id, "lifecycle-history"],
    queryFn: () => hackathonsApi.getLifecycleHistory(id as string),
    enabled: !!id,
  });
}

export function useCreateHackathon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateHackathonPayload) => hackathonsApi.create(data),
    onSuccess: () => qc.invalidateQueries({ queryKey: hackathonKeys.all }),
  });
}

export function useUpdateHackathonStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: HackathonStatus) => hackathonsApi.updateStatus(id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: hackathonKeys.all });
    },
  });
}

export function useUpdateRegistrationStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: "open" | "closed") => hackathonsApi.updateRegistrationStatus(id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", id] });
      qc.invalidateQueries({ queryKey: ["student-workspace", id] });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "timer"] });
    },
  });
}

export function useUpdateSubmissionStatus(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (status: SubmissionPortalStatus) => hackathonsApi.updateSubmissionStatus(id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: hackathonKeys.all });
      qc.invalidateQueries({ queryKey: ["reviewRounds", id] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", id] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", id] });
      qc.invalidateQueries({ queryKey: ["student-workspace", id] });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "timer"] });
    },
  });
}

export function useAssignJudges(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (judgeIds: string[]) => hackathonsApi.assignJudges(id, judgeIds),
    onSuccess: () => qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) }),
  });
}

export function useUpdateHackathon(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateHackathonPayload) => hackathonsApi.update(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hackathonKeys.detail(id) });
      qc.invalidateQueries({ queryKey: hackathonKeys.all });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "lifecycle-history"] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", id] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", "current", id] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", id] });
      qc.invalidateQueries({ queryKey: ["lifecycleStages", id] });
      qc.invalidateQueries({ queryKey: ["student-workspace", id] });
      qc.invalidateQueries({ queryKey: ["hackathons", id, "timer"] });
      qc.invalidateQueries({ queryKey: ["evaluationCenter"] });
    },
  });
}
