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
    mutationFn: (allocationId: string) => allocationsApi.confirm(hackathonId, allocationId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: allocationKey(hackathonId) });
      qc.invalidateQueries({ queryKey: ["teams", hackathonId] });
    },
  });
}
