// =============================================
//   HackHub AI — Code Execution API Client
// =============================================
import { apiClient } from "./client";
import type {
  ExecutionJob,
  ExecutionLogEntry,
  ExecutionStatus,
} from "@/types";

export interface StartExecutionPayload {
  roundNumber?: number;
  files?: Array<{ path: string; content: string }>;
}

export interface ExecutionLogsResponse {
  jobId: string;
  status: ExecutionStatus;
  progressStage: string;
  progressPercent: number;
  logs: ExecutionLogEntry[];
  nextCursor: number | null;
  totalLogs: number;
}

export interface ExecutionReportResponse {
  success: boolean;
  report: ExecutionJob;
}

/**
 * Initiates an isolated code execution job for a submission.
 */
export async function startExecution(
  submissionId: string,
  payload: StartExecutionPayload = {}
): Promise<{ success: boolean; jobId: string; status: ExecutionStatus; execution: ExecutionJob }> {
  const { data } = await apiClient.post(
    `/judge/submissions/${submissionId}/executions`,
    payload
  );
  return data;
}

/**
 * Retrieves the current status, stage, and progress of an execution job.
 */
export async function getExecutionStatus(
  executionId: string
): Promise<{ success: boolean; execution: ExecutionJob }> {
  const { data } = await apiClient.get(`/judge/executions/${executionId}`);
  return data;
}

/**
 * Retrieves paginated, sanitized logs for an execution job.
 */
export async function getExecutionLogs(
  executionId: string,
  cursor: number = 0,
  limit: number = 300
): Promise<ExecutionLogsResponse> {
  const { data } = await apiClient.get(`/judge/executions/${executionId}/logs`, {
    params: { cursor, limit },
  });
  return data;
}

/**
 * Retrieves the full verified execution report with evidence and advisory AI analysis.
 */
export async function getExecutionReport(
  executionId: string
): Promise<ExecutionReportResponse> {
  const { data } = await apiClient.get(`/judge/executions/${executionId}/report`);
  return data;
}

/**
 * Cancels an actively running execution job.
 */
export async function cancelExecution(
  executionId: string
): Promise<{ success: boolean; message: string; job: ExecutionJob }> {
  const { data } = await apiClient.post(`/judge/executions/${executionId}/cancel`);
  return data;
}

/**
 * Retries execution in a fresh disposable sandbox.
 */
export async function retryExecution(
  executionId: string
): Promise<{ success: boolean; message: string; jobId: string; status: ExecutionStatus; execution: ExecutionJob }> {
  const { data } = await apiClient.post(`/judge/executions/${executionId}/retry`);
  return data;
}

export interface PreviewSessionResponse {
  success: boolean;
  active: boolean;
  jobId?: string;
  previewUrl?: string;
  apiPreviewUrl?: string;
  expiresAt?: string | null;
  previewRouting?: {
    primaryPort?: number | null;
    backendPort?: number | null;
    apiPrefixes?: string[];
    websocketSupported?: boolean;
    websocketLimitation?: string;
  } | null;
  reason?: string;
}

/**
 * Lists execution history for a submission.
 */
export async function listSubmissionExecutions(
  submissionId: string
): Promise<{ success: boolean; executions: ExecutionJob[] }> {
  const { data } = await apiClient.get(
    `/judge/submissions/${submissionId}/executions`
  );
  return data;
}

/**
 * Requests an authenticated, time-limited live preview session URL for a running sandbox job.
 */
export async function createExecutionPreviewSession(
  executionId: string
): Promise<PreviewSessionResponse> {
  const { data } = await apiClient.post(`/judge/executions/${executionId}/preview/session`);
  return data;
}

/**
 * Stops an active live preview session and destroys its sandbox container immediately.
 */
export async function stopExecutionPreviewSession(
  executionId: string
): Promise<{ success: boolean; stopped: boolean; active: boolean }> {
  const { data } = await apiClient.post(`/judge/executions/${executionId}/preview/stop`);
  return data;
}

