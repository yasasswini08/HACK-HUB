// =============================================
//   HackHub AI — GitHub Change Request Service
// =============================================
// Handles the lifecycle of student GitHub identity
// change requests: creation with verified proposed ticket,
// duplicate detection signals, organizer review, atomic identity
// transfer upon approval, and auditable logging.
// =============================================

const mongoose = require("mongoose");
const User = require("../models/User");
const GithubChangeRequest = require("../models/GithubChangeRequest");
const AuditLog = require("../models/AuditLog");
const { verifyVerificationTicket } = require("./githubOAuthService");
const { notifyUser } = require("./notificationService");

/**
 * Student submits an account change request.
 */
async function createChangeRequest(studentId, { proposedTicket, reason, ip = "", userAgent = "" }) {
  if (!reason || reason.trim().length < 5) {
    const err = new Error("Please provide a meaningful reason for changing your GitHub account (minimum 5 characters).");
    err.statusCode = 400;
    throw err;
  }

  const student = await User.findById(studentId);
  if (!student) {
    const err = new Error("Student account not found");
    err.statusCode = 404;
    throw err;
  }

  // 1. Verify that proposed GitHub identity is OAuth-authenticated
  const verifiedProposed = verifyVerificationTicket(proposedTicket);

  // 2. Prevent multiple concurrent pending requests
  const existingPending = await GithubChangeRequest.findOne({
    student: studentId,
    status: "pending",
  });
  if (existingPending) {
    const err = new Error("You already have a pending GitHub account change request under review. Wait for organizer decision or cancel your current request.");
    err.statusCode = 400;
    throw err;
  }

  // 3. Prevent requesting change to identical account
  if (student.githubId && String(student.githubId) === String(verifiedProposed.githubId)) {
    const err = new Error("The proposed GitHub account is already your currently linked account.");
    err.statusCode = 400;
    throw err;
  }

  // 4. Duplicate Account Detection Signals (Phase 7)
  const duplicateWarnings = [];

  // Check if another active user is currently using this proposed GitHub ID
  const activeConflict = await User.findOne({
    githubId: verifiedProposed.githubId,
    _id: { $ne: studentId },
  }).select("name email role createdAt");

  if (activeConflict) {
    duplicateWarnings.push(
      `IDENTITY_CONFLICT: Proposed GitHub account (@${verifiedProposed.githubUsername}, ID: ${verifiedProposed.githubId}) ` +
      `is currently linked to another active user (${activeConflict.email}). Approval will fail unless resolved.`
    );
  }

  // Check if this student has had previous requests rejected for this proposed identity
  const previousRejection = await GithubChangeRequest.findOne({
    student: studentId,
    "proposedGithub.id": verifiedProposed.githubId,
    status: "rejected",
  });
  if (previousRejection) {
    duplicateWarnings.push(
      `PREVIOUS_REJECTION: A change request for this proposed account was previously rejected on ${new Date(previousRejection.reviewedAt).toLocaleDateString()}.`
    );
  }

  // Check request frequency (more than 3 requests in 14 days)
  const fourteenDaysAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const recentCount = await GithubChangeRequest.countDocuments({
    student: studentId,
    createdAt: { $gte: fourteenDaysAgo },
  });
  if (recentCount >= 2) {
    duplicateWarnings.push(
      `HIGH_FREQUENCY: Student has submitted ${recentCount + 1} change requests in the last 14 days.`
    );
  }

  // 5. Create Change Request
  const request = await GithubChangeRequest.create({
    student: studentId,
    currentGithub: {
      id: student.githubId || "",
      username: student.githubUsername || "",
      profileUrl: student.githubProfileUrl || "",
      avatarUrl: student.githubAvatarUrl || "",
    },
    proposedGithub: {
      id: String(verifiedProposed.githubId),
      username: verifiedProposed.githubUsername,
      profileUrl: verifiedProposed.githubProfileUrl || `https://github.com/${verifiedProposed.githubUsername}`,
      avatarUrl: verifiedProposed.githubAvatarUrl || "",
      verifiedAt: verifiedProposed.verifiedAt ? new Date(verifiedProposed.verifiedAt) : new Date(),
    },
    reason: reason.trim(),
    status: "pending",
    duplicateWarnings,
    metadata: { ip, userAgent },
  });

  return request;
}

/**
 * Get student's request history.
 */
async function getStudentRequests(studentId) {
  const requests = await GithubChangeRequest.find({ student: studentId })
    .sort({ createdAt: -1 })
    .populate("reviewedBy", "name email role")
    .lean();
  return requests;
}

/**
 * Student cancels a pending request.
 */
async function cancelStudentRequest(requestId, studentId) {
  const request = await GithubChangeRequest.findOne({ _id: requestId, student: studentId });
  if (!request) {
    const err = new Error("Change request not found");
    err.statusCode = 404;
    throw err;
  }
  if (request.status !== "pending") {
    const err = new Error(`Cannot cancel a request that has already been ${request.status}`);
    err.statusCode = 400;
    throw err;
  }

  request.status = "cancelled";
  await request.save();
  return request;
}

/**
 * Organizer queries change requests with filters, search, and counts.
 */
