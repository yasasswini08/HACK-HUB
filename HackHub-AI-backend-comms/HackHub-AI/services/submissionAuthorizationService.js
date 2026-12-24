// =============================================
//  HackHub AI — Submission Authorization Service
// =============================================
// Enforces server-side Team Leader submission authority,
// scoped per-round delegation, approval requests bound to
// exact submission version & contentHash, invalidation on
// modification, revocation revalidation, audit logging,
// and backend-driven readiness computation.
// =============================================

const crypto = require("crypto");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const Submission = require("../models/Submission");
const ReviewRound = require("../models/ReviewRound");
const User = require("../models/User");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const SubmissionAuditLog = require("../models/SubmissionAuditLog");
const { notify } = require("./notificationService");
const { sanitizeInternalFileMeta } = require("../utils/submissionFileStorage");

function sanitizeApprovalRequestForClient(doc) {
  if (!doc) return doc;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  if (!plain.snapshot || typeof plain.snapshot !== "object") return plain;
  const safePres = plain.snapshot.presentationFile
    ? sanitizeInternalFileMeta(plain.snapshot.presentationFile)
    : plain.snapshot.presentationFile;
  const safeDocs = Array.isArray(plain.snapshot.supportingDocuments)
    ? plain.snapshot.supportingDocuments.map((d) => sanitizeInternalFileMeta(d)).filter(Boolean)
    : plain.snapshot.supportingDocuments;
  return {
    ...plain,
    snapshot: {
      ...plain.snapshot,
      presentationFile: safePres,
      supportingDocuments: safeDocs,
    },
  };
}

const fail = (message, statusCode = 400, extra = {}) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  Object.assign(err, extra);
  return err;
};

const idToString = (val) => {
  if (!val) return "";
  if (typeof val === "object") {
    if (val.user) return val.user._id ? String(val.user._id) : String(val.user);
    if (val._id) return String(val._id);
  }
  return String(val);
};

const PERMISSION_SCOPES = Object.freeze({
  TEAM_LEADER: "TEAM_LEADER",
  DRAFT_AND_UPLOAD: "DRAFT_AND_UPLOAD",
  SUBMIT_ROUND: "SUBMIT_ROUND",
});

function normalizePermissionScope(scope, fallback = PERMISSION_SCOPES.SUBMIT_ROUND) {
  const raw = String(scope || "").trim().toUpperCase();
  if (raw === PERMISSION_SCOPES.DRAFT_AND_UPLOAD) return PERMISSION_SCOPES.DRAFT_AND_UPLOAD;
  if (raw === PERMISSION_SCOPES.SUBMIT_ROUND) return PERMISSION_SCOPES.SUBMIT_ROUND;
  if (raw === PERMISSION_SCOPES.TEAM_LEADER) return PERMISSION_SCOPES.TEAM_LEADER;
  return fallback;
}

function hasIndependentRound1Entry(submission, roundNumber = 1) {
  if (!submission || Number(roundNumber || 1) < 2) return false;
  const hasR1InArr = (submission.roundSubmissions || []).some((r) => Number(r.roundNumber) === 1);
  const hasR1TopLevel =
    Number(submission.roundNumber || 1) === 1 &&
    Boolean(
      submission.submittedAt ||
        submission.title ||
        submission.presentationFile?.fileId ||
        submission.status === "submitted"
    );
  return hasR1InArr || hasR1TopLevel;
}

function buildSubmissionHashInput(roundEntry = null, submission = null, overrides = {}) {
  const srcA = roundEntry || {};
  const srcB = submission || {};

  const pickStr = (key) => {
    if (overrides[key] !== undefined && overrides[key] !== null) return String(overrides[key]);
    if (srcA[key] !== undefined && srcA[key] !== null && srcA[key] !== "") return String(srcA[key]);
    if (srcB[key] !== undefined && srcB[key] !== null) return String(srcB[key]);
    return "";
  };

  const pickArr = (key) => {
    if (Array.isArray(overrides[key])) return overrides[key];
    if (Array.isArray(srcA[key]) && srcA[key].length > 0) return srcA[key];
    if (Array.isArray(srcB[key])) return srcB[key];
    return [];
  };

  const presFile =
    overrides.presentationFile !== undefined
      ? overrides.presentationFile
      : srcA.presentationFile?.fileId
      ? srcA.presentationFile
      : srcB.presentationFile || null;

  return {
    title: pickStr("title"),
    description:
      overrides.description !== undefined
        ? String(overrides.description || "")
        : srcA.description !== undefined
        ? String(srcA.description || "")
        : String(srcB.description || ""),
    presentationFile: presFile,
    supportingDocuments: pickArr("supportingDocuments"),
    externalReferences: pickArr("externalReferences"),
    pitchDeckUrl: pickStr("pitchDeckUrl"),
    presentationLink: pickStr("presentationLink"),
    ideaDocumentUrl: pickStr("ideaDocumentUrl"),
    architectureDocumentUrl: pickStr("architectureDocumentUrl"),
    githubLink: pickStr("githubLink"),
    demoLink: pickStr("demoLink"),
    videoLink: pickStr("videoLink"),
    techStack: pickArr("techStack"),
    implementationApproach: pickStr("implementationApproach"),
    branch: pickStr("branch"),
    commitSha: pickStr("commitSha"),
    setupInstructions: pickStr("setupInstructions"),
    envDocs: pickStr("envDocs"),
    problemStatementText: pickStr("problemStatementText"),
    proposedSolution: pickStr("proposedSolution"),
    coreInnovation: pickStr("coreInnovation"),
    expectedImpact: pickStr("expectedImpact"),
    modelDetails: overrides.modelDetails !== undefined ? overrides.modelDetails : (srcA.modelDetails ?? srcB.modelDetails),
    attachments: pickArr("attachments"),
  };
}

/**
 * Deterministic SHA-256 content digest across project fields + uploaded files.
 * Any mutation invalidates previous version approvals.
 */
