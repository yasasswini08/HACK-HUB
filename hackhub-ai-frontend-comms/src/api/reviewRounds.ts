import apiClient from "./client";
import type { EvaluationCriterion, ReviewRound } from "@/types";

export type RoundLifecycleState =
  | "draft"
  | "scheduled"
  | "open"
  | "closed"
  | "evaluating"
  | "qualification_pending"
  | "results_published"
  | "completed"
  | "blocked";

export type ResultsPublicationStatus =
  | "not_ready"
  | "preparing"
  | "awaiting_approval"
  | "published"
  | "completed";

export interface TimelineSubStage {
  key: string;
  label: string;
  stateLabel?: string;
  resultsPublicationStatus?: ResultsPublicationStatus;
  status: "completed" | "active" | "upcoming" | "blocked";
  startAt?: string | null;
  endAt?: string | null;
  scheduledAt?: string | null;
  publishedAt?: string | null;
  publishedBy?: string | { _id?: string; name?: string; email?: string } | null;
  completedAt?: string | null;
}

export interface TimelineRoundNode {
  _id: string;
  roundNumber: number;
  title: string;
  description?: string;
  roundType?: string;
  evaluatorType?: string;
  evaluationMethod?: string;
  evaluationMethodKey?: "ai" | "judge" | "hybrid" | "jury";
  submissionType?: string;
  roundMode?: "online" | "offline";
  status: string;
  submissionStatus: "open" | "closed";
  scheduleState?: string;
  scheduleConfigured?: boolean;
  lifecycleState: RoundLifecycleState;
  blockedReason?: string;
  statusExplanation?: string;
  qualifiedCount?: number | null;
  isFinalRound?: boolean;
  isPublished?: boolean;
  resultsPublicationStatus?: ResultsPublicationStatus;
  resultsPublicationLabel?: string;
  resultsPublishedBy?: string | { _id?: string; name?: string; email?: string } | null;
  startAt?: string | null;
  endAt?: string | null;
  deadline?: string | null;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  evaluationStartAt?: string | null;
  evaluationStartDate?: string;
  evaluationStartTime?: string;
  evaluationEndAt?: string | null;
  evaluationEndDate?: string;
  evaluationEndTime?: string;
  resultsAnnouncementAt?: string | null;
  resultsAnnouncementDate?: string;
  resultsAnnouncementTime?: string;
  resultsPublishedAt?: string | null;
  durationHours?: number | null;
  durationMinutes?: number | null;
  timezone?: string;
  submissionsMetrics?: {
    totalEligible: number;
    submittedCount: number;
    pendingCount: number;
    completionPct: number;
  };
  evaluationMetrics?: {
    method: string;
    statusLabel: string;
    evaluatedCount: number;
    pendingCount: number;
    exceptionCount: number;
    failedCount: number;
    completionPct: number;
    batchStatus?: string | null;
  };
  qualificationMetrics?: {
    statusLabel: string;
    evaluatedCount: number;
    qualifiedCount?: number | null;
    notQualifiedCount?: number | null;
    pendingCount: number;
    previewAvailable?: boolean;
    published: boolean;
  };
  resultsStatus?: string;
  nextRoundStatus?: string;
  availableActions?: string[];
  subStages: TimelineSubStage[];
}

export interface DynamicLifecycleTimeline {
  serverTime: string;
  timezone: string;
  totalRounds: number;
  completedRoundsCount: number;
  totalPreStagesCount?: number;
  completedPreStagesCount?: number;
  totalStagesCount?: number;
  completedStagesCount?: number;
  workflowSummary?: {
    totalStages: number;
    completedStages: number;
    activeStages: number;
    upcomingStages: number;
    blockedStages: number;
    preRoundCount: number;
    roundStageCount: number;
    perRoundStageCount: number;
    completionCount: number;
  };
  currentStageName?: string;
  nextStageName?: string;
  progressPct: number;
  allRoundsCompleted: boolean;
  hackathonCompleted: boolean;
  activeRound: TimelineRoundNode | null;
  nextEligibleRound: TimelineRoundNode | null;
  preStages: Array<{
    key: string;
    label: string;
    category: string;
    status: "completed" | "active" | "upcoming";
    stateLabel?: string;
    description?: string;
    startAt?: string | null;
    endAt?: string | null;
    timestamp?: string | null;
    timezone?: string;
  }>;
  rounds: TimelineRoundNode[];
  postStages: Array<{
    key: string;
    label: string;
    category: string;
    status: "completed" | "active" | "upcoming";
    stateLabel?: string;
    description?: string;
    timestamp?: string | null;
    timezone?: string;
  }>;
}

export interface CreateReviewRoundPayload {
  title: string;
  roundType: ReviewRound["roundType"];
  submissionType: ReviewRound["submissionType"];
  evaluationCriteria: Omit<EvaluationCriterion, "_id">[];
  deadline?: string;
}

