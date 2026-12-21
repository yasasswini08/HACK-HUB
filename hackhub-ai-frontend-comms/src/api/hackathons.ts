import apiClient from "./client";
import type {
  Hackathon,
  HackathonStatus,
  RegistrationPortalStatus,
  SubmissionPortalStatus,
  HackathonTimer,
  LifecycleEvent,
  LifecycleStage,
  PaymentConfig,
  AllocationStrategy,
  ProblemEvaluationStrategy,
} from "@/types";

export interface CreateHackathonPayload {
  title: string;
  description?: string;
  rules?: string[];
  minTeamSize?: number;
  maxTeamSize?: number;
  maxRegistrations: number;
  registrationStartAt: string;
  registrationDeadline: string;
  submissionDeadline?: string | null;
  hackathonStart?: string | null;
  hackathonEnd?: string | null;
  numberOfRounds?: number;
  registrationFee?: number;
  paymentConfig?: Partial<PaymentConfig>;
  teamFormationModes?: ("existing_team" | "individual_ai")[];
  problemAllocationStrategy?: AllocationStrategy;
  problemEvaluationStrategy?: ProblemEvaluationStrategy;
  timezone?: string;
  hackathonType?: "full_stack" | "frontend" | "model" | "other";
  deliveryMode?: "online" | "offline" | "hybrid";
  evaluationStrategy?: "manual" | "ai_assisted" | "hybrid";
  submissionConfig?: {
    maxTitleLength?: number;
    maxFileSizeMb?: number;
    allowedFileTypes?: ("ppt" | "pptx" | "pdf")[];
    maxSupportingFiles?: number;
    maxSupportingFileSizeMb?: number;
  };
  venue?: string;
  physicalEventDetails?: {
    venueName?: string;
    address?: string;
    city?: string;
    instructions?: string;
  };
  roundModes?: Record<number, "online" | "offline">;
}

export interface UpdateHackathonPayload extends Partial<CreateHackathonPayload> {
  problemStatement?: string;
  timezone?: string;
  // Required whenever a schedule field (registrationStartAt,
  // registrationDeadline, hackathonStart, hackathonEnd) is
  // being changed — the backend logs it to the lifecycle
  // audit trail (spec Part F).
  reason?: string;
}

export const hackathonsApi = {
  getAll: () =>
    apiClient
      .get<{ success: boolean; count: number; serverTime: string; hackathons: Hackathon[] }>("/hackathons")
      .then((r) => r.data),

  getById: (id: string) =>
    apiClient
      .get<{ success: boolean; serverTime: string; hackathon: Hackathon }>(`/hackathons/${id}`)
      .then((r) => r.data),

  create: (data: CreateHackathonPayload) =>
    apiClient
      .post<{ success: boolean; message: string; hackathon: Hackathon }>("/hackathons", data)
      .then((r) => r.data),

  update: (id: string, data: UpdateHackathonPayload) =>
    apiClient
      .put<{ success: boolean; message: string; hackathon: Hackathon }>(`/hackathons/${id}`, data)
      .then((r) => r.data),

  remove: (id: string) =>
    apiClient.delete<{ success: boolean; message: string }>(`/hackathons/${id}`).then((r) => r.data),

  updateStatus: (id: string, status: HackathonStatus) =>
    apiClient
      .patch<{ success: boolean; message: string; hackathon: Hackathon }>(`/hackathons/${id}/status`, { status })
      .then((r) => r.data),

  // registrationStatus here only ever means "closed" (force
  // close early) or "open" (clear that override) — see
  // backend/HackHub-AI/controllers/hackathonController.js
  // updateRegistrationStatus for the full semantics.
  updateRegistrationStatus: (id: string, registrationStatus: Extract<RegistrationPortalStatus, "open" | "closed">) =>
    apiClient
      .patch<{ success: boolean; message: string; hackathon: Hackathon }>(
        `/hackathons/${id}/registration-status`,
        { registrationStatus }
      )
      .then((r) => r.data),

  updateSubmissionStatus: (id: string, submissionStatus: SubmissionPortalStatus) =>
    apiClient
      .patch<{ success: boolean; message: string; hackathon: Hackathon }>(
        `/hackathons/${id}/submission-status`,
        { submissionStatus }
      )
      .then((r) => r.data),

  assignJudges: (id: string, judgeIds: string[]) =>
    apiClient
      .post<{ success: boolean; message: string; hackathon: Hackathon }>(`/hackathons/${id}/assign-judges`, {
        judgeIds,
      })
      .then((r) => r.data),

  getAssigned: () =>
    apiClient
      .get<{ success: boolean; count: number; hackathons: Hackathon[] }>("/hackathons/assigned")
      .then((r) => r.data),

  // ---------------------------------------------
  // Timer + lifecycle (Phase 5)
  // ---------------------------------------------
  getTimer: (id: string) =>
    apiClient.get<{ success: boolean; timer: HackathonTimer }>(`/hackathons/${id}/timer`).then((r) => r.data),

  transitionLifecycle: (
    id: string,
    targetStage: LifecycleStage,
    reason?: string,
    allowEarlyStart?: boolean
  ) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        hackathon: Hackathon;
        currentStage?: LifecycleStage;
        allowedNextStages?: LifecycleStage[];
        nextStage?: LifecycleStage | null;
        isEarlyStart?: boolean;
        actualStartedAt?: string | null;
      }>(`/hackathons/${id}/lifecycle/transition`, {
        targetStage,
        reason,
        allowEarlyStart,
      })
      .then((r) => r.data),

  getLifecycleStages: (id: string) =>
    apiClient
      .get<{
        success: boolean;
        currentStage: LifecycleStage;
        allowedNextStages: LifecycleStage[];
        nextStage: LifecycleStage | null;
        stages: any[];
        stageOrder: LifecycleStage[];
      }>(`/hackathons/${id}/lifecycle/stages`)
      .then((r) => r.data),

  getLifecycleHistory: (id: string) =>
    apiClient
      .get<{ success: boolean; count: number; events: LifecycleEvent[] }>(`/hackathons/${id}/lifecycle/history`)
      .then((r) => r.data),
};