function computeSubmissionContentHash(entry = {}) {
  const supporting = Array.isArray(entry.supportingDocuments)
    ? entry.supportingDocuments
        .map((d) => ({
          fileId: String(d.fileId || ""),
          sha256: String(d.sha256 || ""),
          category: String(d.category || ""),
          originalName: String(d.originalName || ""),
        }))
        .sort((a, b) => a.fileId.localeCompare(b.fileId))
    : [];

  const extRefs = Array.isArray(entry.externalReferences)
    ? entry.externalReferences.map((r) => ({
        label: String(r.label || "").trim(),
        url: String(r.url || "").trim(),
        category: String(r.category || "").trim(),
      }))
    : [];

  const normalized = {
    title: String(entry.title || "").trim(),
    description: String(entry.description || "").trim(),
    presentationFileId: String(entry.presentationFile?.fileId || ""),
    presentationSha256: String(entry.presentationFile?.sha256 || ""),
    supportingDocuments: supporting,
    externalReferences: extRefs,
    pitchDeckUrl: String(entry.pitchDeckUrl || "").trim(),
    presentationLink: String(entry.presentationLink || "").trim(),
    ideaDocumentUrl: String(entry.ideaDocumentUrl || "").trim(),
    architectureDocumentUrl: String(entry.architectureDocumentUrl || "").trim(),
    githubLink: String(entry.githubLink || "").trim(),
    demoLink: String(entry.demoLink || "").trim(),
    videoLink: String(entry.videoLink || "").trim(),
    techStack: Array.isArray(entry.techStack) ? entry.techStack : [],
    implementationApproach: String(entry.implementationApproach || "").trim(),
  };

  if (entry.branch || entry.commitSha || entry.setupInstructions || entry.envDocs) {
    normalized.branch = String(entry.branch || "").trim();
    normalized.commitSha = String(entry.commitSha || "").trim();
    normalized.setupInstructions = String(entry.setupInstructions || "").trim();
    normalized.envDocs = String(entry.envDocs || "").trim();
  }

  if (
    entry.problemStatementText ||
    entry.proposedSolution ||
    entry.coreInnovation ||
    entry.expectedImpact ||
    entry.modelDetails ||
    (Array.isArray(entry.attachments) && entry.attachments.length > 0)
  ) {
    normalized.problemStatementText = String(entry.problemStatementText || "").trim();
    normalized.proposedSolution = String(entry.proposedSolution || "").trim();
    normalized.coreInnovation = String(entry.coreInnovation || "").trim();
    normalized.expectedImpact = String(entry.expectedImpact || "").trim();
    normalized.modelDetails = entry.modelDetails ? JSON.stringify(entry.modelDetails) : "";
    normalized.attachments = Array.isArray(entry.attachments)
      ? entry.attachments.map((a) => ({
          label: String(a.label || "").trim(),
          url: String(a.url || "").trim(),
          type: String(a.type || "").trim(),
        }))
      : [];
  }

  return crypto
    .createHash("sha256")
    .update(JSON.stringify(normalized))
    .digest("hex");
}

async function resolveTeamAndLeader(hackathonId, userId) {
  const Registration = require("../models/Registration");
  const populateTeam = (q) =>
    q.populate("members", "name email").populate("leader", "name email");

  let team = null;
  const reg = await Registration.findOne({ hackathon: hackathonId, student: userId })
    .select("team status")
    .lean()
    .catch(() => null);
  const regTeamId = reg?.team?._id || reg?.team;
  if (regTeamId) {
    team = await populateTeam(
      Team.findOne({
        _id: regTeamId,
        hackathon: hackathonId,
        status: { $ne: "deleted" },
      })
    );
  }

  if (!team) {
    team = await populateTeam(
      Team.findOne({
        hackathon: hackathonId,
        status: { $ne: "deleted" },
        $or: [
          { members: userId },
          { "members._id": userId },
          { "members.user": userId },
          { createdBy: userId },
          { leader: userId },
        ],
      })
    );
  }

  if (!team) {
    throw fail("You are not assigned to a team for this hackathon.", 403);
  }

  const leaderId = Team.resolveLeaderId
    ? Team.resolveLeaderId(team)
    : team.leader || team.createdBy || team.members?.[0];
  const leaderIdStr = idToString(leaderId);
  const isLeader = Boolean(leaderIdStr && leaderIdStr === idToString(userId));

  let leaderName = "Team Leader";
  if (team.leader && typeof team.leader === "object" && team.leader.name) {
    leaderName = team.leader.name;
  } else if (leaderIdStr) {
    const m = (team.members || []).find((mem) => idToString(mem) === leaderIdStr);
    if (m?.name) leaderName = m.name;
  }

  return { team, leaderIdStr, isLeader, leaderName };
}

async function resolveRoundForHackathon(hackathonId, { roundId = null, roundNumber = null } = {}) {
  if (roundId) {
    return ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  }
  if (roundNumber) {
    return ReviewRound.findOne({ roundNumber: Number(roundNumber), hackathon: hackathonId });
  }
  const hackathon = await Hackathon.findById(hackathonId).select("currentReviewRound").lean();
  if (hackathon?.currentReviewRound) {
    const current = await ReviewRound.findById(hackathon.currentReviewRound);
    if (current) return current;
  }
  return (
    (await ReviewRound.findOne({ hackathon: hackathonId, status: "active", submissionStatus: "open" })) ||
    (await ReviewRound.findOne({ hackathon: hackathonId, status: "active" })) ||
    (await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 }))
  );
}

/**
 * Resolve exact permissions for an authenticated team member in a hackathon round.
 */
async function resolveActorPermission(hackathonId, team, userId, roundNumber = 1) {
  const userStr = idToString(userId);
  const leaderId = Team.resolveLeaderId
    ? Team.resolveLeaderId(team)
    : team.leader || team.createdBy || team.members?.[0];
  const leaderIdStr = idToString(leaderId);
  const isLeader = Boolean(leaderIdStr && leaderIdStr === userStr);

  let leaderName = "Team Leader";
  if (team.leader && typeof team.leader === "object" && team.leader.name) {
    leaderName = team.leader.name;
  } else if (leaderIdStr) {
    const memberObj = (team.members || []).find((m) => idToString(m) === leaderIdStr);
    if (memberObj?.name) leaderName = memberObj.name;
  }

  let delegationRecord = null;
  if (!isLeader) {
    delegationRecord = await SubmissionDelegation.findOne({
      hackathon: hackathonId,
      team: team._id,
      roundNumber: Number(roundNumber || 1),
      member: userId,
    }).lean();
  }

  const delegationStatus = isLeader
    ? "leader"
    : delegationRecord?.status || "no_access";
  const isDelegated = !isLeader && delegationStatus === "granted";
  const permissionScope = isLeader
    ? PERMISSION_SCOPES.TEAM_LEADER
    : isDelegated
    ? normalizePermissionScope(delegationRecord?.permissionScope, PERMISSION_SCOPES.SUBMIT_ROUND)
    : null;
  const hasSubmitPermission = Boolean(
    isLeader || (isDelegated && permissionScope === PERMISSION_SCOPES.SUBMIT_ROUND)
  );

  return {
    isLeader,
    isDelegated,
    leaderId: leaderIdStr,
    leaderName,
    delegationStatus,
    permissionScope,
    hasSubmitPermission,
    delegationRecord,
    roundNumber: Number(roundNumber || 1),
    effectiveRole: isLeader
      ? "team_leader"
      : isDelegated
      ? "delegated_member"
      : "team_member",
    canEditDraft: isLeader || isDelegated,
    canUploadFiles: isLeader || isDelegated,
    canSubmitDirectly: isLeader,
    canSubmitRound: hasSubmitPermission,
    canGrantAccess: isLeader,
    canRevokeAccess: isLeader,
    canRequestApproval: isDelegated,
    canApproveRequests: isLeader,
    canViewSensitiveAudit: isLeader,
  };
}

async function logSubmissionAudit({
  hackathonId,
  teamId,
  roundId = null,
  roundNumber = 1,
  userId,
  userRoleAtTime,
  action,
  submissionVersion = 1,
  metadata = {},
}) {
  try {
    await SubmissionAuditLog.create({
      hackathonId,
      teamId,
      roundId,
      roundNumber: Number(roundNumber || 1),
      userId,
      userRoleAtTime,
      action,
      submissionVersion: Number(submissionVersion || 1),
      metadata,
      timestamp: new Date(),
    });
  } catch (err) {
    console.warn("[submissionAuthorizationService] Audit log error:", err.message);
  }
}

