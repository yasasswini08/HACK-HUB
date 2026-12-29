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
  startStudentExecution,
  listStudentSubmissionExecutions,
  getStudentExecutionStatus,
  getStudentExecutionLogs,
  cancelStudentExecution,
  retryStudentExecution,
  createStudentPreviewSession,
  stopStudentPreviewSession,
  getWorkerPoolsStatus,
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

// Own-team Student Round 2 sandbox execution & live preview hooks
export function useStudentSubmissionExecutions(submissionId: string | undefined) {
  return useQuery({
    queryKey: ["executions", "student", "submission", submissionId],
    queryFn: () => listStudentSubmissionExecutions(submissionId as string),
    enabled: !!submissionId,
    refetchInterval: (query) => {
      const execs = query.state?.data?.executions || [];
      const hasActive = execs.some((e) => ACTIVE_STATUSES.includes(e.status));
      return hasActive ? 2500 : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useStudentExecutionStatus(executionId: string | null | undefined) {
  return useQuery({
    queryKey: ["executions", "student", "status", executionId],
    queryFn: () => getStudentExecutionStatus(executionId as string),
    enabled: !!executionId,
    refetchInterval: (query) => {
      const status = query.state?.data?.execution?.status;
      return status && ACTIVE_STATUSES.includes(status) ? 2000 : false;
    },
    refetchIntervalInBackground: false,
  });
}

export function useStudentExecutionLogs(
  executionId: string | null | undefined,
  cursor: number = 0,
  isActive: boolean = false
) {
  return useQuery({
    queryKey: ["executions", "student", "logs", executionId, cursor],
    queryFn: () => getStudentExecutionLogs(executionId as string, cursor),
    enabled: !!executionId,
    refetchInterval: isActive ? 1500 : false,
    refetchIntervalInBackground: false,
  });
}

export function useStartStudentExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      submissionId,
      payload,
    }: {
      submissionId: string;
      payload?: StartExecutionPayload;
    }) => startStudentExecution(submissionId, payload),
    onSuccess: (_, variables) => {
      qc.invalidateQueries({ queryKey: ["executions", "student", "submission", variables.submissionId] });
      qc.invalidateQueries({ queryKey: ["submissions"] });
    },
  });
}

export function useCancelStudentExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => cancelStudentExecution(executionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["executions", "student"] });
    },
  });
}

export function useRetryStudentExecution() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => retryStudentExecution(executionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["executions", "student"] });
    },
  });
}

export function useStartStudentPreviewSession() {
  return useMutation({
    mutationFn: (executionId: string) => createStudentPreviewSession(executionId),
  });
}

export function useStopStudentPreviewSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (executionId: string) => stopStudentPreviewSession(executionId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["executions", "student"] });
    },
  });
}

export function useWorkerPoolsStatus(enabled: boolean = true) {
  return useQuery({
    queryKey: ["executions", "pools"],
    queryFn: () => getWorkerPoolsStatus(),
    enabled,
    staleTime: 20000,
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });
}
