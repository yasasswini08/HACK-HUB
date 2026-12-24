import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getRoundSpecificSubmissionEntry,
  resolveRoundAuthorizationState,
} from "../src/components/student-workspace/roundDelegationAuthorization.ts";

describe("Round 2 Delegated Submission Authorization UI State Helper", () => {
  const round1SubmittedSub = {
    status: "submitted",
    roundNumber: 1,
    version: 1,
    roundSubmissions: [
      {
        roundNumber: 1,
        status: "submitted",
        version: 1,
      },
    ],
  };

  it("never bleeds Round 1 submitted status into Round 2 before Round 2 draft exists", () => {
    const r2Entry = getRoundSpecificSubmissionEntry(round1SubmittedSub, 2);
    assert.equal(r2Entry, null);

    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: round1SubmittedSub,
      actorPermission: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "DRAFT_AND_UPLOAD",
        hasSubmitPermission: false,
        leaderName: "Priya",
      },
    });

    assert.equal(state.isRoundSubmitted, false);
    assert.equal(state.approvalStatus, "not_requested");
    assert.equal(state.uiCase, "draft_only_delegated");
    assert.equal(state.canEditDraft, true);
    assert.equal(state.canFinalSubmit, false);
    assert.match(state.accessHeadline, /Draft & Upload/i);
  });

  it("blocks final submit for DRAFT_AND_UPLOAD even when draft is approved (Case A)", () => {
    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: {
        ...round1SubmittedSub,
        roundSubmissions: [
          ...round1SubmittedSub.roundSubmissions,
          { roundNumber: 2, status: "draft", version: 2 },
        ],
      },
      actorPermission: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "DRAFT_AND_UPLOAD",
        hasSubmitPermission: false,
        leaderName: "Priya",
      },
      approvalSummary: {
        status: "approved",
        isApprovedForCurrentVersion: true,
        currentVersion: 2,
        currentContentHash: "h2",
        approvedVersion: 2,
        permissionScope: "DRAFT_AND_UPLOAD",
        hasSubmitPermission: false,
        canSubmitApproved: false,
      },
    });

    assert.equal(state.isApprovedCurrent, true);
    assert.equal(state.hasSubmitPermission, false);
    assert.equal(state.canEditDraft, true);
    assert.equal(state.canFinalSubmit, false);
    assert.equal(state.uiCase, "draft_only_delegated");
    assert.match(state.submitBlockedReason, /SUBMIT_ROUND/i);
  });

  it("keeps Final Submit disabled for SUBMIT_ROUND while approval is pending (Case B)", () => {
    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: {
        ...round1SubmittedSub,
        roundSubmissions: [
          ...round1SubmittedSub.roundSubmissions,
          { roundNumber: 2, status: "draft", version: 1 },
        ],
      },
      actorPermission: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "SUBMIT_ROUND",
        hasSubmitPermission: true,
        leaderName: "Priya",
      },
      approvalSummary: {
        status: "awaiting_approval",
        isApprovedForCurrentVersion: false,
        currentVersion: 1,
        currentContentHash: "h1",
        approvedVersion: null,
      },
    });

    assert.equal(state.uiCase, "submit_pending");
    assert.equal(state.approvalStatus, "awaiting_approval");
    assert.equal(state.canFinalSubmit, false);
    assert.match(state.accessHeadline, /Approval Pending/i);
  });

  it("enables Final Submit for SUBMIT_ROUND when approval is approved (Case C)", () => {
    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: {
        ...round1SubmittedSub,
        roundSubmissions: [
          ...round1SubmittedSub.roundSubmissions,
          { roundNumber: 2, status: "draft", version: 3 },
        ],
      },
      actorPermission: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "SUBMIT_ROUND",
        hasSubmitPermission: true,
        leaderName: "Priya",
      },
      approvalSummary: {
        status: "approved",
        isApprovedForCurrentVersion: true,
        currentVersion: 3,
        currentContentHash: "h3",
        approvedVersion: 3,
        approvedBy: { _id: "l1", name: "Priya" },
        canSubmitApproved: true,
      },
    });

    assert.equal(state.uiCase, "submit_approved");
    assert.equal(state.isApprovedCurrent, true);
    assert.equal(state.canFinalSubmit, true);
    assert.match(state.accessHeadline, /Approval Approved/i);
  });

  it("disables editing and submission cleanly when access is revoked (Case D)", () => {
    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: round1SubmittedSub,
      actorPermission: {
        isLeader: false,
        isDelegated: false,
        delegationStatus: "revoked",
        permissionScope: null,
        hasSubmitPermission: false,
        leaderName: "Priya",
      },
    });

    assert.equal(state.uiCase, "access_revoked");
    assert.equal(state.canEditDraft, false);
    assert.equal(state.canUploadFiles, false);
    assert.equal(state.canFinalSubmit, false);
    assert.match(state.accessHeadline, /Access Revoked/i);
  });

  it("surfaces rejection reason and blocks submission when rejected (Case E)", () => {
    const state = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: {
        ...round1SubmittedSub,
        roundSubmissions: [
          ...round1SubmittedSub.roundSubmissions,
          { roundNumber: 2, status: "draft", version: 2 },
        ],
      },
      actorPermission: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "SUBMIT_ROUND",
        hasSubmitPermission: true,
        leaderName: "Priya",
      },
      approvalSummary: {
        status: "rejected",
        isApprovedForCurrentVersion: false,
        currentVersion: 2,
        currentContentHash: "h2",
        approvedVersion: null,
        rejectionReason: "Missing commit SHA",
      },
    });

    assert.equal(state.uiCase, "approval_rejected");
    assert.equal(state.canFinalSubmit, false);
    assert.equal(state.rejectionReason, "Missing commit SHA");
    assert.match(state.accessDescription, /Missing commit SHA/);
  });

  it("preserves full direct submission capability for Team Leader (Case F) and ignores mismatched workspace round", () => {
    const leaderState = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: round1SubmittedSub,
      actorPermission: {
        isLeader: true,
        isDelegated: false,
        delegationStatus: "leader",
        permissionScope: "TEAM_LEADER",
        hasSubmitPermission: true,
        leaderName: "Priya",
      },
    });
    assert.equal(leaderState.uiCase, "team_leader");
    assert.equal(leaderState.canFinalSubmit, true);

    // Mismatched workspace round (workspace says round 1 delegated, viewing round 2 without round 2 actorPermission)
    const isolatedRound2 = resolveRoundAuthorizationState({
      roundNumber: 2,
      submission: round1SubmittedSub,
      workspaceAuthorization: {
        isLeader: false,
        isDelegated: true,
        delegationStatus: "granted",
        permissionScope: "SUBMIT_ROUND",
        hasSubmitPermission: true,
        roundNumber: 1,
        leaderName: "Priya",
      },
    });
    assert.equal(isolatedRound2.isDelegated, false);
    assert.equal(isolatedRound2.canFinalSubmit, false);
  });
});