/**
 * Invalidate any awaiting_approval or approved requests when submission content changes.
 */
async function invalidateActiveApprovalsOnEdit({
  hackathonId,
  teamId,
  submissionId,
  roundId = null,
  roundNumber = 1,
  actorId,
  actorRole,
  submissionVersion = 1,
  reason = "Submission details or files were updated after the approval request.",
}) {
  const activeRequests = await SubmissionApprovalRequest.find({
    hackathon: hackathonId,
    team: teamId,
    roundNumber: Number(roundNumber || 1),
    status: { $in: ["awaiting_approval", "approved"] },
  });

  if (activeRequests.length === 0) return [];

  const invalidatedIds = [];
  const notifiedUsers = new Set();

  for (const reqDoc of activeRequests) {
    const prevStatus = reqDoc.status;
    reqDoc.status = "invalidated";
    reqDoc.invalidationReason = reason;
    await reqDoc.save();
    invalidatedIds.push(reqDoc._id);

    await logSubmissionAudit({
      hackathonId,
      teamId,
      roundId,
      roundNumber,
      userId: actorId,
      userRoleAtTime: actorRole,
      action: "APPROVAL_INVALIDATED",
      submissionVersion,
      metadata: {
        requestId: reqDoc._id,
        previousStatus: prevStatus,
        reason,
      },
    });

    const requesterId = idToString(reqDoc.requestedBy);
    if (requesterId && !notifiedUsers.has(requesterId)) {
      notifiedUsers.add(requesterId);
      await notify({
        recipient: requesterId,
        hackathon: hackathonId,
        type: "submission_approval_invalidated",
        title: `Round ${roundNumber} Approval Invalidated`,
        body: `Your ${prevStatus === "approved" ? "approved submission" : "pending approval request"} was invalidated because submission content changed. Please request fresh Team Leader approval.`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
      });
    }
  }

  if (submissionId && invalidatedIds.length > 0) {
    try {
      const subDoc = await Submission.findById(submissionId);
      if (subDoc) {
        const rsIdx = (subDoc.roundSubmissions || []).findIndex(
          (rs) => Number(rs.roundNumber) === Number(roundNumber || 1)
        );
        if (rsIdx >= 0 && subDoc.roundSubmissions[rsIdx].status !== "submitted") {
          subDoc.roundSubmissions[rsIdx].approvalStatus = "invalidated";
        }
        const preserveTopLevel = Number(roundNumber || 1) >= 2 && Number(subDoc.roundNumber || 1) === 1;
        if (!preserveTopLevel && subDoc.status !== "submitted") {
          subDoc.approvalStatus = "invalidated";
        }
        await subDoc.save();
      }
    } catch (_) {}
  }

  return invalidatedIds;
}

/**
 * List team members with delegation status (Team Leader view or read-only summary).
 */
async function getTeamAccessRoster(hackathonId, requesterId, roundNumber = 1) {
  const { team, leaderIdStr, isLeader, leaderName } = await resolveTeamAndLeader(
    hackathonId,
    requesterId
  );

  const delegations = await SubmissionDelegation.find({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: Number(roundNumber || 1),
  })
    .populate("grantedBy", "name email")
    .populate("revokedBy", "name email")
    .lean();

  const delegationByMember = new Map(
    delegations.map((d) => [idToString(d.member), d])
  );

  const memberIdsSeen = new Set();
  const rawMembers = [];
  if (team.leader) rawMembers.push(team.leader);
  for (const m of team.members || []) {
    rawMembers.push(m);
  }

  const members = [];
  for (const m of rawMembers) {
    const mId = idToString(m);
    if (!mId || memberIdsSeen.has(mId)) continue;
    memberIdsSeen.add(mId);

    const memberIsLeader = mId === leaderIdStr;
    const del = delegationByMember.get(mId);
    const permissionStatus = memberIsLeader ? "leader" : del?.status || "no_access";
    const permissionScope = memberIsLeader
      ? PERMISSION_SCOPES.TEAM_LEADER
      : permissionStatus === "granted"
      ? normalizePermissionScope(del?.permissionScope, PERMISSION_SCOPES.SUBMIT_ROUND)
      : null;

    members.push({
      userId: mId,
      name: typeof m === "object" ? m.name : "Team Member",
      email: typeof m === "object" ? m.email : "",
      role: memberIsLeader ? "Team Leader" : "Team Member",
      isLeader: memberIsLeader,
      permissionStatus,
      permissionScope,
      grantedAt: del?.grantedAt || null,
      grantedBy: del?.grantedBy
        ? { _id: idToString(del.grantedBy), name: del.grantedBy.name || leaderName }
        : null,
      revokedAt: del?.revokedAt || null,
    });
  }

  return {
    teamId: idToString(team._id),
    teamName: team.teamName,
    roundNumber: Number(roundNumber || 1),
    isLeader,
    leaderId: leaderIdStr,
    leaderName,
    members,
  };
}

