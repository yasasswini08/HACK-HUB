import apiClient from "./client";
import type {
  Submission,
  SubmissionAttachment,
  ExternalReferenceItem,
  PresentationFileMeta,
  SupportingDocumentMeta,
  SupportingDocCategory,
  TeamAccessMember,
  SubmissionApprovalRequestItem,
  SubmissionAuditEntry,
} from "@/types";

export interface SubmissionApprovalSummary {
  status:
    | "not_requested"
    | "awaiting_approval"
    | "approved"
    | "rejected"
    | "invalidated"
    | "revoked"
    | "submitted";
  isApprovedForCurrentVersion: boolean;
  currentVersion: number;
  currentContentHash: string;
  approvedVersion: number | null;
  approvedBy?: { _id: string; name: string; email?: string } | null;
  approvedAt?: string | null;
  requestedBy?: { _id: string; name: string; email?: string } | null;
  invalidationReason?: string;
  rejectionReason?: string;
  permissionScope?: import("@/types").DelegationPermissionScope | null;
  hasSubmitPermission?: boolean;
  canSubmitApproved?: boolean;
  latestRequest?: SubmissionApprovalRequestItem | null;
}

export interface SubmissionActorPermission {
  isLeader: boolean;
  isDelegated: boolean;
  leaderId: string;
  leaderName: string;
  delegationStatus: "leader" | "no_access" | "granted" | "revoked";
  permissionScope?: import("@/types").DelegationPermissionScope | null;
  hasSubmitPermission?: boolean;
  canEditDraft: boolean;
  canUploadFiles: boolean;
  canSubmitDirectly: boolean;
  canSubmitRound?: boolean;
  canGrantAccess: boolean;
  canRevokeAccess: boolean;
  canRequestApproval: boolean;
  canApproveRequests: boolean;
  roundNumber?: number;
  effectiveRole: "team_leader" | "delegated_member" | "team_member";
}

export interface SubmissionDraftPayload {
  title?: string;
  description?: string;
  githubLink?: string;
  branch?: string;
  commitSha?: string;
  setupInstructions?: string;
  envDocs?: string;
  demoLink?: string;
  presentationLink?: string;
  videoLink?: string;
  problemStatementText?: string;
  proposedSolution?: string;
  coreInnovation?: string;
  pitchDeckUrl?: string;
  ideaDocumentUrl?: string;
  architectureDocumentUrl?: string;
  implementationApproach?: string;
  techStack?: string[] | string;
  modelDetails?: string;
  attachments?: SubmissionAttachment[];
  externalReferences?: ExternalReferenceItem[];
  roundNumber?: number;
  roundId?: string;
}