export const reviewRoundsApi = {
  create: (hackathonId: string, data: CreateReviewRoundPayload) =>
    apiClient
      .post<{ success: boolean; message: string; reviewRound: ReviewRound }>(`/review-rounds/${hackathonId}`, data)
      .then((r) => r.data),

  activate: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; reviewRound: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/activate`
      )
      .then((r) => r.data),

  reset: (hackathonId: string, roundId: string, force?: boolean) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/reset`,
        { force }
      )
      .then((r) => r.data),

  complete: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; reviewRound: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/complete`
      )
      .then((r) => r.data),

  getAll: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; totalRounds: number; reviewRounds: ReviewRound[] }>(`/review-rounds/${hackathonId}`)
      .then((r) => r.data),

  getCurrent: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; reviewRound: ReviewRound | null }>(
        `/review-rounds/${hackathonId}/current`
      )
      .then((r) => r.data),

  updateRoundSubmissionStatus: (hackathonId: string, roundId: string, status: "open" | "closed") =>
    apiClient.patch(`/review-rounds/${hackathonId}/${roundId}/submission-status`, { status }).then((r) => r.data),

  start: (hackathonId: string, roundId: string, durationMinutes?: number) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/start`,
        { durationMinutes }
      )
      .then((r) => r.data),

  pause: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/pause`
      )
      .then((r) => r.data),

  resume: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/resume`
      )
      .then((r) => r.data),

  stop: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/stop`
      )
      .then((r) => r.data),

  getTimer: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{ success: boolean; timer: import("@/types").RoundTimerState }>(
        `/review-rounds/${hackathonId}/${roundId}/timer`
      )
      .then((r) => r.data),

  analyzeProblem: (
    hackathonId: string,
    roundId: string,
    data: { problemStatement: string; title?: string; domain?: string; hackathonType?: string }
  ) =>
    apiClient
      .post<{ success: boolean; analysis: any }>(
        `/review-rounds/${hackathonId}/${roundId}/analyze-problem`,
        data
      )
      .then((r) => r.data),

  approveCriteria: (
    hackathonId: string,
    roundId: string,
    data: { criteria: any[]; problemStatement?: string; problemRequirements?: any[] }
  ) =>
    apiClient
      .post<{ success: boolean; message: string; round: ReviewRound; validation: any }>(
        `/review-rounds/${hackathonId}/${roundId}/approve-criteria`,
        data
      )
      .then((r) => r.data),

  autoAssignJudges: (
    hackathonId: string,
    roundId: string,
    payload:
      | number
      | {
          judgesPerTeam?: number;
          preview?: boolean;
          enforceCOI?: boolean;
          roleMode?: "judge" | "jury" | "evaluator";
          judgeIds?: string[];
        } = 1
  ) => {
    const body = typeof payload === "number" ? { judgesPerTeam: payload } : payload;
    return apiClient
      .post<{
        success: boolean;
        message?: string;
        previewOnly?: boolean;
        roleMode?: "mentor" | "judge" | "jury";
        roleLabel?: string;
        preferredEvaluatorsPerTeam?: number;
        teamsCount?: number;
        judgesCount?: number;
        totalAssignments?: number;
        assignments?: import("@/types").JudgeAssignmentItem[];
        proposals?: Array<{
          teamId: string;
          teamName: string;
          judgeId: string;
          judgeName: string;
          judgeEmail?: string;
          roleMode: string;
          roleLabel: string;
          score?: number;
        }>;
        conflictSkips?: Array<{ teamId: string; judgeId: string; reason: string }>;
        summary?: any;
      }>(`/review-rounds/${hackathonId}/${roundId}/auto-assign-judges`, body)
      .then((r) => r.data);
  },

  getMyRoleContext: (hackathonId: string) =>
    apiClient
      .get<{
        success: boolean;
        roleContext: {
          hackathonId: string;
          userId: string;
          globalRole: string;
          totalRounds: number;
          activeRoundId?: string | null;
          activeRoundNumber?: number | null;
          hasMentorRole: boolean;
          hasJudgeOrJuryRole: boolean;
          mentorTeamIds: string[];
          rounds: Array<{
            roundId: string;
            roundNumber: number;
            title: string;
            status: string;
            lifecycleState: string;
            roundPolicy: {
              workspaceRole: "mentor" | "judge" | "jury";
              roleLabel: string;
              evaluationAuthority: string;
              preferredEvaluatorsPerTeam: number;
              isRound1MentorOnly: boolean;
              isFinalJury: boolean;
            };
            effectiveRole: "mentor" | "judge" | "jury" | "none";
            assignedTeamIds: string[];
            conflictTeamIds: string[];
            canMentor: boolean;
            canScore: boolean;
            canTriggerAI: boolean;
          }>;
        };
      }>(`/review-rounds/${hackathonId}/my-role-context`)
      .then((r) => r.data),

  getRoundAllocations: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{
        success: boolean;
        allocations: Array<{
          _id: string;
          team: { _id: string; name: string; teamNumber?: string; registrationStatus?: string } | string;
          judge: { _id: string; name: string; email?: string } | string;
          roleMode: string;
          roleLabel?: string;
          roundNumber?: number;
          status: string;
          assignedAt?: string;
        }>;
      }>(`/review-rounds/${hackathonId}/${roundId}/allocations`)
      .then((r) => r.data),

  getCalibration: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{ success: boolean; calibration: import("@/types").CalibrationItem }>(
        `/review-rounds/${hackathonId}/${roundId}/calibration`
      )
      .then((r) => r.data),

  getRankings: (hackathonId: string, roundId: string) =>
    apiClient
      .get<{
        success: boolean;
        ranking: {
          roundId: string;
          totalSubmissions: number;
          cutoffScore: number;
          finalistsCount: number;
          finalists: any[];
          manualReviewQueue: any[];
          conflictsCount: number;
          rankings: any[];
        };
      }>(`/review-rounds/${hackathonId}/${roundId}/rankings`)
      .then((r) => r.data),

  whyNotFinalist: (hackathonId: string, roundId: string, teamId: string) =>
    apiClient
      .post<{ success: boolean; explanation: import("@/types").WhyNotFinalistExplanation }>(
        `/review-rounds/${hackathonId}/${roundId}/why-not-finalist`,
        { teamId }
      )
      .then((r) => r.data),

  recordAdvancementDecision: (
    hackathonId: string,
    roundId: string,
    teamId: string,
    decision: "advance" | "eliminate" | "manual_review",
    reason?: string
  ) =>
    apiClient
      .post<{ success: boolean; message: string; decision: any }>(
        `/review-rounds/${hackathonId}/${roundId}/advance-decision`,
        { teamId, decision, reason }
      )
      .then((r) => r.data),

  publishResults: (hackathonId: string, roundId: string) =>
    apiClient
      .post<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/publish-results`
      )
      .then((r) => r.data),

  qualifyRound: (
    hackathonId: string,
    roundId: string,
    data: {
      ruleType: "minimum_score" | "top_n" | "top_percentage" | "combined" | "manual";
      minimumScore?: number;
      topN?: number;
      topPercentage?: number;
      manualDecisions?: Array<{ teamId: string; decision: "advance" | "eliminate"; reason?: string }>;
    }
  ) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        roundNumber: number;
        ruleType: string;
        totalEvaluated: number;
        qualifiedCount: number;
        eliminatedCount: number;
        qualifiedTeamIds: string[];
        eliminatedTeamIds: string[];
      }>(`/review-rounds/${hackathonId}/${roundId}/qualify`, data)
      .then((r) => r.data),

  updateSchedule: (
    hackathonId: string,
    roundId: string,
    data: {
      startAt?: string;
      endAt?: string;
      startDate?: string;
      startTime?: string;
      endDate?: string;
      endTime?: string;
      evaluationStartAt?: string;
      evaluationStartDate?: string;
      evaluationStartTime?: string;
      evaluationEndAt?: string;
      evaluationEndDate?: string;
      evaluationEndTime?: string;
      resultsAnnouncementAt?: string;
      resultsAnnouncementDate?: string;
      resultsAnnouncementTime?: string;
      durationHours?: number;
      durationMinutes?: number;
      timezone?: string;
      purpose?: string;
      description?: string;
      title?: string;
      submissionType?: string;
      evaluatorType?: string;
      roundMode?: "online" | "offline";
      venueDetails?: string;
      advancementPolicy?: string;
      finalistCount?: number;
      shortlistQuotaPerJudge?: number;
      lastUpdatedAt?: string;
      force?: boolean;
    }
  ) =>
    apiClient
      .patch<{ success: boolean; message: string; warnings?: string[]; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/schedule`,
        data
      )
      .then((r) => r.data),

  getTimeline: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; timeline: DynamicLifecycleTimeline }>(
        `/review-rounds/${hackathonId}/timeline`
      )
      .then((r) => r.data),

  startEvaluation: (hackathonId: string, roundId: string) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/start-evaluation`
      )
      .then((r) => r.data),

  unlockNext: (hackathonId: string, roundId: string, data?: { activateNow?: boolean }) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        currentRound: ReviewRound;
        nextRound: ReviewRound;
        openedImmediately: boolean;
      }>(`/review-rounds/${hackathonId}/${roundId}/unlock-next`, data || {})
      .then((r) => r.data),

  updateMode: (
    hackathonId: string,
    roundId: string,
    data: { roundMode: "online" | "offline"; venueDetails?: string; confirmTransition?: boolean }
  ) =>
    apiClient
      .patch<{ success: boolean; message: string; round: ReviewRound }>(
        `/review-rounds/${hackathonId}/${roundId}/mode`,
        data
      )
      .then((r) => r.data),
};