async function grantDelegatedAccess({ hackathonId, memberId, actorId, roundNumber = 1, permissionScope }) {
  const { team, leaderIdStr, isLeader } = await resolveTeamAndLeader(
    hackathonId,
    actorId
  );

  if (!isLeader) {
    throw fail("Only the authorized Team Leader can grant submission access.", 403, {
      errorCode: "LEADER_AUTHORIZATION_REQUIRED",
    });
  }

  if (permissionScope !== undefined && permissionScope !== null && permissionScope !== "") {
    const validated = normalizePermissionScope(permissionScope, null);
    if (!validated || validated === PERMISSION_SCOPES.TEAM_LEADER) {
      throw fail(
        'Invalid permissionScope. Allowed values are "DRAFT_AND_UPLOAD" or "SUBMIT_ROUND".',
        400,
        { errorCode: "INVALID_PERMISSION_SCOPE" }
      );
    }
  }
  const hasExplicitScope =
    permissionScope !== undefined && permissionScope !== null && String(permissionScope).trim() !== "";
  const targetScope = normalizePermissionScope(permissionScope, PERMISSION_SCOPES.SUBMIT_ROUND);

  const targetId = idToString(memberId);
  if (!targetId) {
    throw fail("Target team member is required.", 400);
  }
  if (targetId === leaderIdStr) {
    throw fail("Team Leader already holds full submission authority.", 400);
  }

  const belongsToTeam = (team.members || []).some((m) => idToString(m) === targetId);
  if (!belongsToTeam) {
    throw fail("Selected user is not a member of your team.", 403);
  }

  const numRound = Number(roundNumber || 1);
  const round = await resolveRoundForHackathon(hackathonId, { roundNumber: numRound });
  const now = new Date();

  const existing = await SubmissionDelegation.findOne({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: numRound,
    member: targetId,
  });

  if (existing && existing.status === "granted") {
    const existingScope = normalizePermissionScope(
      existing.permissionScope,
      PERMISSION_SCOPES.SUBMIT_ROUND
    );
    if (!hasExplicitScope || existingScope === targetScope) {
      return existing;
    }

    const updated = await SubmissionDelegation.findOneAndUpdate(
      {
        hackathon: hackathonId,
        team: team._id,
        roundNumber: numRound,
        member: targetId,
      },
      {
        $set: {
          round: round?._id || null,
          permissionScope: targetScope,
          grantedBy: actorId,
          grantedAt: now,
        },
        $push: {
          history: {
            action: "scope_updated",
            permissionScope: targetScope,
            actor: actorId,
            timestamp: now,
            reason: `Delegated permission scope updated to ${targetScope} by Team Leader`,
          },
        },
      },
      { new: true }
    );

    const sub = await Submission.findOne({ hackathon: hackathonId, team: team._id }).select("version").lean();
    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: round?._id || null,
      roundNumber: numRound,
      userId: actorId,
      userRoleAtTime: "team_leader",
      action: "SUBMISSION_ACCESS_GRANTED",
      submissionVersion: sub?.version || 1,
      metadata: {
        memberId: targetId,
        scopedRoundNumber: numRound,
        permissionScope: targetScope,
        previousPermissionScope: existingScope,
      },
    });

    const actorUser = await User.findById(actorId).select("name").lean();
    await notify({
      recipient: targetId,
      hackathon: hackathonId,
      type: "submission_access_granted",
      title: `Round ${numRound} Submission Permission Updated`,
      body:
        targetScope === PERMISSION_SCOPES.SUBMIT_ROUND
          ? `${actorUser?.name || "Your Team Leader"} updated your Round ${numRound} permission to Draft, Upload & Submit Round (subject to approval).`
          : `${actorUser?.name || "Your Team Leader"} updated your Round ${numRound} permission to Draft & Upload only (Team Leader submits).`,
      actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
    });

    return updated;
  }

  const delegation = await SubmissionDelegation.findOneAndUpdate(
    {
      hackathon: hackathonId,
      team: team._id,
      roundNumber: numRound,
      member: targetId,
    },
    {
      $set: {
        round: round?._id || null,
        status: "granted",
        permissionScope: targetScope,
        grantedBy: actorId,
        grantedAt: now,
        revokedBy: null,
        revokedAt: null,
      },
      $push: {
        history: {
          action: "granted",
          permissionScope: targetScope,
          actor: actorId,
          timestamp: now,
          reason: `Delegated submission access (${targetScope}) granted by Team Leader`,
        },
      },
    },
    { upsert: true, new: true }
  );

  const sub = await Submission.findOne({ hackathon: hackathonId, team: team._id }).select("version").lean();
  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: round?._id || null,
    roundNumber: numRound,
    userId: actorId,
    userRoleAtTime: "team_leader",
    action: "SUBMISSION_ACCESS_GRANTED",
    submissionVersion: sub?.version || 1,
    metadata: {
      memberId: targetId,
      scopedRoundNumber: numRound,
      permissionScope: targetScope,
    },
  });

  const actorUser = await User.findById(actorId).select("name").lean();
  await notify({
    recipient: targetId,
    hackathon: hackathonId,
    type: "submission_access_granted",
    title: `Delegated Submission Access Granted (Round ${numRound})`,
    body:
      targetScope === PERMISSION_SCOPES.SUBMIT_ROUND
        ? `${actorUser?.name || "Your Team Leader"} granted you Round ${numRound} Draft, Upload & Submit permission. Save your draft and request approval before final submission.`
        : `${actorUser?.name || "Your Team Leader"} granted you Round ${numRound} Draft & Upload access. You can prepare drafts and request approval from your Team Leader.`,
    actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
  });

  return delegation;
}

async function revokeDelegatedAccess({ hackathonId, memberId, actorId, roundNumber = 1, reason = "" }) {
  const { team, leaderIdStr, isLeader } = await resolveTeamAndLeader(
    hackathonId,
    actorId
  );

  if (!isLeader) {
    throw fail("Only the authorized Team Leader can revoke submission access.", 403);
  }

  const targetId = idToString(memberId);
  if (!targetId || targetId === leaderIdStr) {
    throw fail("Cannot revoke Team Leader's submission authority.", 400);
  }

  const round = await resolveRoundForHackathon(hackathonId, { roundNumber });
  const now = new Date();

  const existing = await SubmissionDelegation.findOne({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: Number(roundNumber || 1),
    member: targetId,
  });

  if (!existing || existing.status !== "granted") {
    throw fail("This member does not currently have active delegated access.", 400);
  }

  existing.status = "revoked";
  existing.revokedBy = actorId;
  existing.revokedAt = now;
  existing.history.push({
    action: "revoked",
    actor: actorId,
    timestamp: now,
    reason: reason || "Delegated submission access revoked by Team Leader",
  });
  await existing.save();

  // Revalidate and mark any unsubmitted approval requests from this member as revoked (preserve history!)
  const activeReqs = await SubmissionApprovalRequest.find({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: Number(roundNumber || 1),
    requestedBy: targetId,
    status: { $in: ["awaiting_approval", "approved"] },
  });

  for (const rDoc of activeReqs) {
    rDoc.status = "revoked";
    rDoc.invalidationReason = reason || "Delegated access revoked by Team Leader";
    await rDoc.save();
  }

  if (activeReqs.length > 0) {
    const sub = await Submission.findOne({ hackathon: hackathonId, team: team._id });
    if (sub) {
      const rIdx = (sub.roundSubmissions || []).findIndex(
        (rs) => Number(rs.roundNumber) === Number(roundNumber || 1)
      );
      if (rIdx >= 0 && sub.roundSubmissions[rIdx].status !== "submitted") {
        sub.roundSubmissions[rIdx].approvalStatus = "revoked";
      }
      if (!hasIndependentRound1Entry(sub, roundNumber) && sub.status !== "submitted") {
        sub.approvalStatus = "revoked";
      }
      await sub.save();
    }
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: round?._id || null,
    roundNumber,
    userId: actorId,
    userRoleAtTime: "team_leader",
    action: "SUBMISSION_ACCESS_REVOKED",
    submissionVersion: 1,
    metadata: {
      memberId: targetId,
      revokedRequestsCount: activeReqs.length,
      reason: reason || "",
    },
  });

  await notify({
    recipient: targetId,
    hackathon: hackathonId,
    type: "submission_access_revoked",
    title: `Delegated Submission Access Revoked (Round ${roundNumber})`,
    body: `Your Team Leader revoked your delegated submission access for Round ${roundNumber}.`,
    actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
  });

  return existing;
}