export const submissionsApi = {
  // PUT /api/submissions/draft/:hackathonId — create or update draft
  saveDraft: (hackathonId: string, data: SubmissionDraftPayload) =>
    apiClient
      .put<{ success: boolean; message: string; action: string; version: number; status: string; submission: Submission }>(
        `/submissions/draft/${hackathonId}`,
        data
      )
      .then((r) => r.data),

  // POST /api/submissions/submit/:hackathonId — lock in final submission
  submit: (
    hackathonId: string,
    data?: {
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
  ) =>
    apiClient
      .post<{
        success: boolean;
        message: string;
        status: string;
        version: number;
        referenceId?: string;
        submittedAt: string;
        submission: Submission;
      }>(`/submissions/submit/${hackathonId}`, data || {})
      .then((r) => r.data),

  // POST /api/submissions/presentation/:hackathonId — upload mandatory PPT/PPTX/PDF
  uploadPresentation: (
    hackathonId: string,
    file: File,
    opts?: { roundNumber?: number; roundId?: string; title?: string; onProgress?: (pct: number) => void }
  ) => {
    const formData = new FormData();
    if (opts?.roundNumber) formData.append("roundNumber", String(opts.roundNumber));
    if (opts?.roundId) formData.append("roundId", opts.roundId);
    if (opts?.title) formData.append("title", opts.title);
    formData.append("file", file);
    return apiClient
      .post<{ success: boolean; message: string; presentationFile: PresentationFileMeta; submission: Submission }>(
        `/submissions/presentation/${hackathonId}`,
        formData,
        {
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress: (evt) => {
            if (evt.total && opts?.onProgress) {
              opts.onProgress(Math.round((evt.loaded / evt.total) * 100));
            }
          },
        }
      )
      .then((r) => r.data);
  },

  // DELETE /api/submissions/presentation/:hackathonId
  removePresentation: (hackathonId: string, roundNumber = 1) =>
    apiClient
      .delete<{ success: boolean; message: string; submission: Submission }>(
        `/submissions/presentation/${hackathonId}?roundNumber=${roundNumber}`
      )
      .then((r) => r.data),

  // POST /api/submissions/supporting/:hackathonId
  uploadSupportingDoc: (
    hackathonId: string,
    file: File,
    opts?: {
      roundNumber?: number;
      roundId?: string;
      category?: SupportingDocCategory;
      title?: string;
      onProgress?: (pct: number) => void;
    }
  ) => {
    const formData = new FormData();
    if (opts?.roundNumber) formData.append("roundNumber", String(opts.roundNumber));
    if (opts?.roundId) formData.append("roundId", opts.roundId);
    if (opts?.category) formData.append("category", opts.category);
    if (opts?.title) formData.append("title", opts.title);
    formData.append("file", file);
    return apiClient
      .post<{ success: boolean; message: string; document: SupportingDocumentMeta; submission: Submission }>(
        `/submissions/supporting/${hackathonId}`,
        formData,
        {
          headers: { "Content-Type": "multipart/form-data" },
          onUploadProgress: (evt) => {
            if (evt.total && opts?.onProgress) {
              opts.onProgress(Math.round((evt.loaded / evt.total) * 100));
            }
          },
        }
      )
      .then((r) => r.data);
  },

  // DELETE /api/submissions/supporting/:hackathonId/:fileId
  removeSupportingDoc: (hackathonId: string, fileId: string, roundNumber = 1) =>
    apiClient
      .delete<{ success: boolean; message: string; submission: Submission }>(
        `/submissions/supporting/${hackathonId}/${fileId}?roundNumber=${roundNumber}`
      )
      .then((r) => r.data),

  // Authenticated file fetch for secure preview or download
  fetchSubmissionFileBlob: (hackathonId: string, fileId: string, mode: "preview" | "download" = "download") =>
    apiClient
      .get<Blob>(`/submissions/${hackathonId}/files/${fileId}?mode=${mode}`, {
        responseType: "blob",
      })
      .then((r) => r.data),

  // Authorized inline presentation preview manifest & rendered slide asset fetches
  fetchSubmissionFilePreviewManifest: (hackathonId: string, fileId: string) =>
    apiClient
      .get<{
        success: boolean;
        preview: {
          fileId: string;
          originalName: string;
          fileType: string;
          mimeType: string;
          sizeBytes: number;
          documentVersion: number;
          uploadedBy: string | null;
          uploadedByName: string;
          uploadedAt: string | null;
          status: "ready" | "unsupported_format" | "failed" | "processing";
          format: "svg_slides" | "pdf" | "image" | string;
          renderer: string;
          rendererVersion: string;
          slideCount: number;
          width: number;
          height: number;
          slides: Array<{
            slideNumber: number;
            title: string;
            hasNotes: boolean;
          }>;
          warnings: string[];
          errorMessage: string;
          generatedAt: string | null;
        };
      }>(`/submissions/${hackathonId}/files/${fileId}/preview`)
      .then((r) => r.data.preview),

  fetchSubmissionFilePreviewSlideBlob: (
    hackathonId: string,
    fileId: string,
    slideNumber: number
  ) =>
    apiClient
      .get<Blob>(`/submissions/${hackathonId}/files/${fileId}/preview/slides/${slideNumber}`, {
        responseType: "blob",
      })
      .then((r) => r.data),

  // Delegated Access Management
  getAccessRoster: (hackathonId: string, roundNumber = 1) =>
    apiClient
      .get<{
        success: boolean;
        teamId: string;
        teamName: string;
        roundNumber: number;
        isLeader: boolean;
        leaderId: string;
        leaderName: string;
        members: TeamAccessMember[];
      }>(`/submissions/${hackathonId}/access?roundNumber=${roundNumber}`)
      .then((r) => r.data),

  grantAccess: (
    hackathonId: string,
    memberId: string,
    roundNumber = 1,
    permissionScope?: "DRAFT_AND_UPLOAD" | "SUBMIT_ROUND"
  ) =>
    apiClient
      .post<{ success: boolean; message: string; delegation?: any }>(`/submissions/${hackathonId}/access/grant`, {
        memberId,
        roundNumber,
        ...(permissionScope ? { permissionScope } : {}),
      })
      .then((r) => r.data),

  revokeAccess: (hackathonId: string, memberId: string, roundNumber = 1, reason?: string) =>
    apiClient
      .post<{ success: boolean; message: string }>(`/submissions/${hackathonId}/access/revoke`, {
        memberId,
        roundNumber,
        reason,
      })
      .then((r) => r.data),

  // Approval Requests Workflow
  getApprovalRequests: (hackathonId: string, roundNumber = 1) =>
    apiClient
      .get<{
        success: boolean;
        isLeader: boolean;
        actorPermission?: SubmissionActorPermission;
        approvalSummary?: SubmissionApprovalSummary;
        requests: SubmissionApprovalRequestItem[];
      }>(`/submissions/${hackathonId}/approvals?roundNumber=${roundNumber}`)
      .then((r) => r.data),

  requestApproval: (hackathonId: string, roundNumber = 1) =>
    apiClient
      .post<{ success: boolean; message: string; approvalRequest: SubmissionApprovalRequestItem }>(
        `/submissions/${hackathonId}/approvals/request`,
        { roundNumber }
      )
      .then((r) => r.data),

  approveRequest: (hackathonId: string, requestId: string) =>
    apiClient
      .post<{ success: boolean; message: string; approvalRequest: SubmissionApprovalRequestItem }>(
        `/submissions/${hackathonId}/approvals/${requestId}/approve`
      )
      .then((r) => r.data),

  rejectRequest: (hackathonId: string, requestId: string, reason: string) =>
    apiClient
      .post<{ success: boolean; message: string; approvalRequest: SubmissionApprovalRequestItem }>(
        `/submissions/${hackathonId}/approvals/${requestId}/reject`,
        { reason }
      )
      .then((r) => r.data),

  // Submission Audit Log
  getAuditTrail: (hackathonId: string, teamId: string, roundNumber?: number) =>
    apiClient
      .get<{ success: boolean; count: number; logs: SubmissionAuditEntry[] }>(
        `/submissions/${hackathonId}/audit/${teamId}${roundNumber ? `?roundNumber=${roundNumber}` : ""}`
      )
      .then((r) => r.data),

  // GET /api/submissions/my/:hackathonId — view own team submission
  getMy: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; message?: string; submission: Submission | null }>(`/submissions/my/${hackathonId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId/team/:teamId — view specific team submission
  getTeam: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; submission: Submission | null }>(`/submissions/${hackathonId}/team/${teamId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId — view all hackathon submissions
  getAll: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; submissions: Submission[] }>(`/submissions/${hackathonId}`)
      .then((r) => r.data),

  // GET /api/submissions/:hackathonId/history/:teamId — view submission version history
  getHistory: (hackathonId: string, teamId: string) =>
    apiClient
      .get<{ success: boolean; count: number; history: import("@/types").SubmissionVersion[] }>(
        `/submissions/${hackathonId}/history/${teamId}`
      )
      .then((r) => r.data),
};