export function resolveFullPreviewUrl(previewPath?: string | null): string {
  if (!previewPath) return "";
  if (/^https?:\/\//i.test(previewPath)) return previewPath;
  const base = String(apiClient.defaults.baseURL || "").replace(/\/+$/, "");
  let suffix = previewPath.startsWith("/") ? previewPath : `/${previewPath}`;
  if (base.endsWith("/api") && suffix.startsWith("/api/")) {
    suffix = suffix.slice(4);
  }
  return `${base}${suffix}`;
}

/**
 * Own-team Student Round 2 sandbox execution & live preview endpoints (/api/submissions/executions/*)
 */
export async function startStudentExecution(
  submissionId: string,
  payload: StartExecutionPayload = {}
): Promise<{ success: boolean; jobId: string; status: ExecutionStatus; execution: ExecutionJob }> {
  const { data } = await apiClient.post(
    `/submissions/executions/start/${submissionId}`,
    payload
  );
  return data;
}

export async function listStudentSubmissionExecutions(
  submissionId: string
): Promise<{ success: boolean; executions: ExecutionJob[] }> {
  const { data } = await apiClient.get(
    `/submissions/executions/submission/${submissionId}`
  );
  return data;
}

export async function getStudentExecutionStatus(
  executionId: string
): Promise<{ success: boolean; execution: ExecutionJob }> {
  const { data } = await apiClient.get(`/submissions/executions/${executionId}`);
  return data;
}

export async function getStudentExecutionLogs(
  executionId: string,
  cursor: number = 0,
  limit: number = 300
): Promise<ExecutionLogsResponse> {
  const { data } = await apiClient.get(`/submissions/executions/${executionId}/logs`, {
    params: { cursor, limit },
  });
  return data;
}

export async function cancelStudentExecution(
  executionId: string
): Promise<{ success: boolean; message: string; job: ExecutionJob }> {
  const { data } = await apiClient.post(`/submissions/executions/${executionId}/cancel`);
  return data;
}

export async function retryStudentExecution(
  executionId: string
): Promise<{ success: boolean; message: string; jobId: string; status: ExecutionStatus; execution: ExecutionJob }> {
  const { data } = await apiClient.post(`/submissions/executions/${executionId}/retry`);
  return data;
}

export async function createStudentPreviewSession(
  executionId: string
): Promise<PreviewSessionResponse> {
  const { data } = await apiClient.post(`/submissions/executions/${executionId}/preview/session`);
  return data;
}

export interface ExecutionWorkerHealthResponse {
  success: boolean;
  worker: {
    ok: boolean;
    configured: boolean;
    reachable: boolean;
    isolated: boolean;
    canExecuteUntrustedCode: boolean;
    mode: string;
    version?: string;
    url?: string;
    latencyMs: number;
    capacity?: {
      runningJobs: number;
      maxConcurrentJobs: number;
      activePreviews: number;
      reservedContainerMemoryMb: number;
      maxContainerMemoryMb: number;
    };
    errorCode?: string;
    error?: string;
  };
}

/**
 * Checks isolated execution worker connectivity and sandbox verification status.
 */
export async function getExecutionWorkerHealth(): Promise<ExecutionWorkerHealthResponse> {
  const { data } = await apiClient.get(`/judge/executions/worker/health`);
  return data;
}

export interface WorkerPoolsSummaryResponse {
  success: boolean;
  pools: Record<
    string,
    {
      poolType: string;
      totalWorkers: number;
      healthyWorkers: number;
      availableSlots: number;
      maxFreeMemoryMb: number;
      maxAvailableDiskMb: number;
      systemLibraries: string[];
      gpuAvailable: boolean;
    }
  >;
  totalRegisteredWorkers: number;
  totalHealthyWorkers: number;
  activeReservations: number;
}

export async function getWorkerPoolsStatus(): Promise<WorkerPoolsSummaryResponse> {
  const { data } = await apiClient.get(`/judge/executions/pools`);
  return data;
}

export async function stopStudentPreviewSession(
  executionId: string
): Promise<{ success: boolean; stopped: boolean; active: boolean }> {
  const { data } = await apiClient.post(`/submissions/executions/${executionId}/preview/stop`);
  return data;
}
