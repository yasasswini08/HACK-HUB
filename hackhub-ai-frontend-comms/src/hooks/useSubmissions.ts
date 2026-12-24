import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { submissionsApi, type SubmissionDraftPayload } from "@/api/submissions";
import type { SupportingDocCategory } from "@/types";

export function useMySubmission(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", "my", hackathonId],
    queryFn: () => submissionsApi.getMy(hackathonId as string),
    enabled: !!hackathonId,
  });
}

function invalidateAllSubmissionQueries(qc: ReturnType<typeof useQueryClient>, hackathonId: string) {
  qc.invalidateQueries({ queryKey: ["submissions", "my", hackathonId] });
  qc.invalidateQueries({ queryKey: ["submissions", hackathonId] });
  qc.invalidateQueries({ queryKey: ["student-workspace", hackathonId] });
  qc.invalidateQueries({ queryKey: ["reviewRounds", hackathonId] });
  qc.invalidateQueries({ queryKey: ["submissions", "access", hackathonId] });
  qc.invalidateQueries({ queryKey: ["submissions", "approvals", hackathonId] });
}

export function useSaveDraft(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: SubmissionDraftPayload) => submissionsApi.saveDraft(hackathonId, data),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useSubmitProject(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (
      data?:
        | {
            roundNumber?: number;
            roundId?: string;
            title?: string;
            description?: string;
            githubLink?: string;
            branch?: string;
            commitSha?: string;
            demoLink?: string;
            setupInstructions?: string;
            envDocs?: string;
            techStack?: string[] | string;
          }
        | void
    ) => submissionsApi.submit(hackathonId, data || undefined),
    onSettled: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useUploadPresentation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      file: File;
      roundNumber?: number;
      roundId?: string;
      title?: string;
      onProgress?: (pct: number) => void;
    }) =>
      submissionsApi.uploadPresentation(hackathonId, vars.file, {
        roundNumber: vars.roundNumber,
        roundId: vars.roundId,
        title: vars.title,
        onProgress: vars.onProgress,
      }),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useRemovePresentation(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundNumber: number = 1) => submissionsApi.removePresentation(hackathonId, roundNumber),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useUploadSupportingDoc(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: {
      file: File;
      roundNumber?: number;
      roundId?: string;
      category?: SupportingDocCategory;
      title?: string;
      onProgress?: (pct: number) => void;
    }) =>
      submissionsApi.uploadSupportingDoc(hackathonId, vars.file, {
        roundNumber: vars.roundNumber,
        roundId: vars.roundId,
        category: vars.category,
        title: vars.title,
        onProgress: vars.onProgress,
      }),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useRemoveSupportingDoc(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fileId, roundNumber = 1 }: { fileId: string; roundNumber?: number }) =>
      submissionsApi.removeSupportingDoc(hackathonId, fileId, roundNumber),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useSubmissionAccessRoster(hackathonId: string | undefined, roundNumber = 1) {
  return useQuery({
    queryKey: ["submissions", "access", hackathonId, roundNumber],
    queryFn: () => submissionsApi.getAccessRoster(hackathonId!, roundNumber),
    enabled: !!hackathonId,
  });
}

export function useGrantSubmissionAccess(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      memberId,
      roundNumber = 1,
      permissionScope,
    }: {
      memberId: string;
      roundNumber?: number;
      permissionScope?: "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND";
    }) => submissionsApi.grantAccess(hackathonId, memberId, roundNumber, permissionScope),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useRevokeSubmissionAccess(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      memberId,
      roundNumber = 1,
      reason,
    }: {
      memberId: string;
      roundNumber?: number;
      reason?: string;
    }) => submissionsApi.revokeAccess(hackathonId, memberId, roundNumber, reason),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useSubmissionApprovals(hackathonId: string | undefined, roundNumber = 1) {
  return useQuery({
    queryKey: ["submissions", "approvals", hackathonId, roundNumber],
    queryFn: () => submissionsApi.getApprovalRequests(hackathonId!, roundNumber),
    enabled: !!hackathonId,
  });
}

export function useRequestSubmissionApproval(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (roundNumber: number = 1) => submissionsApi.requestApproval(hackathonId, roundNumber),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useApproveSubmissionRequest(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (requestId: string) => submissionsApi.approveRequest(hackathonId, requestId),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useRejectSubmissionRequest(hackathonId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ requestId, reason }: { requestId: string; reason: string }) =>
      submissionsApi.rejectRequest(hackathonId, requestId, reason),
    onSuccess: () => invalidateAllSubmissionQueries(qc, hackathonId),
  });
}

export function useTeamSubmission(hackathonId: string | undefined, teamId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", hackathonId, "team", teamId],
    queryFn: () => submissionsApi.getTeam(hackathonId!, teamId!),
    enabled: !!hackathonId && !!teamId,
  });
}

export function useHackathonSubmissions(hackathonId: string | undefined) {
  return useQuery({
    queryKey: ["submissions", hackathonId],
    queryFn: () => submissionsApi.getAll(hackathonId!),
    enabled: !!hackathonId,
  });
}