async function createApprovalRequest({ hackathonId, actorId, roundNumber = 1, runWindowCheckFn }) {
  const { team, leaderIdStr, isLeader } = await resolveTeamAndLeader(
    hackathonId,
    actorId
  );

  if (isLeader) {
    throw fail("Team Leaders do not need approval — you can submit directly.", 400);
  }

  const perm = await resolveActorPermission(hackathonId, team, actorId, roundNumber);
  if (!perm.isDelegated) {
    throw fail(
      "You do not have delegated submission access for this round. Ask your Team Leader to grant access.",
      403
    );
  }

  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  const round = await resolveRoundForHackathon(hackathonId, { roundNumber });
  if (runWindowCheckFn && round) {
    const avail = runWindowCheckFn(round, hackathon, new Date());
    if (!avail.isOpen) {
      throw fail(avail.message, avail.statusCode || 400, { reason: avail.reason });
    }
  }

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  if (!submission) {
    throw fail("No submission draft found. Please enter your Project Title and upload your presentation first.", 400);
  }

  const roundIdx = (submission.roundSubmissions || []).findIndex(
    (rs) => rs.roundNumber === Number(roundNumber || 1)
  );
  const numRound = Number(roundNumber || 1);
  if (numRound >= 2 && roundIdx < 0) {
    throw fail(
      `Please save a Round ${numRound} draft before requesting submission approval.`,
      400,
      { errorCode: "ROUND_DRAFT_REQUIRED" }
    );
  }
  const roundEntry =
    roundIdx >= 0
      ? submission.roundSubmissions[roundIdx]
      : numRound === 1
      ? submission
      : null;

  const title = String(roundEntry?.title || submission.title || "").trim();
  const maxTitleLength = hackathon.submissionConfig?.maxTitleLength || 120;
  if (!title) {
    throw fail("Project Title is required before requesting approval.", 400);
  }
  if (title.length > maxTitleLength) {
    throw fail(`Project Title cannot exceed ${maxTitleLength} characters.`, 400);
  }

  const presFile = roundEntry?.presentationFile?.fileId
    ? roundEntry.presentationFile
    : submission.presentationFile;

  if (numRound === 1 && (!presFile || !presFile.fileId)) {
    throw fail(
      "Please upload your mandatory Idea Presentation (PPT, PPTX, or PDF) before requesting approval.",
      400
    );
  }

  const currentVersion = Number(roundEntry?.version || submission.version || 1);
  const contentHash = computeSubmissionContentHash(
    buildSubmissionHashInput(roundEntry, submission)
  );

  // Mark any superseded awaiting_approval or approved request from previous version/edits as invalidated
  const oldPendingOrApproved = await SubmissionApprovalRequest.find({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: numRound,
    status: { $in: ["awaiting_approval", "approved"] },
  });

  // Deduplicate identical pending requests from the same delegated actor on the same unchanged version/hash
  const existingIdenticalPending = oldPendingOrApproved.find(
    (r) =>
      r.status === "awaiting_approval" &&
      idToString(r.requestedBy) === idToString(actorId) &&
      r.contentHash === contentHash &&
      Number(r.submissionVersion) === currentVersion
  );
  if (existingIdenticalPending && oldPendingOrApproved.length === 1) {
    return sanitizeApprovalRequestForClient(existingIdenticalPending);
  }

  for (const oldReq of oldPendingOrApproved) {
    oldReq.status = "invalidated";
    oldReq.invalidationReason = "Superseded by a newer approval request.";
    await oldReq.save();
  }

  const pickSnapshotStr = (field) => {
    const roundVal = roundEntry && roundEntry[field] !== undefined ? roundEntry[field] : undefined;
    if (roundVal !== undefined && roundVal !== null && roundVal !== "") return String(roundVal);
    if (numRound === 1 && submission[field] !== undefined && submission[field] !== null) {
      return String(submission[field]);
    }
    return "";
  };

  const approvalReq = await SubmissionApprovalRequest.create({
    hackathon: hackathonId,
    team: team._id,
    submission: submission._id,
    round: round?._id || null,
    roundNumber: numRound,
    requestedBy: actorId,
    requestedByRole: "delegated_member",
    submissionVersion: currentVersion,
    contentHash,
    snapshot: {
      title,
      description: String(roundEntry?.description ?? (numRound === 1 ? submission.description : "") ?? ""),
      presentationFile:
        numRound === 1 ? presFile || null : roundEntry?.presentationFile || null,
      supportingDocuments:
        roundEntry?.supportingDocuments || (numRound === 1 ? submission.supportingDocuments : []) || [],
      externalReferences:
        roundEntry?.externalReferences || (numRound === 1 ? submission.externalReferences : []) || [],
      githubLink: pickSnapshotStr("githubLink"),
      branch: pickSnapshotStr("branch"),
      commitSha: pickSnapshotStr("commitSha"),
      demoLink: pickSnapshotStr("demoLink"),
      presentationLink: pickSnapshotStr("presentationLink"),
      videoLink: pickSnapshotStr("videoLink"),
      setupInstructions: pickSnapshotStr("setupInstructions"),
      envDocs: pickSnapshotStr("envDocs"),
      techStack: Array.isArray(roundEntry?.techStack)
        ? roundEntry.techStack
        : Array.isArray(submission?.techStack)
        ? submission.techStack
        : [],
    },
    status: "awaiting_approval",
  });

  if (!hasIndependentRound1Entry(submission, numRound)) {
    submission.approvalStatus = "awaiting_approval";
    submission.contentHash = contentHash;
  }
  if (roundIdx >= 0) {
    submission.roundSubmissions[roundIdx].approvalStatus = "awaiting_approval";
    submission.roundSubmissions[roundIdx].contentHash = contentHash;
  }
  await submission.save();

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: round?._id || null,
    roundNumber,
    userId: actorId,
    userRoleAtTime: "delegated_member",
    action: "APPROVAL_REQUESTED",
    submissionVersion: currentVersion,
    metadata: {
      requestId: approvalReq._id,
      contentHash,
      fileName: presFile?.originalName || "",
    },
  });

  const requester = await User.findById(actorId).select("name").lean();
  if (leaderIdStr) {
    await notify({
      recipient: leaderIdStr,
      hackathon: hackathonId,
      type: "submission_approval_requested",
      title: `Submission Approval Requested (Round ${roundNumber})`,
      body: `${requester?.name || "A delegated teammate"} requested your approval to submit "${title}" (v${currentVersion}).`,
      actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
    });
  }

  return sanitizeApprovalRequestForClient(approvalReq);
}

