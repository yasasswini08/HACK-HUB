import type { SubmissionActorPermission, SubmissionApprovalSummary } from "@/api/submissions";
import type {
  DelegationPermissionScope,
  SubmissionApprovalRequestItem,
} from "@/types";

export type DelegationUiCase =
  | "team_leader"
  | "draft_only_delegated"
  | "submit_pending"
  | "submit_approved"
  | "approval_rejected"
  | "approval_invalidated"
  | "access_revoked"
  | "no_access";

export interface RoundSubmissionShape {
  roundNumber?: number;
  status?: string;
  version?: number;
}

export interface SubmissionShape {
  status?: string;
  roundNumber?: number;
  version?: number;
  roundSubmissions?: RoundSubmissionShape[] | null;
}

export interface RoundAuthorizationInput {
  roundNumber: number;
  actorPermission?: Partial<SubmissionActorPermission> | null;
  workspaceAuthorization?: {
    isLeader?: boolean;
    isDelegated?: boolean;
    leaderId?: string;
    leaderName?: string;
    delegationStatus?: string;
    permissionScope?: DelegationPermissionScope | null;
    hasSubmitPermission?: boolean;
    canEditDraft?: boolean;
    canUploadFiles?: boolean;
    canRequestApproval?: boolean;
    roundNumber?: number;
    approvalSummary?: SubmissionApprovalSummary | null;
    latestApprovalRequest?: SubmissionApprovalRequestItem | null;
  } | null;
  approvalSummary?: SubmissionApprovalSummary | null;
  latestRequest?: SubmissionApprovalRequestItem | null;
  submission?: SubmissionShape | null;
  isLeaderFallback?: boolean;
  leaderNameFallback?: string;
}

export interface ResolvedRoundAuthorization {
  isLeader: boolean;
  isDelegated: boolean;
  delegationStatus: "leader" | "no_access" | "granted" | "revoked";
  permissionScope: DelegationPermissionScope | null;
  hasSubmitPermission: boolean;
  canEditDraft: boolean;
  canUploadFiles: boolean;
  canRequestApproval: boolean;
  canFinalSubmit: boolean;
  isApprovedCurrent: boolean;
  isRoundSubmitted: boolean;
  approvalStatus:
    | "not_requested"
    | "awaiting_approval"
    | "approved"
    | "rejected"
    | "invalidated"
    | "revoked"
    | "submitted";
  leaderName: string;
  currentRoundVersion: number;
  approvedVersion: number | null;
  rejectionReason: string;
  invalidationReason: string;
  uiCase: DelegationUiCase;
  accessHeadline: string;
  accessDescription: string;
  submitBlockedReason: string;
}

export function getRoundSpecificSubmissionEntry(
  submission: SubmissionShape | null | undefined,
  roundNumber: number
): RoundSubmissionShape | SubmissionShape | null {
  if (!submission) return null;
  const numRound = Number(roundNumber || 1);
  const entry = (submission.roundSubmissions || []).find(
    (rs) => Number(rs.roundNumber) === numRound
  );
  if (entry) return entry;
  if (numRound === 1 && Number(submission.roundNumber || 1) === 1) {
    return submission;
  }
  return null;
}

