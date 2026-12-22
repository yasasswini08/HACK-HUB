// =============================================
//   HackHub AI — Code Execution Hooks
// =============================================
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  startExecution,
  getExecutionStatus,
  getExecutionLogs,
  getExecutionReport,
  cancelExecution,
  retryExecution,
  listSubmissionExecutions,
  createExecutionPreviewSession,
  stopExecutionPreviewSession,
  type StartExecutionPayload,
} from "@/api/executions";
import type { ExecutionStatus } from "@/types";

const ACTIVE_STATUSES: ExecutionStatus[] = [
  "QUEUED",
  "PREPARING",
  "CLONING_SOURCE",
  "VALIDATING_SOURCE",
  "DETECTING_RUNTIME",
  "INSTALLING_DEPENDENCIES",
  "BUILDING",
  "RUNNING_TESTS",
  "STARTING_APPLICATION",
  "CAPTURING_EVIDENCE",
  "ANALYZING_RESULTS",
];

export function useSubmissionExecutions(submissionId: string | undefined) {
  return useQuery({
    queryKey: ["executions", "submission", submissionId],
    queryFn: () => listSubmissionExecutions(submissionId as string),
    enabled: !!submissionId,
    refetchInterval: (query) => {
      const execs = query.state?.data?.executions || [];
      const hasActive = execs.some((e) => ACTIVE_STATUSES.includes(e.status));
      return hasActive ? 2500 : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useExecutionStatus(executionId: string | null | undefined) {
  return useQuery({
    queryKey: ["executions", "status", executionId],
    queryFn: () => getExecutionStatus(executionId as string),
    enabled: !!executionId,
    refetchInterval: (query) => {
      const status = query.state?.data?.execution?.status;
      return status && ACTIVE_STATUSES.includes(status) ? 2000 : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useExecutionLogs(
  executionId: string | null | undefined,
  cursor: number = 0,
  isActive: boolean = false
) {
  return useQuery({
    queryKey: ["executions", "logs", executionId, cursor],
    queryFn: () => getExecutionLogs(executionId as string, cursor),
    enabled: !!executionId,
    refetchInterval: isActive ? 1500 : false,
    refetchIntervalInBackground: false,
  });
}

export function useExecutionReport(executionId: string | null | undefined) {
  return useQuery({
    queryKey: ["executions", "report", executionId],
    queryFn: () => getExecutionReport(executionId as string),
    enabled: !!executionId,
  });
}

export function useStartExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      submissionId,
      payload,
    }: {
      submissionId: string;
      payload?: StartExecutionPayload;
    }) => startExecution(submissionId, payload),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ["executions", "submission", variables.submissionId] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
    },
  });
}

export function useCancelExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => cancelExecution(executionId),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["executions"] });
    },
  });
}

export function useRetryExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => retryExecution(executionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["executions"] });
    },
  });
}

export function useStartPreviewSession() {
  return useMutation({
    mutationFn: (executionId: string) => createExecutionPreviewSession(executionId),
  });
}

export function useStopPreviewSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => stopExecutionPreviewSession(executionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["executions"] });
    },
  });
}