async function computeAuthoritativeApprovalSummary({
  hackathonId,
  team,
  submission,
  roundNumber = 1,
  actorId = null,
  actorPermission = null,
  prefetchedLatestRequest = undefined,
}) {
  const numRound = Number(roundNumber || 1);
  const leaderId = Team.resolveLeaderId
    ? Team.resolveLeaderId(team)
    : team?.leader || team?.createdBy || team?.members?.[0];
  const leaderIdStr = idToString(leaderId);
  const isLeaderActor = Boolean(
    actorPermission?.isLeader ?? (actorId && leaderIdStr && idToString(actorId) === leaderIdStr)
  );
  const isDelegatedActor = Boolean(!isLeaderActor && actorPermission?.isDelegated);

  const roundEntryFromArr = submission
    ? (submission.roundSubmissions || []).find((rs) => Number(rs.roundNumber) === numRound) || null
    : null;
  const roundEntry =
    roundEntryFromArr ||
    (submission && numRound === 1 && Number(submission.roundNumber || 1) === 1 ? submission : null);

  const currentVersion = Number(
    roundEntry?.version ?? (numRound === 1 && submission ? submission.version : 0) ?? 0
  );
  const currentContentHash =
    submission && roundEntry
      ? computeSubmissionContentHash(buildSubmissionHashInput(roundEntry, submission))
      : "";

  const baseFilter = {
    hackathon: hackathonId,
    team: team._id,
    roundNumber: numRound,
  };
  if (actorId && isDelegatedActor) {
    baseFilter.requestedBy = actorId;
  }

  const fetchScopedLatest = () =>
    SubmissionApprovalRequest.findOne(baseFilter)
      .sort({ createdAt: -1 })
      .populate("requestedBy", "name email")
      .populate("reviewedBy", "name email")
      .lean();

  let latestReq = null;
  const hasPrefetched = prefetchedLatestRequest !== undefined;
  if (hasPrefetched) {
    if (!isDelegatedActor) {
      latestReq = prefetchedLatestRequest;
    } else if (prefetchedLatestRequest === null) {
      latestReq = null;
    } else {
      const prefetchedRequesterId = idToString(
        prefetchedLatestRequest?.requestedBy?._id || prefetchedLatestRequest?.requestedBy
      );
      if (actorId && prefetchedRequesterId === idToString(actorId)) {
        latestReq = prefetchedLatestRequest;
      } else {
        latestReq = await fetchScopedLatest();
        if (!latestReq && !isLeaderActor) {
          latestReq = prefetchedLatestRequest;
        }
      }
    }
  } else {
    latestReq = await fetchScopedLatest();

    if (!latestReq && actorId && !isLeaderActor) {
      latestReq = await SubmissionApprovalRequest.findOne({
        hackathon: hackathonId,
        team: team._id,
        roundNumber: numRound,
      })
        .sort({ createdAt: -1 })
        .populate("requestedBy", "name email")
        .populate("reviewedBy", "name email")
        .lean();
    }
  }

  const requesterName =
    typeof latestReq?.requestedBy === "object" ? latestReq.requestedBy?.name || "" : "";
  const reviewerName =
    typeof latestReq?.reviewedBy === "object"
      ? latestReq.reviewedBy?.name || ""
      : actorPermission?.leaderName || "";

  const permScope = actorPermission
    ? actorPermission.permissionScope ??
      (isLeaderActor
        ? PERMISSION_SCOPES.TEAM_LEADER
        : isDelegatedActor
        ? PERMISSION_SCOPES.SUBMIT_ROUND
        : null)
    : undefined;
  const hasSubmitPermission = actorPermission
    ? Boolean(
        actorPermission.hasSubmitPermission ??
          (isLeaderActor ||
            (isDelegatedActor &&
              normalizePermissionScope(permScope, PERMISSION_SCOPES.SUBMIT_ROUND) ===
                PERMISSION_SCOPES.SUBMIT_ROUND))
      )
    : undefined;

  if (!latestReq) {
    return {
      status: roundEntry?.status === "submitted" ? "submitted" : "not_requested",
      isApprovedForCurrentVersion: false,
      currentVersion,
      currentContentHash,
      approvedVersion: null,
      approvedBy: null,
      approvedAt: null,
      requestedBy: null,
      invalidationReason: "",
      rejectionReason: "",
      latestRequest: null,
      ...(permScope !== undefined ? { permissionScope: permScope } : {}),
      ...(hasSubmitPermission !== undefined ? { hasSubmitPermission } : {}),
      canSubmitApproved: false,
    };
  }

  let effectiveStatus = latestReq.status || "not_requested";
  let invalidationReason = latestReq.invalidationReason || "";
  let isApprovedForCurrentVersion = false;

  if (
    roundEntry?.status === "submitted" &&
    (effectiveStatus === "submitted" ||
      (effectiveStatus === "approved" && latestReq.contentHash === currentContentHash))
  ) {
    effectiveStatus = "submitted";
  } else if (effectiveStatus === "approved") {
    const sameSubmission =
      !submission || idToString(latestReq.submission) === idToString(submission._id);
    const versionMatches = Number(latestReq.submissionVersion) === currentVersion;
    const hashMatches = Boolean(currentContentHash && latestReq.contentHash === currentContentHash);
    const sameLeader = Boolean(
      !leaderIdStr || idToString(latestReq.reviewedBy) === leaderIdStr
    );
    const activeDelegation = isLeaderActor || isDelegatedActor;

    if (sameSubmission && versionMatches && hashMatches && sameLeader && activeDelegation) {
      isApprovedForCurrentVersion = true;
    } else {
      effectiveStatus = "invalidated";
      if (!activeDelegation) {
        invalidationReason = "Delegated submission permission is no longer active.";
      } else if (!sameLeader) {
        invalidationReason = "Team Leader changed after approval was granted.";
      } else if (!sameSubmission) {
        invalidationReason = "Approval does not belong to the active submission draft.";
      } else {
        invalidationReason =
          invalidationReason ||
          "Submission content or version changed since Team Leader approval.";
      }
    }
  }

  return {
    status: effectiveStatus,
    isApprovedForCurrentVersion,
    currentVersion,
    currentContentHash,
    approvedVersion:
      effectiveStatus === "approved" || effectiveStatus === "submitted"
        ? Number(latestReq.submissionVersion)
        : null,
    approvedBy: latestReq.reviewedBy
      ? {
          _id: idToString(latestReq.reviewedBy),
          name: reviewerName || "Team Leader",
          email:
            typeof latestReq.reviewedBy === "object" ? latestReq.reviewedBy.email || "" : "",
        }
      : null,
    approvedAt: latestReq.reviewedAt || null,
    requestedBy: latestReq.requestedBy
      ? {
          _id: idToString(latestReq.requestedBy),
          name: requesterName || "Member",
          email:
            typeof latestReq.requestedBy === "object" ? latestReq.requestedBy.email || "" : "",
        }
      : null,
    invalidationReason,
    rejectionReason: latestReq.rejectionReason || "",
    ...(permScope !== undefined ? { permissionScope: permScope } : {}),
    ...(hasSubmitPermission !== undefined ? { hasSubmitPermission } : {}),
    canSubmitApproved: Boolean(
      isApprovedForCurrentVersion &&
        (hasSubmitPermission === undefined ? true : hasSubmitPermission) &&
        roundEntry?.status !== "submitted"
    ),
    latestRequest: {
      ...latestReq,
      status: effectiveStatus === "invalidated" && latestReq.status === "approved" ? "invalidated" : latestReq.status,
      invalidationReason,
    },
  };
}

async function listApprovalRequests(hackathonId, actorId, roundNumber = 1) {
  const { team, isLeader } = await resolveTeamAndLeader(hackathonId, actorId);
  const perm = await resolveActorPermission(hackathonId, team, actorId, roundNumber);
  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id }).lean();

  const requests = await SubmissionApprovalRequest.find({
    hackathon: hackathonId,
    team: team._id,
    roundNumber: Number(roundNumber || 1),
  })
    .sort({ createdAt: -1 })
    .populate("requestedBy", "name email")
    .populate("reviewedBy", "name email")
    .lean();

  const approvalSummary = await computeAuthoritativeApprovalSummary({
    hackathonId,
    team,
    submission,
    roundNumber,
    actorId,
    actorPermission: perm,
  });

  return {
    isLeader,
    actorPermission: perm,
    approvalSummary,
    requests: requests.map((r) => sanitizeApprovalRequestForClient(r)),
  };
}