export function resolveRoundAuthorizationState(
  input: RoundAuthorizationInput
): ResolvedRoundAuthorization {
  const numRound = Number(input.roundNumber || 1);
  const roundEntry = getRoundSpecificSubmissionEntry(input.submission, numRound);
  const isRoundSubmitted = roundEntry?.status === "submitted";

  const wsAuth = input.workspaceAuthorization || null;
  const wsMatchesRound =
    wsAuth !== null &&
    (wsAuth.roundNumber === undefined || Number(wsAuth.roundNumber) === numRound);
  const auth = input.actorPermission || (wsMatchesRound ? wsAuth : null);

  const isLeader = Boolean(
    auth?.isLeader ??
      (wsAuth?.isLeader !== undefined ? wsAuth.isLeader : input.isLeaderFallback)
  );
  const leaderName =
    auth?.leaderName || wsAuth?.leaderName || input.leaderNameFallback || "Team Leader";

  const delegationStatus: "leader" | "no_access" | "granted" | "revoked" = isLeader
    ? "leader"
    : ((auth?.delegationStatus as any) || "no_access");
  const isDelegated = Boolean(!isLeader && (auth?.isDelegated ?? delegationStatus === "granted"));

  const permissionScope: DelegationPermissionScope | null = isLeader
    ? "TEAM_LEADER"
    : isDelegated
    ? (auth?.permissionScope as DelegationPermissionScope) || "SUBMIT_ROUND"
    : null;

  const hasSubmitPermission = Boolean(
    isLeader ||
      (isDelegated &&
        (auth?.hasSubmitPermission ?? permissionScope === "SUBMIT_ROUND"))
  );

  const summary =
    input.approvalSummary || (wsMatchesRound ? wsAuth?.approvalSummary : null) || null;
  const latestReq =
    input.latestRequest ||
    summary?.latestRequest ||
    (wsMatchesRound ? wsAuth?.latestApprovalRequest : null) ||
    null;

  const currentRoundVersion = Number(
    summary?.currentVersion ?? roundEntry?.version ?? (numRound === 1 ? input.submission?.version : 0) ?? 0
  );

  let approvalStatus: ResolvedRoundAuthorization["approvalStatus"] =
    (summary?.status as any) ||
    (isRoundSubmitted ? "submitted" : undefined) ||
    ((latestReq?.status as any) && Number(latestReq?.roundNumber || numRound) === numRound
      ? (latestReq?.status as any)
      : "not_requested");

  if (!isRoundSubmitted && approvalStatus === "submitted") {
    approvalStatus = "not_requested";
  }

  const isApprovedCurrent = summary
    ? Boolean(summary.isApprovedForCurrentVersion)
    : Boolean(
        latestReq &&
          latestReq.status === "approved" &&
          Number(latestReq.roundNumber || numRound) === numRound &&
          Number(latestReq.submissionVersion) === currentRoundVersion &&
          isDelegated
      );

  const rejectionReason = summary?.rejectionReason || latestReq?.rejectionReason || "";
  const invalidationReason =
    summary?.invalidationReason ||
    latestReq?.invalidationReason ||
    "Submission content or version changed after Team Leader approval.";

  const canEditDraft = Boolean(isLeader || isDelegated);
  const canUploadFiles = Boolean(isLeader || isDelegated);
  const canRequestApproval = Boolean(isDelegated && !isRoundSubmitted);
  const canFinalSubmit = Boolean(
    !isRoundSubmitted &&
      (isLeader || (isDelegated && hasSubmitPermission && isApprovedCurrent))
  );

  let uiCase: DelegationUiCase = "no_access";
  let accessHeadline = "Current Access Status: No Submission Access";
  let accessDescription = `Final submission is controlled by your Team Leader (${leaderName}). Ask your Team Leader to grant delegated access if you need to prepare drafts or upload files.`;
  let submitBlockedReason = `Only your Team Leader (${leaderName}) or an authorized delegated member with SUBMIT_ROUND permission and approval can submit Round ${numRound}.`;

  if (isLeader) {
    uiCase = "team_leader";
    accessHeadline = "Team Leader — Full Direct Authority";
    accessDescription = `As Team Leader, you can submit directly, delegate Round ${numRound} preparation or submission to teammates, and approve delegated requests.`;
    submitBlockedReason = "";
  } else if (delegationStatus === "revoked") {
    uiCase = "access_revoked";
    accessHeadline = "Current Access Status: Access Revoked";
    accessDescription = `Your delegated access for Round ${numRound} was revoked by ${leaderName}. Draft editing, file uploads, and submission are disabled. Submission history remains read-only.`;
    submitBlockedReason = accessDescription;
  } else if (isDelegated && permissionScope === "DRAFT_AND_UPLOAD") {
    if (approvalStatus === "rejected") {
      uiCase = "approval_rejected";
      accessHeadline = "Access Granted — Draft & Upload (Approval Rejected)";
      accessDescription = `You can edit Round ${numRound} drafts and upload files. Your previous approval request was rejected${rejectionReason ? `: ${rejectionReason}` : "."} Update the draft and request approval again.`;
      submitBlockedReason = `Team Leader submission permission (SUBMIT_ROUND) and fresh approval from ${leaderName} are required before final submission.`;
    } else {
      uiCase = "draft_only_delegated";
      accessHeadline = "Current Access Status: Access Granted — Draft & Upload";
      accessDescription = isApprovedCurrent
        ? `Your Round ${numRound} draft is approved, but your access scope is Draft & Upload only. Team Leader (${leaderName}) must either submit directly or grant SUBMIT_ROUND permission.`
        : `You are authorized to edit Round ${numRound} drafts, upload files, and request approval from ${leaderName}. Final submission requires SUBMIT_ROUND permission from ${leaderName}.`;
      submitBlockedReason = `Draft & Upload scope does not authorize final submission. Team Leader (${leaderName}) SUBMIT_ROUND permission and approval are required.`;
    }
  } else if (isDelegated && hasSubmitPermission) {
    if (approvalStatus === "rejected") {
      uiCase = "approval_rejected";
      accessHeadline = "Submit Permission Granted · Approval Rejected";
      accessDescription = `Team Leader rejected the approval request${rejectionReason ? `: ${rejectionReason}` : "."} Revise the Round ${numRound} draft and request fresh approval before submitting.`;
      submitBlockedReason = accessDescription;
    } else if (approvalStatus === "invalidated" || (!isApprovedCurrent && approvalStatus === "approved")) {
      uiCase = "approval_invalidated";
      accessHeadline = "Submit Permission Granted · Fresh Approval Required";
      accessDescription = invalidationReason;
      submitBlockedReason = invalidationReason;
    } else if (isApprovedCurrent) {
      uiCase = "submit_approved";
      accessHeadline = "Current Access Status: Submit Permission Granted · Approval Approved";
      accessDescription = isRoundSubmitted
        ? `Round ${numRound} submission has been finalized.`
        : `Approved by ${summary?.approvedBy?.name || leaderName}. You are authorized to finalize and submit Round ${numRound}.`;
      submitBlockedReason = "";
    } else if (approvalStatus === "awaiting_approval") {
      uiCase = "submit_pending";
      accessHeadline = "Current Access Status: Submit Permission Granted · Approval Pending";
      accessDescription = `Waiting for Team Leader (${leaderName}) approval before you can finalize Round ${numRound}.`;
      submitBlockedReason = `Waiting for Team Leader (${leaderName}) approval before final submission.`;
    } else {
      uiCase = "submit_pending";
      accessHeadline = "Current Access Status: Submit Permission Granted";
      accessDescription = `You have Draft, Upload & Submit Round permission for Round ${numRound}. Save your draft and request Team Leader approval from ${leaderName} before finalizing submission.`;
      submitBlockedReason = `Save your Round ${numRound} draft and obtain Team Leader (${leaderName}) approval before submitting.`;
    }
  }

  return {
    isLeader,
    isDelegated,
    delegationStatus,
    permissionScope,
    hasSubmitPermission,
    canEditDraft,
    canUploadFiles,
    canRequestApproval,
    canFinalSubmit,
    isApprovedCurrent,
    isRoundSubmitted,
    approvalStatus,
    leaderName,
    currentRoundVersion,
    approvedVersion: summary?.approvedVersion ?? (isApprovedCurrent ? currentRoundVersion : null),
    rejectionReason,
    invalidationReason,
    uiCase,
    accessHeadline,
    accessDescription,
    submitBlockedReason,
  };
}