async function getOrganizerRequests({ status, search, page = 1, limit = 50 } = {}) {
  const query = {};
  if (status && ["pending", "approved", "rejected", "cancelled"].includes(status)) {
    query.status = status;
  }

  const [pendingCount, approvedCount, rejectedCount, cancelledCount] = await Promise.all([
    GithubChangeRequest.countDocuments({ status: "pending" }),
    GithubChangeRequest.countDocuments({ status: "approved" }),
    GithubChangeRequest.countDocuments({ status: "rejected" }),
    GithubChangeRequest.countDocuments({ status: "cancelled" }),
  ]);

  let requests = await GithubChangeRequest.find(query)
    .sort({ createdAt: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .populate("student", "name email role githubUsername githubId")
    .populate("reviewedBy", "name email role")
    .lean();

  if (search && search.trim()) {
    const term = search.trim().toLowerCase();
    requests = requests.filter((r) => {
      const studentName = r.student?.name?.toLowerCase() || "";
      const studentEmail = r.student?.email?.toLowerCase() || "";
      const currentHandle = r.currentGithub?.username?.toLowerCase() || "";
      const proposedHandle = r.proposedGithub?.username?.toLowerCase() || "";
      const reason = r.reason?.toLowerCase() || "";
      return (
        studentName.includes(term) ||
        studentEmail.includes(term) ||
        currentHandle.includes(term) ||
        proposedHandle.includes(term) ||
        reason.includes(term)
      );
    });
  }

  return {
    requests,
    counts: {
      pending: pendingCount,
      approved: approvedCount,
      rejected: rejectedCount,
      cancelled: cancelledCount,
      total: pendingCount + approvedCount + rejectedCount + cancelledCount,
    },
  };
}

/**
 * Organizer approves or rejects a change request.
 */
async function reviewChangeRequest(requestId, reviewerId, { decision, decisionReason = "" }) {
  if (!decision || !["approve", "reject"].includes(decision)) {
    const err = new Error("Decision must be either 'approve' or 'reject'");
    err.statusCode = 400;
    throw err;
  }

  if (decision === "reject" && (!decisionReason || decisionReason.trim().length < 3)) {
    const err = new Error("Please provide a reason for rejecting this change request.");
    err.statusCode = 400;
    throw err;
  }

  const request = await GithubChangeRequest.findById(requestId);
  if (!request) {
    const err = new Error("Change request not found");
    err.statusCode = 404;
    throw err;
  }

  if (request.status !== "pending") {
    const err = new Error(`This request has already been ${request.status} and cannot be reviewed again.`);
    err.statusCode = 400;
    throw err;
  }

  const student = await User.findById(request.student);
  if (!student) {
    const err = new Error("Student associated with this request no longer exists");
    err.statusCode = 404;
    throw err;
  }

  const reviewer = await User.findById(reviewerId);

  if (decision === "approve") {
    // 1. Re-check that proposed GitHub ID is not actively linked to another user (anti-race condition)
    const conflict = await User.findOne({
      githubId: request.proposedGithub.id,
      _id: { $ne: student._id },
    });
    if (conflict) {
      const err = new Error(
        `Approval failed: Proposed GitHub account (@${request.proposedGithub.username}) ` +
        `is currently linked to another user (${conflict.email}). Resolve the conflict first.`
      );
      err.statusCode = 409;
      throw err;
    }

    // 2. Atomically update student's verified GitHub identity
    student.githubId = request.proposedGithub.id;
    student.githubUsername = request.proposedGithub.username;
    student.githubProfileUrl = request.proposedGithub.profileUrl;
    student.githubAvatarUrl = request.proposedGithub.avatarUrl;
    student.githubVerified = true;
    student.githubVerifiedAt = new Date();
    await student.save();

    // 3. Mark request as approved
    request.status = "approved";
    request.reviewedBy = reviewerId;
    request.reviewedAt = new Date();
    request.decisionReason = decisionReason || "Approved by organizer";
    await request.save();

    // 4. Record Audit Log
    try {
      await AuditLog.create({
        actor: reviewerId,
        action: "GITHUB_ACCOUNT_CHANGE_APPROVED",
        details: {
          requestId: request._id,
          studentId: student._id,
          oldGithubId: request.currentGithub.id,
          oldGithubUsername: request.currentGithub.username,
          newGithubId: request.proposedGithub.id,
          newGithubUsername: request.proposedGithub.username,
          decisionReason: request.decisionReason,
        },
      });
    } catch (_) {}

    // 5. Notify student
    try {
      await notifyUser({
        recipient: student._id,
        title: "GitHub Account Change Approved",
        message: `Your request to link GitHub account @${request.proposedGithub.username} has been approved.`,
        type: "system",
      });
    } catch (_) {}

    return { success: true, message: "Change request approved successfully", request };
  } else {
    // Reject decision
    request.status = "rejected";
    request.reviewedBy = reviewerId;
    request.reviewedAt = new Date();
    request.decisionReason = decisionReason.trim();
    await request.save();

    // Record Audit Log
    try {
      await AuditLog.create({
        actor: reviewerId,
        action: "GITHUB_ACCOUNT_CHANGE_REJECTED",
        details: {
          requestId: request._id,
          studentId: student._id,
          currentGithubUsername: request.currentGithub.username,
          proposedGithubUsername: request.proposedGithub.username,
          decisionReason: request.decisionReason,
        },
      });
    } catch (_) {}

    // Notify student
    try {
      await notifyUser({
        recipient: student._id,
        title: "GitHub Account Change Request Rejected",
        message: `Your request to change your GitHub account was rejected: ${decisionReason.trim()}`,
        type: "system",
      });
    } catch (_) {}

    return { success: true, message: "Change request rejected", request };
  }
}

module.exports = {
  createChangeRequest,
  getStudentRequests,
  cancelStudentRequest,
  getOrganizerRequests,
  reviewChangeRequest,
};