async function reviewApprovalRequest({
  hackathonId,
  requestId,
  actorId,
  decision,
  reason = "",
  runWindowCheckFn,
}) {
  const { team, isLeader } = await resolveTeamAndLeader(hackathonId, actorId);
  if (!isLeader) {
    throw fail("Only the Team Leader can approve or reject submission approval requests.", 403);
  }

  const reqDoc = await SubmissionApprovalRequest.findOne({
    _id: requestId,
    hackathon: hackathonId,
    team: team._id,
  });

  if (!reqDoc) {
    throw fail("Approval request not found for your team.", 404);
  }

  if (idToString(reqDoc.requestedBy) === idToString(actorId)) {
    throw fail("You cannot approve or reject your own approval request.", 403);
  }

  if (reqDoc.status !== "awaiting_approval") {
    throw fail(`This approval request is already "${reqDoc.status}".`, 400);
  }

  const hackathon = await Hackathon.findById(hackathonId);
  const round = await resolveRoundForHackathon(hackathonId, {
    roundNumber: reqDoc.roundNumber,
  });

  if (decision === "approve" && runWindowCheckFn && round) {
    const avail = runWindowCheckFn(round, hackathon, new Date());
    if (!avail.isOpen) {
      throw fail(avail.message, avail.statusCode || 400, { reason: avail.reason });
    }
  }

  const submission = await Submission.findById(reqDoc.submission);
  if (!submission) {
    throw fail("Associated submission draft could not be found.", 404);
  }

  if (decision === "approve") {
    // Re-check delegation is still active and content hash hasn't drifted
    const del = await SubmissionDelegation.findOne({
      hackathon: hackathonId,
      team: team._id,
      roundNumber: reqDoc.roundNumber,
      member: reqDoc.requestedBy,
    }).lean();

    if (!del || del.status !== "granted") {
      reqDoc.status = "revoked";
      reqDoc.invalidationReason = "Member's delegated access was revoked.";
      await reqDoc.save();
      throw fail("Cannot approve: member's delegated submission access is no longer active.", 403);
    }

    const roundIdx = (submission.roundSubmissions || []).findIndex(
      (rs) => Number(rs.roundNumber) === Number(reqDoc.roundNumber)
    );
    const roundEntry =
      roundIdx >= 0
        ? submission.roundSubmissions[roundIdx]
        : Number(reqDoc.roundNumber || 1) === 1
        ? submission
        : null;
    if (!roundEntry) {
      throw fail(
        `No Round ${reqDoc.roundNumber} submission draft exists for this approval request.`,
        409,
        { errorCode: "APPROVAL_VERSION_MISMATCH" }
      );
    }
    const latestHash = computeSubmissionContentHash(
      buildSubmissionHashInput(roundEntry, submission)
    );

    if (latestHash !== reqDoc.contentHash) {
      reqDoc.status = "invalidated";
      reqDoc.invalidationReason = "Submission was modified after approval was requested.";
      await reqDoc.save();
      throw fail("Submission content changed since the request was created. A new approval request is required.", 409, {
        errorCode: "APPROVAL_VERSION_MISMATCH",
      });
    }

    reqDoc.status = "approved";
    reqDoc.reviewedBy = actorId;
    reqDoc.reviewedAt = new Date();
    await reqDoc.save();

    if (!hasIndependentRound1Entry(submission, reqDoc.roundNumber)) {
      submission.approvalStatus = "approved";
    }
    if (roundIdx >= 0) submission.roundSubmissions[roundIdx].approvalStatus = "approved";
    await submission.save();

    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: round?._id || null,
      roundNumber: reqDoc.roundNumber,
      userId: actorId,
      userRoleAtTime: "team_leader",
      action: "APPROVAL_GRANTED",
      submissionVersion: reqDoc.submissionVersion,
      metadata: {
        requestId: reqDoc._id,
        requestedBy: reqDoc.requestedBy,
        contentHash: reqDoc.contentHash,
      },
    });

    await notify({
      recipient: reqDoc.requestedBy,
      hackathon: hackathonId,
      type: "submission_approval_approved",
      title: `Round ${reqDoc.roundNumber} Submission Approved`,
      body: `Your Team Leader approved v${reqDoc.submissionVersion} ("${reqDoc.snapshot?.title || submission.title}"). You may now execute final submission.`,
      actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
    });

    return sanitizeApprovalRequestForClient(reqDoc);
  }

  // Reject path
  const cleanReason = String(reason || "").trim();
  if (!cleanReason) {
    throw fail("A rejection reason is required when rejecting a submission approval request.", 400);
  }

  reqDoc.status = "rejected";
  reqDoc.rejectionReason = cleanReason;
  reqDoc.reviewedBy = actorId;
  reqDoc.reviewedAt = new Date();
  await reqDoc.save();

  const roundIdx = (submission.roundSubmissions || []).findIndex(
    (rs) => Number(rs.roundNumber) === Number(reqDoc.roundNumber)
  );
  if (!hasIndependentRound1Entry(submission, reqDoc.roundNumber)) {
    submission.approvalStatus = "rejected";
  }
  if (roundIdx >= 0) submission.roundSubmissions[roundIdx].approvalStatus = "rejected";
  await submission.save();

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: round?._id || null,
    roundNumber: reqDoc.roundNumber,
    userId: actorId,
    userRoleAtTime: "team_leader",
    action: "APPROVAL_REJECTED",
    submissionVersion: reqDoc.submissionVersion,
    metadata: {
      requestId: reqDoc._id,
      requestedBy: reqDoc.requestedBy,
      reason: cleanReason,
    },
  });

  await notify({
    recipient: reqDoc.requestedBy,
    hackathon: hackathonId,
    type: "submission_approval_rejected",
    title: `Round ${reqDoc.roundNumber} Submission Approval Rejected`,
    body: `Team Leader requested revisions on v${reqDoc.submissionVersion}: ${cleanReason}`,
    actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
  });

  return sanitizeApprovalRequestForClient(reqDoc);
}

