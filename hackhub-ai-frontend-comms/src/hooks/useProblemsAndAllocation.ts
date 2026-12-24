// =============================================
// HackHub AI — Problem Bank + Allocation Hooks
// =============================================
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { problemsApi, type ProblemInput } from "@/api/problems";
import { allocationsApi } from "@/api/allocations";

const problemsKey = (hackathonId: string) => ["problems", hackathonId];
const myProblemsKey = ["problems", "mine"];
const allocationKey = (hackathonId: string) => ["allocation", hackathonId];

export function useHackathonProblems(hackathonId: string | undefined, includeDisabled = false) {
  return useQuery({
    queryKey: [...problemsKey(hackathonId as string), includeDisabled],
    queryFn: () => problemsApi.listForHackathon(hackathonId as string, includeDisabled),
    enabled: !!hackathonId,
  });
}

export function useMyProblems() {
  return useQuery({ queryKey: myProblemsKey, queryFn: () => problemsApi.listMine() });
}

export function useCreateProblem(hackathonId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ProblemInput) => problemsApi.create(payload),
    onSuccess: () => {
      if (hackathonId) qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: myProblemsKey });
    },
  });
}

export function useUpdateProblem(hackathonId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, updates }: { id: string; updates: Partial<ProblemInput> }) => problemsApi.update(id, updates),
    onSuccess: () => {
      if (hackathonId) qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: myProblemsKey });
    },
  });
}

export function useSetProblemStatus(hackathonId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: "active" | "disabled" }) => problemsApi.setStatus(id, status),
    onSuccess: () => {
      if (hackathonId) qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: myProblemsKey });
    },
  });
}

export function useDeleteProblem(hackathonId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => problemsApi.delete(id),
    onSuccess: () => {
      if (hackathonId) qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: myProblemsKey });
    },
  });
}

export function useAssociateProblem(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (problemId: string) => problemsApi.associate(problemId, hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: problemsKey(hackathonId) }),
  });
}

export function useDisassociateProblem(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (problemId: string) => problemsApi.disassociate(problemId, hackathonId),
    onSuccess: () => qc.invalidateQueries({ queryKey: problemsKey(hackathonId) }),
  });
}

// ---------------------------------------------
// Allocation
// ---------------------------------------------
export function useActiveAllocation(hackathonId: string | undefined) {
  return useQuery({
    queryKey: allocationKey(hackathonId as string),
    queryFn: () => allocationsApi.getActive(hackathonId as string),
    enabled: !!hackathonId,
  });
}

export function useGenerateAllocationPreview(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (strategy?: string) => allocationsApi.preview(hackathonId, strategy),
    onSuccess: () => qc.invalidateQueries({ queryKey: allocationKey(hackathonId) }),
  });
}

export function useConfirmAllocation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ allocationId, previewToken }: { allocationId: string; previewToken?: string }) =>
      allocationsApi.confirm(hackathonId, allocationId, previewToken ? { previewToken } : undefined),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: allocationKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["teams", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId] });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId, "timer"] });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
      qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
    },
  });
}

export function useReassignProblemAllocation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { teamId: string; problemId: string; reason?: string }) =>
      allocationsApi.reassign(hackathonId, payload),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: allocationKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["teams", hackathonId] });
      qc.invalidateQueries({ queryKey: ["teams", "hackathon", hackathonId] });
      qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["lifecycleTimeline", hackathonId] });
      qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
    },
  });
}

// ---------------------------------------------
// Platform-wide Problem Statement Library Hooks
// ---------------------------------------------
export function useProblemLibrary(params?: import("@/api/problems").LibraryQueryParams) {
  return useQuery({
    queryKey: ["problem-library", params],
    queryFn: () => problemsApi.listLibrary(params),
  });
}

export function useLibraryProblemDetail(problemId?: string) {
  return useQuery({
    queryKey: ["problem-library-detail", problemId],
    queryFn: () => problemsApi.getLibraryProblem(problemId as string),
    enabled: !!problemId,
  });
}

export function useAddLibraryProblemToHackathon(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (problemId: string) => problemsApi.addToHackathonFromLibrary(problemId, hackathonId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["hackathons", hackathonId] });
    },
  });
}

export function useCreateCustomProblem(hackathonId?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ProblemInput) => problemsApi.createCustom(payload),
    onSuccess: () => {
      if (hackathonId) qc.invalidateQueries({ queryKey: problemsKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["problem-library"] });
      qc.invalidateQueries({ queryKey: myProblemsKey });
    },
  });
}