async function getSubmissionAuditTrail(hackathonId, teamId, requesterUser, roundNumber = null) {
  const role = requesterUser?.role || "student";
  const userId = idToString(requesterUser?._id);

  let isLeader = false;
  if (role !== "admin") {
    const hackathon = await Hackathon.findById(hackathonId).select("organizer assignedJudges").lean();
    if (!hackathon) throw fail("Hackathon not found.", 404);

    const team = await Team.findOne({ _id: teamId, hackathon: hackathonId }).lean();
    if (!team) throw fail("Team not found in this hackathon.", 404);

    if (role === "student") {
      const isMember = (team.members || []).some((m) => idToString(m) === userId) ||
        idToString(team.leader) === userId;
      if (!isMember) {
        throw fail("Unauthorized: you do not belong to this team.", 403);
      }
      const resolvedLeader = Team.resolveLeaderId ? Team.resolveLeaderId(team) : team.leader;
      isLeader = idToString(resolvedLeader) === userId;
    } else if (role === "organizer") {
      if (!hackathon.organizer || idToString(hackathon.organizer) !== userId) {
        throw fail("Forbidden: you are not the organizer of this hackathon.", 403);
      }
    } else if (role === "judge") {
      const JudgeAssignment = require("../models/JudgeAssignment");
      const hasAssignment = await JudgeAssignment.exists({
        hackathon: hackathonId,
        judge: requesterUser._id,
        team: teamId,
        assignmentStatus: { $ne: "reassigned" },
      });
      const isHackathonJudge = (hackathon.assignedJudges || []).some((j) => idToString(j) === userId);
      if (!hasAssignment && !isHackathonJudge) {
        throw fail("Forbidden: you are not assigned to this hackathon or team.", 403);
      }
    } else {
      throw fail("Unauthorized access to submission audit trail.", 403);
    }
  }

  const query = { hackathonId, teamId };
  if (roundNumber) query.roundNumber = Number(roundNumber);

  const logs = await SubmissionAuditLog.find(query)
    .sort({ timestamp: -1 })
    .limit(100)
    .populate("userId", "name email")
    .lean();

  const canSeeFullMetadata = isLeader || ["organizer", "admin"].includes(role);

  return logs.map((entry) => ({
    _id: entry._id,
    action: entry.action,
    userId: entry.userId?._id || entry.userId,
    userName: entry.userId?.name || "User",
    userRoleAtTime: entry.userRoleAtTime,
    roundNumber: entry.roundNumber,
    submissionVersion: entry.submissionVersion,
    timestamp: entry.timestamp,
    metadata: canSeeFullMetadata
      ? entry.metadata
      : {
          fileName: entry.metadata?.fileName,
          status: entry.metadata?.status,
          referenceId: entry.metadata?.referenceId,
        },
  }));
}

/**
 * Compute authoritative Round 1 readiness state from actual backend state.
 */
function computeRound1Readiness({
  hackathon,
  team,
  submission,
  actorPermission,
  latestApprovalRequest,
}) {
  const memberCount = (team?.members?.length || 0);
  const teamFormed = Boolean(team && memberCount >= 1);

  const r1Entry =
    (submission?.roundSubmissions || []).find((rs) => rs.roundNumber === 1) ||
    (submission?.roundNumber === 1 ? submission : null) ||
    submission;

  const title = String(r1Entry?.title || submission?.title || "").trim();
  const maxTitleLength = hackathon?.submissionConfig?.maxTitleLength || 120;
  const titleValid = Boolean(title && title.length <= maxTitleLength);

  const presFile = r1Entry?.presentationFile?.fileId
    ? r1Entry.presentationFile
    : submission?.presentationFile;
  const presUploaded = Boolean(presFile && presFile.fileId);

  const extractionStatus = presFile?.extraction?.status || "pending";
  const formatValidated = Boolean(
    presUploaded && ["ppt", "pptx", "pdf"].includes(presFile.fileType)
  );

  const authValid = Boolean(
    actorPermission?.isLeader || actorPermission?.isDelegated
  );

  const delegationUsed = Boolean(
    actorPermission?.isDelegated ||
      (latestApprovalRequest &&
        ["awaiting_approval", "approved", "rejected", "submitted"].includes(
          latestApprovalRequest.status
        ))
  );

  const isSubmitted = r1Entry?.status === "submitted" || submission?.status === "submitted";

  let approvalState = "completed";
  let approvalLabel = "Team Leader Approval";
  let approvalDetail = "Direct submission authorized (Team Leader)";
  if (delegationUsed) {
    if (isSubmitted || latestApprovalRequest?.status === "submitted") {
      approvalState = "completed";
      approvalDetail = "Approved & submitted";
    } else if (latestApprovalRequest?.status === "approved") {
      approvalState = "completed";
      approvalDetail = `Approved v${latestApprovalRequest.submissionVersion}`;
    } else if (latestApprovalRequest?.status === "awaiting_approval") {
      approvalState = "pending";
      approvalDetail = "Awaiting Team Leader approval";
    } else if (latestApprovalRequest?.status === "rejected") {
      approvalState = "failed_validation";
      approvalDetail = "Rejected — revisions needed";
    } else {
      approvalState = "action_required";
      approvalDetail = "Approval request required before submit";
    }
  } else if (!actorPermission?.isLeader) {
    approvalState = "action_required";
    approvalDetail = `Only Team Leader (${actorPermission?.leaderName || "Leader"}) can submit`;
  }

  const items = [
    {
      key: "team_formed",
      label: "Team Formation Completed",
      status: teamFormed ? "completed" : "action_required",
      details: teamFormed ? `${team.teamName} (${memberCount} member${memberCount === 1 ? "" : "s"})` : "Team required",
      completed: teamFormed,
    },
    {
      key: "project_title",
      label: "Project Title Added",
      status: titleValid ? "completed" : title ? "failed_validation" : "pending",
      details: titleValid
        ? title
        : title
        ? `Exceeds ${maxTitleLength} chars`
        : "Required in Step 1",
      completed: titleValid,
    },
    {
      key: "presentation_uploaded",
      label: "Idea Presentation Uploaded",
      status: presUploaded ? "completed" : "action_required",
      details: presUploaded
        ? presFile.originalName
        : "Upload PPT, PPTX, or PDF in Step 2",
      completed: presUploaded,
    },
    {
      key: "presentation_validated",
      label: "Presentation Format Validated",
      status: !presUploaded
        ? "pending"
        : formatValidated
        ? "completed"
        : "failed_validation",
      details: !presUploaded
        ? "Awaiting file upload"
        : extractionStatus === "completed"
        ? `${presFile.fileType?.toUpperCase()} verified (${presFile.extraction?.pageCount || 1} pages/slides)`
        : `${presFile.fileType?.toUpperCase()} validated (file preserved)`,
      completed: formatValidated,
    },
    {
      key: "submission_auth",
      label: "Submission Authorization Valid",
      status: authValid ? "completed" : "action_required",
      details: actorPermission?.isLeader
        ? "Team Leader Authority"
        : actorPermission?.isDelegated
        ? "Delegated Access Granted"
        : `Controlled by ${actorPermission?.leaderName || "Team Leader"}`,
      completed: authValid,
    },
    {
      key: "leader_approval",
      label: approvalLabel,
      status: approvalState,
      details: approvalDetail,
      completed: approvalState === "completed",
    },
  ];

  const completedCount = items.filter((i) => i.completed).length;
  return {
    completedCount,
    totalCount: items.length,
    percentage: Math.round((completedCount / items.length) * 100),
    isReady: items.every((i) => i.completed),
    items,
  };
}

module.exports = {
  PERMISSION_SCOPES,
  normalizePermissionScope,
  buildSubmissionHashInput,
  computeSubmissionContentHash,
  computeAuthoritativeApprovalSummary,
  resolveTeamAndLeader,
  resolveRoundForHackathon,
  resolveActorPermission,
  logSubmissionAudit,
  invalidateActiveApprovalsOnEdit,
  getTeamAccessRoster,
  grantDelegatedAccess,
  revokeDelegatedAccess,
  createApprovalRequest,
  listApprovalRequests,
  reviewApprovalRequest,
  sanitizeApprovalRequestForClient,
  getSubmissionAuditTrail,
  computeRound1Readiness,
};
