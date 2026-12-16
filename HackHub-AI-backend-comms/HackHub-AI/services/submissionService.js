// =============================================
//      HackHub AI — Submission Service
// =============================================
// This service contains ALL business logic for
// project submissions.
//
// Follows the same layered pattern as:
//   services/teamFormationService.js
//
// The controller (submissionController.js) is
// kept thin — it validates HTTP input, checks
// ownership, calls this service, and returns
// the response.
//
// Exported functions:
//   1. createOrUpdateDraft(hackathonId, studentId, data)
//      → Create a draft if none exists.
//      → Update the existing draft if it does.
//      → Increment version on every save.
//
//   2. submitProject(hackathonId, studentId)
//      → Lock in the final submission.
//      → Set status = "submitted", submittedAt = now.
//      → Increment version.
//
//   3. getSubmission(hackathonId, studentId)
//      → Find and return the team's submission.
//
// Validation Gates (shared across all functions):
//   GATE 1: Hackathon exists
//   GATE 2: teamsFormed === true
//   GATE 3: hackathon.status === "ongoing"
//   GATE 4: submissionStatus === "open"    (skipped for getSubmission)
//   GATE 5: Per-round submissionStatus === "open" (skipped for getSubmission)
//   GATE 6: Student belongs to a team
// =============================================

const crypto = require("crypto");
const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const User = require("../models/User");
const ReviewRound = require("../models/ReviewRound");
const SubmissionVersion = require("../models/SubmissionVersion");
const SubmissionDelegation = require("../models/SubmissionDelegation");
const SubmissionApprovalRequest = require("../models/SubmissionApprovalRequest");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const {
  validatePresentationUpload,
  validateSupportingUpload,
  storeSubmissionFile,
  readSubmissionFileBuffer,
  deleteStoredFileIfExists,
  storePresentationPreviewAssets,
  readPresentationPreviewManifest,
  readPresentationPreviewAssetBuffer,
  deletePresentationPreviewAssets,
  MIME_BY_TYPE,
} = require("../utils/submissionFileStorage");
const { processPresentationDocument } = require("../utils/documentProcessor");
const {
  PREVIEW_RENDERER_VERSION,
  generatePresentationPreviewAssets,
} = require("../utils/presentationPreviewRenderer");
const {
  buildSubmissionHashInput,
  computeSubmissionContentHash,
  resolveActorPermission,
  logSubmissionAudit,
  invalidateActiveApprovalsOnEdit,
} = require("./submissionAuthorizationService");

// =============================================
// HELPER: formatWindowTime & evaluateSubmissionAvailability
// =============================================
const formatWindowTime = (d, tz) => {
  if (!d) return "";
  const dateObj = d instanceof Date ? d : new Date(d);
  if (isNaN(dateObj.getTime())) return String(d);
  const targetTz = tz || "UTC";
  try {
    const primary = dateObj.toLocaleString("en-US", {
      timeZone: targetTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
      timeZoneName: "short",
    });

    if (targetTz === "UTC") {
      const istFormatted = dateObj.toLocaleString("en-US", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true,
      });
      return `${primary} (${istFormatted} IST)`;
    }

    return primary;
  } catch (_) {}
  return dateObj.toLocaleString();
};

const evaluateSubmissionAvailability = (targetRound, hackathon, now = new Date()) => {
  const current = now instanceof Date ? now : new Date(now);
  const currentTime = current.getTime();

  if (!targetRound) {
    return {
      isOpen: false,
      statusCode: 404,
      roundState: "draft",
      reason: "ROUND_NOT_FOUND",
      message: "Review round not found for this hackathon.",
    };
  }

  // Round lifecycle: must be active (or explicitly scheduled for future opening display)
  if (targetRound.status !== "active") {
    const startMs = targetRound.startAt ? new Date(targetRound.startAt).getTime() : null;
    if (targetRound.autoOpenOnSchedule && startMs && currentTime < startMs) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "scheduled",
        reason: "WINDOW_NOT_OPEN",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are scheduled and will open on ${formatWindowTime(targetRound.startAt, tz)}.`,
        opensAt: targetRound.startAt,
      };
    }
    return {
      isOpen: false,
      statusCode: 400,
      roundState: targetRound.status === "completed" ? "closed" : "draft",
      reason: "ROUND_NOT_ACTIVE",
      message: `Round ${targetRound.roundNumber} ("${targetRound.title}") is not active. Submissions are only accepted when the round is active.`,
    };
  }

  // Round start time gate: cannot submit before submission window opens
  if (targetRound.startAt) {
    const startTime = new Date(targetRound.startAt).getTime();
    if (currentTime < startTime) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "scheduled",
        reason: "WINDOW_NOT_OPEN",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") have not opened yet. Window opens on ${formatWindowTime(targetRound.startAt, tz)}.`,
        opensAt: targetRound.startAt,
      };
    }
  }

  // Round deadline enforcement
  const deadline = targetRound.deadline || targetRound.endAt;
  if (deadline) {
    const deadlineTime = new Date(deadline).getTime();
    if (currentTime > deadlineTime) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || "Asia/Kolkata";
      return {
        isOpen: false,
        statusCode: 400,
        roundState: "closed",
        reason: "DEADLINE_PASSED",
        message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") closed on ${formatWindowTime(deadline, tz)}. The deadline has passed.`,
        closedAt: deadline,
      };
    }
  }

  // Submission window: must be open
  if (targetRound.submissionStatus !== "open") {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "ROUND_SUBMISSIONS_CLOSED",
      message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are currently closed. Wait for the Organizer to open submissions.`,
    };
  }

  // Global hackathon submission gate
  if (hackathon && hackathon.submissionStatus !== "open") {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "PORTAL_CLOSED",
      message: "The submission portal is currently closed. Wait for the Organizer to open submissions.",
    };
  }

  // Global hackathon status gate
  if (hackathon && !["open", "ongoing", "reviewing"].includes(hackathon.status)) {
    return {
      isOpen: false,
      statusCode: 400,
      roundState: "closed",
      reason: "HACKATHON_NOT_OPEN",
      message: `Submissions are only accepted when hackathon status is "open", "ongoing", or "reviewing". Current status: "${hackathon.status}".`,
    };
  }

  return {
    isOpen: true,
    statusCode: 200,
    roundState: "open",
    reason: "OPEN",
    message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are open.`,
  };
};



// =============================================
// HELPER: runGates(hackathonId, studentId, options)
// =============================================
// Runs the validation gates shared by
// createOrUpdateDraft and submitProject.
//
// Returns: { hackathon, registration, team }
// Throws:  Error with .statusCode attached
//
// Options:
//   checkSubmissionWindow (default: true)
//   → When false, skips GATE 4 and GATE 5.
//   → Used by getSubmission so a team can still
const runGates = async (hackathonId, studentId, options = {}) => {
  const { checkSubmissionWindow = true, roundId = null, roundNumber = null } = options;

  // ------------------------------------------
  // GATE 1: Hackathon must exist
  // ------------------------------------------
  const hackathon = await Hackathon.findById(hackathonId);

  if (!hackathon) {
    const err = new Error("Hackathon not found");
    err.statusCode = 404;
    throw err;
  }

  // ------------------------------------------
  // GATE 1b: Student GitHub Verification check
  // ------------------------------------------
  const User = require("../models/User");
  const student = await User.findById(studentId);
  if (!student) {
    const err = new Error("Student account not found");
    err.statusCode = 404;
    throw err;
  }
  if (student.role === "student" && !student.githubVerified && !student.githubId) {
    const err = new Error(
      "GitHub account verification is required before submitting. Please connect and verify your GitHub account in Settings."
    );
    err.statusCode = 403;
    throw err;
  }

  // ------------------------------------------
  // GATE 2: Teams must be formed or round active
  // ------------------------------------------
  if (!hackathon.teamsFormed) {
    // If the hackathon or review round is active with open submissions, teams are permitted
    if (
      hackathon.status === "ongoing" ||
      hackathon.status === "reviewing" ||
      hackathon.submissionStatus === "open" ||
      (!hackathon.minTeamSize || hackathon.minTeamSize <= 1)
    ) {
      hackathon.teamsFormed = true;
      await hackathon.save();
    } else {
      const err = new Error(
        "Submissions are not yet open. Teams have not been formed for this hackathon."
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 3: Hackathon status check
  // ------------------------------------------
  if (!["open", "ongoing", "reviewing"].includes(hackathon.status)) {
    const err = new Error(
      `Submissions are only accepted when hackathon status is "open", "ongoing", or "reviewing". ` +
      `Current status: "${hackathon.status}".`
    );
    err.statusCode = 400;
    throw err;
  }
  if (hackathon.status === "open") {
    hackathon.status = "ongoing";
    await hackathon.save();
  }

  // ------------------------------------------
  // Resolve Target Round
  // ------------------------------------------
  const ReviewRound = require("../models/ReviewRound");
  let targetRound = null;

  if (roundId) {
    targetRound = await ReviewRound.findOne({ _id: roundId, hackathon: hackathonId });
  } else if (roundNumber) {
    targetRound = await ReviewRound.findOne({ roundNumber, hackathon: hackathonId });
  } else if (hackathon.currentReviewRound) {
    targetRound = await ReviewRound.findById(hackathon.currentReviewRound);
  } else {
    // Look for active round with open submissions, or the first active round, or round 1
    targetRound = await ReviewRound.findOne({ hackathon: hackathonId, status: "active", submissionStatus: "open" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId, status: "active" }) ||
      await ReviewRound.findOne({ hackathon: hackathonId, roundNumber: 1 });
  }

  if (checkSubmissionWindow) {
    try {
      const { reconcileRoundWindowState } = require("./reviewRoundService");
      if (targetRound && typeof reconcileRoundWindowState === "function") {
        await reconcileRoundWindowState(targetRound, hackathon, new Date());
      }
    } catch (_) {}
    const availability = evaluateSubmissionAvailability(targetRound, hackathon, new Date());
    if (!availability.isOpen) {
      if (availability.reason === "DEADLINE_PASSED" && targetRound?._id) {
        try {
          const { autoCloseExpiredSubmissionWindow } = require("./roundTimerService");
          autoCloseExpiredSubmissionWindow(targetRound._id).catch(() => {});
        } catch (_) {}
      }
      const err = new Error(availability.message);
      err.statusCode = availability.statusCode || 400;
      err.reason = availability.reason;
      if (availability.opensAt) err.opensAt = availability.opensAt;
      if (availability.closedAt) err.closedAt = availability.closedAt;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 6: Student must belong to a registered team
  // ------------------------------------------
  const registration = await Registration.findOne({
    student: studentId,
    hackathon: hackathonId,
    status: "registered",
  }).populate("team");

  if (!registration) {
    const err = new Error("You are not registered for this hackathon.");
    err.statusCode = 403;
    throw err;
  }

  if (!registration.team) {
    if (!hackathon.minTeamSize || hackathon.minTeamSize <= 1) {
      const student = await User.findById(studentId);
      const teamCount = await Team.countDocuments({ hackathon: hackathonId });
      const autoInviteCode = await generateUniqueInviteCode(hackathonId);
      const autoTeam = await Team.create({
        hackathon: hackathonId,
        teamNumber: teamCount + 1,
        teamName: `${student?.name || "Student"} (Solo)`,
        members: [studentId],
        formationMode: "manual",
        formedByAI: false,
        isSoloTeam: true,
        createdBy: studentId,
        leader: studentId,
        status: "active",
        currentQualifiedRound: 1,
        inviteCode: autoInviteCode,
        inviteCodeStatus: "active",
        inviteCodeCreatedAt: new Date(),
      });
      registration.team = autoTeam;
      await Registration.findByIdAndUpdate(registration._id, { team: autoTeam._id });
    } else {
      const err = new Error(
        "You have not been assigned to a team yet. Team formation may still be in progress."
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // ------------------------------------------
  // GATE 7: Student must be a member of their team
  // ------------------------------------------
  const team = await Team.findById(registration.team._id);

  if (!team) {
    const err = new Error(
      "Your assigned team could not be found. Please contact the Organizer."
    );
    err.statusCode = 404;
    throw err;
  }

  const isMember = team.members.some(
    (memberId) => (memberId?._id ? memberId._id.toString() : memberId?.toString()) === studentId.toString()
  );

  if (!isMember) {
    const err = new Error(
      "You are not listed as a member of your assigned team. Please contact the Organizer."
    );
    err.statusCode = 403;
    throw err;
  }

  // ------------------------------------------
  // GATE 7b: Team Leader & Scoped Delegation Permissions
  // ------------------------------------------
  const resolvedRoundNum = targetRound ? targetRound.roundNumber : Number(roundNumber || 1);
  const actorPermission = await resolveActorPermission(
    hackathonId,
    team,
    studentId,
    resolvedRoundNum
  );

  if (options.requireLeader === true && !actorPermission.isLeader) {
    const err = new Error(
      `Only the authorized Team Leader (${actorPermission.leaderName}) can perform this action.`
    );
    err.statusCode = 403;
    throw err;
  }

  if (options.requireWriteAccess !== false && options.requireLeader !== false && !actorPermission.canEditDraft) {
    const err = new Error(
      `Only your Team Leader (${actorPermission.leaderName}) or an authorized delegated member can prepare or modify this round submission.`
    );
    err.statusCode = 403;
    throw err;
  }

  // ------------------------------------------
  // GATE 8: Qualification Eligibility for target round
  // ------------------------------------------
  if (targetRound) {
    const qualifiedRound = team.currentQualifiedRound || 1;

    // Check if team was eliminated
    if (team.status === "eliminated") {
      const err = new Error(
        `Your team has been eliminated and cannot submit to Round ${targetRound.roundNumber}.`
      );
      err.statusCode = 403;
      throw err;
    }

    // Check round number against team's qualified round
    if (targetRound.roundNumber > qualifiedRound) {
      const err = new Error(
        `Your team is not qualified for Round ${targetRound.roundNumber} ("${targetRound.title}"). ` +
        `You must complete and qualify in Round ${targetRound.roundNumber - 1} first.`
      );
      err.statusCode = 403;
      throw err;
    }

    // Check if marked not_qualified for any previous round
    const prevStanding = (team.roundStatus || []).find(
      (rs) => rs.roundNumber === targetRound.roundNumber - 1
    );
    if (prevStanding && prevStanding.status === "not_qualified") {
      const err = new Error(
        `Your team did not qualify for Round ${targetRound.roundNumber}.`
      );
      err.statusCode = 403;
      throw err;
    }
  }

  // All gates passed — return what the caller needs
  return { hackathon, registration, team, targetRound, actorPermission };
};


// Helper: infer normalized file type extension safely from metadata
function inferFileTypeFromMeta(fileMeta = {}) {
  const explicit = String(fileMeta?.fileType || "").toLowerCase().trim();
  if (explicit) return explicit;
  const name = String(fileMeta?.storedName || fileMeta?.originalName || "").toLowerCase().trim();
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx >= 0 && dotIdx < name.length - 1) {
    return name.slice(dotIdx + 1);
  }
  const mime = String(fileMeta?.mimeType || "").toLowerCase();
  if (mime.includes("presentationml")) return "pptx";
  if (mime.includes("ms-powerpoint")) return "ppt";
  if (mime.includes("pdf")) return "pdf";
  return "";
}

function buildPreviewSummaryMetadata(manifest) {
  if (!manifest) return null;
  return {
    status: manifest.status || "failed",
    format: manifest.format || "unknown",
    renderer: manifest.renderer || "none",
    rendererVersion: manifest.rendererVersion || PREVIEW_RENDERER_VERSION,
    slideCount: Number(manifest.slideCount || 0),
    width: Number(manifest.width || 960),
    height: Number(manifest.height || 540),
    documentVersion: Number(manifest.documentVersion || 1),
    warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
    errorMessage: manifest.errorMessage || "",
    generatedAt: manifest.generatedAt || new Date().toISOString(),
  };
}

// Helper: generate & persist separate preview assets without altering the original file
async function generateAndPersistPreviewForFile({ hackathonId, teamId, fileMeta, buffer }) {
  const fileType = inferFileTypeFromMeta(fileMeta);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));
  if (!["pptx", "ppt", "pdf"].includes(fileType)) {
    return null;
  }

  try {
    const rendered = await generatePresentationPreviewAssets(fileType, buffer);
    const format =
      rendered.status === "ready"
        ? rendered.renderer === "native_pdf" || rendered.renderer === "libreoffice_pdf"
          ? "pdf"
          : "svg_slides"
        : fileType;

    const manifest = {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || MIME_BY_TYPE[fileType] || "application/octet-stream",
      sizeBytes: Number(fileMeta.sizeBytes || (Buffer.isBuffer(buffer) ? buffer.length : 0)),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: rendered.status,
      format,
      renderer: rendered.renderer || "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: Number(rendered.slideCount || 0),
      width: Number(rendered.width || 960),
      height: Number(rendered.height || 540),
      slides: (rendered.slides || []).map((s) => ({
        slideNumber: s.slideNumber,
        assetName: s.assetName || `slide-${s.slideNumber}.svg`,
        title: s.title || "",
        hasNotes: Boolean(s.hasNotes),
      })),
      warnings: rendered.warnings || [],
      errorMessage: rendered.errorMessage || "",
      generatedAt: new Date().toISOString(),
    };

    const slideAssets = (rendered.slides || []).map((s) => ({
      assetName: s.assetName || `slide-${s.slideNumber}.svg`,
      buffer: s.buffer,
      svg: s.svg,
    }));

    await storePresentationPreviewAssets(hackathonId, teamId, fileMeta.fileId, docVersion, {
      manifest,
      slideAssets,
      pdfBuffer: rendered.pdfBuffer || null,
    });

    return manifest;
  } catch (err) {
    const failedManifest = {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || "",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "failed",
      format: fileType,
      renderer: "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      warnings: [],
      errorMessage: err?.message || "Failed to generate presentation preview.",
      generatedAt: new Date().toISOString(),
    };
    try {
      await storePresentationPreviewAssets(hackathonId, teamId, fileMeta.fileId, docVersion, {
        manifest: failedManifest,
        slideAssets: [],
      });
    } catch (_ignore) {
      // Do not fail upload or request on preview persistence errors
    }
    return failedManifest;
  }
}

// Helper: safe file deletion when no historical version or active approval references it
async function cleanupUnreferencedStoredFile(hackathonId, teamId, storedName, oldFileMeta = null) {
  if (!storedName) return;
  const usedInVersion = await SubmissionVersion.exists({
    hackathon: hackathonId,
    team: teamId,
    $or: [
      { "presentationFile.storedName": storedName },
      { "supportingDocuments.storedName": storedName },
    ],
  });
  if (usedInVersion) return;

  const usedInApproval = await SubmissionApprovalRequest.exists({
    hackathon: hackathonId,
    team: teamId,
    status: { $in: ["awaiting_approval", "approved", "submitted"] },
    $or: [
      { "snapshot.presentationFile.storedName": storedName },
      { "snapshot.supportingDocuments.storedName": storedName },
    ],
  });
  if (usedInApproval) return;

  await deleteStoredFileIfExists(hackathonId, teamId, storedName);
  if (oldFileMeta?.fileId) {
    await deletePresentationPreviewAssets(
      hackathonId,
      teamId,
      oldFileMeta.fileId,
      oldFileMeta.documentVersion || 1
    );
  }
}

// Helper: assert submission is writable (not evaluated, and if previously submitted respects resubmissionPolicy)
function assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound) {
  const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
  const isEvaluatedOnTeam =
    teamRound &&
    ["qualified", "not_qualified", "evaluated", "disqualified"].includes(
      teamRound.status || teamRound.qualificationStatus
    );
  const isEvaluatedOnSubmission =
    prevEntry &&
    prevEntry.status === "submitted" &&
    ["qualified", "not_qualified"].includes(prevEntry.qualificationStatus);

  if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
    const err = new Error(
      `Round ${roundNum} has already been finalized and evaluated. Changes are not permitted.`
    );
    err.statusCode = 400;
    throw err;
  }

  if (prevEntry && prevEntry.status === "submitted") {
    const policy = targetRound?.resubmissionPolicy || { allowResubmission: true, maxAttempts: 3 };
    if (policy.allowResubmission === false) {
      const err = new Error(
        `Submission for Round ${roundNum} is locked and resubmissions are disabled.`
      );
      err.statusCode = 400;
      throw err;
    }
    const attempts = prevEntry.submissionAttemptCount || 1;
    const maxAttempts = Number(policy.maxAttempts || 3);
    if (attempts >= maxAttempts) {
      const err = new Error(
        `Maximum submission attempts (${maxAttempts}) reached for Round ${roundNum}.`
      );
      err.statusCode = 400;
      throw err;
    }
  }
}

// Helper: normalize optional external references list
function normalizeExternalReferences(refs) {
  if (!Array.isArray(refs)) return [];
  return refs
    .map((r) => ({
      label: typeof r?.label === "string" ? r.label.trim().slice(0, 100) : "",
      url: typeof r?.url === "string" ? r.url.trim().slice(0, 500) : "",
      category: typeof r?.category === "string" ? r.category.trim().slice(0, 60) : "reference",
    }))
    .filter((r) => r.url || r.label);
}


// =============================================
// 1. createOrUpdateDraft
// =============================================
const createOrUpdateDraft = async (hackathonId, studentId, data = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const {
    title,
    projectTitle,
    description,
    additionalExplanation,
    githubLink,
    demoLink,
    presentationLink,
    videoLink,
    attachments,
    problemStatementText,
    proposedSolution,
    coreInnovation,
    expectedImpact,
    pitchDeckUrl,
    ideaDocumentUrl,
    architectureDocumentUrl,
    implementationApproach,
    techStack,
    modelDetails,
    externalReferences,
  } = data;

  const existingSubmission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(data?.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;
  const maxTitleLength = hackathon.submissionConfig?.maxTitleLength || 120;

  const norm = (v) => (typeof v === "string" ? v.trim() : "");
  const normStack = (v) => {
    if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [];
  };

  const incomingTitle = title !== undefined ? title : projectTitle;
  const incomingDesc = description !== undefined ? description : additionalExplanation;

  let resolvedDescription = norm(incomingDesc);
  const pText = norm(problemStatementText);
  const pSol = norm(proposedSolution);
  const pInnov = norm(coreInnovation);
  const pImpact = norm(expectedImpact);
  if (!resolvedDescription && roundNum !== 1 && (pSol || pText)) {
    const parts = [];
    if (pText) parts.push(`Problem Statement: ${pText}`);
    if (pSol) parts.push(`Proposed Solution: ${pSol}`);
    if (pInnov) parts.push(`Core Innovation & Expected Impact: ${pInnov}`);
    resolvedDescription = parts.join("\n\n");
  }

  const resolvedPitchDeck = norm(pitchDeckUrl) || norm(presentationLink);
  const resolvedPresentation = norm(presentationLink) || norm(pitchDeckUrl);

  // ------------------------------------------
  // CREATE: No submission exists yet
  // ------------------------------------------
  if (!existingSubmission) {
    const resolvedTitle = norm(incomingTitle);
    if (!resolvedTitle) {
      const err = new Error("Project title is required to create a draft.");
      err.statusCode = 400;
      throw err;
    }
    if (resolvedTitle.length > maxTitleLength) {
      const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
      err.statusCode = 400;
      throw err;
    }

    const extRefs = normalizeExternalReferences(externalReferences);
    const contentHash = computeSubmissionContentHash({
      title: resolvedTitle,
      description: resolvedDescription,
      externalReferences: extRefs,
      pitchDeckUrl: resolvedPitchDeck,
      presentationLink: resolvedPresentation,
      githubLink: norm(githubLink),
      demoLink: norm(demoLink),
      videoLink: norm(videoLink),
      techStack: normStack(techStack),
      implementationApproach: norm(implementationApproach),
    });

    const roundEntry = {
      round: roundObjId,
      roundNumber: roundNum,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: norm(githubLink),
      demoLink: norm(demoLink),
      presentationLink: resolvedPresentation,
      videoLink: norm(videoLink),
      problemStatementText: pText,
      proposedSolution: pSol,
      coreInnovation: pInnov,
      expectedImpact: pImpact,
      pitchDeckUrl: resolvedPitchDeck,
      ideaDocumentUrl: norm(ideaDocumentUrl),
      architectureDocumentUrl: norm(architectureDocumentUrl),
      implementationApproach: norm(implementationApproach),
      techStack: normStack(techStack),
      modelDetails: norm(modelDetails),
      attachments: attachments || [],
      externalReferences: extRefs,
      presentationFile: null,
      supportingDocuments: [],
      status: "draft",
      approvalStatus: "draft",
      qualificationStatus: "pending",
      submissionAttemptCount: 0,
      contentHash,
      version: 1,
      submittedBy: studentId,
      submittedAt: null,
    };

    const submission = await Submission.create({
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      roundNumber: roundNum,
      submittedBy: studentId,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: norm(githubLink),
      demoLink: norm(demoLink),
      presentationLink: resolvedPresentation,
      videoLink: norm(videoLink),
      problemStatementText: pText,
      proposedSolution: pSol,
      coreInnovation: pInnov,
      expectedImpact: pImpact,
      pitchDeckUrl: resolvedPitchDeck,
      ideaDocumentUrl: norm(ideaDocumentUrl),
      architectureDocumentUrl: norm(architectureDocumentUrl),
      implementationApproach: norm(implementationApproach),
      techStack: normStack(techStack),
      modelDetails: norm(modelDetails),
      attachments: attachments || [],
      externalReferences: extRefs,
      contentHash,
      status: "draft",
      approvalStatus: "draft",
      version: 1,
      roundSubmissions: [roundEntry],
    });

    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      userId: studentId,
      userRoleAtTime: actorPermission.effectiveRole,
      action: "DRAFT_CREATED",
      submissionVersion: 1,
      metadata: { title: resolvedTitle },
    });

    return {
      action: "created",
      submission,
    };
  }

  // ------------------------------------------
  // UPDATE: Submission already exists
  // ------------------------------------------
  const roundSubmissions = existingSubmission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex(
    (rs) => rs.roundNumber === roundNum
  );
  const prevRound = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;

  assertRoundEditableForDraft(team, prevRound, roundNum, targetRound);

  const resolvedTitle =
    incomingTitle !== undefined
      ? norm(incomingTitle)
      : prevRound
      ? prevRound.title
      : existingSubmission.title;

  if (!resolvedTitle) {
    const err = new Error("Project title cannot be empty.");
    err.statusCode = 400;
    throw err;
  }
  if (resolvedTitle.length > maxTitleLength) {
    const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
    err.statusCode = 400;
    throw err;
  }

  const nextDesc =
    incomingDesc !== undefined || (roundNum !== 1 && (pSol || pText))
      ? resolvedDescription
      : prevRound
      ? prevRound.description
      : existingSubmission.description;

  const nextExtRefs =
    externalReferences !== undefined
      ? normalizeExternalReferences(externalReferences)
      : prevRound?.externalReferences || existingSubmission.externalReferences || [];

  const nextPresFile = prevRound?.presentationFile?.fileId
    ? prevRound.presentationFile
    : existingSubmission.presentationFile || null;

  const nextSupportingDocs =
    prevRound?.supportingDocuments?.length
      ? prevRound.supportingDocuments
      : existingSubmission.supportingDocuments || [];

  const nextVersion = prevRound ? (prevRound.version || 1) + 1 : (existingSubmission.version || 1) + 1;

  const updatedRoundEntry = {
    round: roundObjId,
    roundNumber: roundNum,
    title: resolvedTitle,
    description: nextDesc,
    githubLink:
      githubLink !== undefined
        ? norm(githubLink)
        : prevRound
        ? prevRound.githubLink
        : existingSubmission.githubLink,
    demoLink:
      demoLink !== undefined
        ? norm(demoLink)
        : prevRound
        ? prevRound.demoLink
        : existingSubmission.demoLink,
    presentationLink:
      presentationLink !== undefined || pitchDeckUrl !== undefined
        ? resolvedPresentation
        : prevRound
        ? prevRound.presentationLink
        : existingSubmission.presentationLink,
    videoLink:
      videoLink !== undefined
        ? norm(videoLink)
        : prevRound
        ? prevRound.videoLink
        : existingSubmission.videoLink,
    problemStatementText:
      problemStatementText !== undefined
        ? pText
        : prevRound?.problemStatementText || existingSubmission.problemStatementText || "",
    proposedSolution:
      proposedSolution !== undefined
        ? pSol
        : prevRound?.proposedSolution || existingSubmission.proposedSolution || "",
    coreInnovation:
      coreInnovation !== undefined
        ? pInnov
        : prevRound?.coreInnovation || existingSubmission.coreInnovation || "",
    expectedImpact:
      expectedImpact !== undefined
        ? pImpact
        : prevRound?.expectedImpact || existingSubmission.expectedImpact || "",
    pitchDeckUrl:
      pitchDeckUrl !== undefined || presentationLink !== undefined
        ? resolvedPitchDeck
        : prevRound?.pitchDeckUrl || existingSubmission.pitchDeckUrl || "",
    ideaDocumentUrl:
      ideaDocumentUrl !== undefined
        ? norm(ideaDocumentUrl)
        : prevRound?.ideaDocumentUrl || existingSubmission.ideaDocumentUrl || "",
    architectureDocumentUrl:
      architectureDocumentUrl !== undefined
        ? norm(architectureDocumentUrl)
        : prevRound?.architectureDocumentUrl || existingSubmission.architectureDocumentUrl || "",
    implementationApproach:
      implementationApproach !== undefined
        ? norm(implementationApproach)
        : prevRound?.implementationApproach || existingSubmission.implementationApproach || "",
    techStack:
      techStack !== undefined
        ? normStack(techStack)
        : prevRound?.techStack || existingSubmission.techStack || [],
    modelDetails:
      modelDetails !== undefined
        ? norm(modelDetails)
        : prevRound?.modelDetails || existingSubmission.modelDetails || "",
    attachments:
      attachments !== undefined
        ? attachments
        : prevRound
        ? prevRound.attachments
        : existingSubmission.attachments,
    presentationFile: nextPresFile,
    supportingDocuments: nextSupportingDocs,
    externalReferences: nextExtRefs,
    submissionAttemptCount: prevRound?.submissionAttemptCount || 0,
    status: "draft",
    approvalStatus: prevRound?.approvalStatus || existingSubmission.approvalStatus || "draft",
    qualificationStatus: prevRound ? prevRound.qualificationStatus : "pending",
    version: nextVersion,
    submittedBy: studentId,
    submittedAt: null,
  };

  const newContentHash = computeSubmissionContentHash(
    buildSubmissionHashInput(updatedRoundEntry, existingSubmission)
  );
  const oldContentHash = prevRound
    ? computeSubmissionContentHash(buildSubmissionHashInput(prevRound, existingSubmission))
    : existingSubmission.contentHash || "";
  const contentChanged = !prevRound || newContentHash !== oldContentHash;

  if (!contentChanged) {
    return {
      action: "unchanged",
      submission: existingSubmission,
    };
  }

  updatedRoundEntry.approvalStatus = "draft";
  updatedRoundEntry.contentHash = newContentHash;

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx] = updatedRoundEntry;
  } else {
    roundSubmissions.push(updatedRoundEntry);
  }

  const updates = {
    round: roundObjId,
    roundNumber: roundNum,
    submittedBy: studentId,
    status: "draft",
    approvalStatus: "draft",
    contentHash: newContentHash,
    roundSubmissions,
  };
  updates.title = updatedRoundEntry.title;
  updates.description = updatedRoundEntry.description;
  if (githubLink !== undefined) updates.githubLink = updatedRoundEntry.githubLink;
  if (demoLink !== undefined) updates.demoLink = updatedRoundEntry.demoLink;
  if (presentationLink !== undefined || pitchDeckUrl !== undefined) {
    updates.presentationLink = updatedRoundEntry.presentationLink;
    updates.pitchDeckUrl = updatedRoundEntry.pitchDeckUrl;
  }
  if (videoLink !== undefined) updates.videoLink = updatedRoundEntry.videoLink;
  if (problemStatementText !== undefined) updates.problemStatementText = updatedRoundEntry.problemStatementText;
  if (proposedSolution !== undefined) updates.proposedSolution = updatedRoundEntry.proposedSolution;
  if (coreInnovation !== undefined) updates.coreInnovation = updatedRoundEntry.coreInnovation;
  if (expectedImpact !== undefined) updates.expectedImpact = updatedRoundEntry.expectedImpact;
  if (ideaDocumentUrl !== undefined) updates.ideaDocumentUrl = updatedRoundEntry.ideaDocumentUrl;
  if (architectureDocumentUrl !== undefined) updates.architectureDocumentUrl = updatedRoundEntry.architectureDocumentUrl;
  if (implementationApproach !== undefined) updates.implementationApproach = updatedRoundEntry.implementationApproach;
  if (techStack !== undefined) updates.techStack = updatedRoundEntry.techStack;
  if (modelDetails !== undefined) updates.modelDetails = updatedRoundEntry.modelDetails;
  if (attachments !== undefined) updates.attachments = attachments;
  if (externalReferences !== undefined) updates.externalReferences = nextExtRefs;

  const updatedSubmission = await Submission.findByIdAndUpdate(
    existingSubmission._id,
    {
      $set: updates,
      $inc: { version: 1 },
    },
    { new: true, runValidators: true }
  );

  if (contentChanged) {
    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: existingSubmission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: updatedSubmission.version,
      reason: "Project details were modified after approval request.",
    });
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "PROJECT_DETAILS_UPDATED",
    submissionVersion: updatedSubmission.version,
    metadata: { title: resolvedTitle, contentChanged },
  });

  return {
    action: "updated",
    submission: updatedSubmission,
  };
};


// =============================================
// 1b. Presentation File Upload / Replace / Remove
// =============================================
const uploadPresentationFile = async (hackathonId, studentId, file, options = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;

  const validation = validatePresentationUpload(file, hackathon.submissionConfig || {});
  if (!validation.valid) {
    const err = new Error(validation.message);
    err.statusCode = validation.statusCode || 400;
    throw err;
  }

  let submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  const roundSubmissions = submission?.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  // Extract slide/page text & metadata (never rejects valid file if extraction/OCR fails)
  const extraction = await processPresentationDocument(validation.fileType, file.buffer);
  const { fileId, storedName } = await storeSubmissionFile(
    hackathonId,
    team._id,
    validation.fileType,
    file.buffer
  );

  const nextRoundVersionForFile = !submission
    ? 1
    : prevEntry
    ? (prevEntry.version || 1) + 1
    : (submission.version || 1) + 1;

  const fileRecord = {
    fileId,
    originalName: validation.originalName,
    storedName,
    mimeType: validation.mimeType,
    fileType: validation.fileType,
    sizeBytes: validation.sizeBytes,
    sha256: validation.sha256,
    uploadedBy: studentId,
    uploadedAt: new Date(),
    documentVersion: nextRoundVersionForFile,
    extraction,
    preview: null,
  };

  // Generate separate inline preview asset (SVG slide stack / PDF) without blocking or altering original file
  const previewManifest = await generateAndPersistPreviewForFile({
    hackathonId,
    teamId: team._id,
    fileMeta: fileRecord,
    buffer: file.buffer,
  });
  if (previewManifest) {
    fileRecord.preview = buildPreviewSummaryMetadata(previewManifest);
  }

  const oldFileMeta = prevEntry?.presentationFile?.storedName
    ? prevEntry.presentationFile
    : submission?.presentationFile?.storedName
    ? submission.presentationFile
    : null;
  const oldStoredName = oldFileMeta?.storedName || "";
  const isReplacement = Boolean(oldStoredName);

  if (!submission) {
    const fallbackTitle = (options.title || "").trim() || `${team.teamName} — Idea Presentation`;
    const contentHash = computeSubmissionContentHash({
      title: fallbackTitle,
      description: "",
      presentationFile: fileRecord,
    });
    submission = await Submission.create({
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      roundNumber: roundNum,
      submittedBy: studentId,
      title: fallbackTitle,
      description: "",
      presentationFile: fileRecord,
      contentHash,
      status: "draft",
      approvalStatus: "draft",
      version: 1,
      roundSubmissions: [
        {
          round: roundObjId,
          roundNumber: roundNum,
          title: fallbackTitle,
          description: "",
          presentationFile: fileRecord,
          supportingDocuments: [],
          externalReferences: [],
          status: "draft",
          approvalStatus: "draft",
          qualificationStatus: "pending",
          submissionAttemptCount: 0,
          contentHash,
          version: 1,
          submittedBy: studentId,
        },
      ],
    });
  } else {
    const nextRoundVersion = prevEntry ? (prevEntry.version || 1) + 1 : 1;
    const baseEntry = prevEntry ? (prevEntry.toObject ? prevEntry.toObject() : { ...prevEntry }) : {
      round: roundObjId,
      roundNumber: roundNum,
      title: submission.title,
      description: submission.description,
      supportingDocuments: submission.supportingDocuments || [],
      externalReferences: submission.externalReferences || [],
      qualificationStatus: "pending",
      submissionAttemptCount: 0,
    };
    baseEntry.presentationFile = fileRecord;
    baseEntry.status = "draft";
    baseEntry.approvalStatus = "draft";
    baseEntry.version = nextRoundVersion;
    baseEntry.submittedBy = studentId;
    baseEntry.submittedAt = null;
    baseEntry.contentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(baseEntry, submission)
    );

    if (existingRoundIdx >= 0) {
      roundSubmissions[existingRoundIdx] = baseEntry;
    } else {
      roundSubmissions.push(baseEntry);
    }

    submission = await Submission.findByIdAndUpdate(
      submission._id,
      {
        $set: {
          presentationFile: fileRecord,
          status: "draft",
          approvalStatus: "draft",
          contentHash: baseEntry.contentHash,
          submittedBy: studentId,
          round: roundObjId,
          roundNumber: roundNum,
          roundSubmissions,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );

    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: submission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: submission.version,
      reason: "Presentation file was uploaded or replaced.",
    });

    if (oldStoredName && oldStoredName !== storedName) {
      await cleanupUnreferencedStoredFile(hackathonId, team._id, oldStoredName, oldFileMeta);
    }
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: isReplacement ? "PRESENTATION_REPLACED" : "PRESENTATION_UPLOADED",
    submissionVersion: submission.version,
    metadata: {
      fileName: fileRecord.originalName,
      fileType: fileRecord.fileType,
      sizeBytes: fileRecord.sizeBytes,
      extractionStatus: extraction.status,
      pageCount: extraction.pageCount,
    },
  });

  return { submission, presentationFile: fileRecord };
};

const removePresentationFile = async (hackathonId, studentId, options = {}) => {
  const { team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  if (!submission) {
    const err = new Error("Submission draft not found.");
    err.statusCode = 404;
    throw err;
  }

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const oldPresMeta = prevEntry?.presentationFile?.storedName
    ? prevEntry.presentationFile
    : submission.presentationFile?.storedName
    ? submission.presentationFile
    : null;
  const oldStoredName = oldPresMeta?.storedName;
  const oldFileName = oldPresMeta?.originalName || "";

  if (!oldStoredName) {
    const err = new Error("No uploaded presentation file to remove.");
    err.statusCode = 404;
    throw err;
  }

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx].presentationFile = null;
    roundSubmissions[existingRoundIdx].status = "draft";
    roundSubmissions[existingRoundIdx].approvalStatus = "draft";
    roundSubmissions[existingRoundIdx].version = (roundSubmissions[existingRoundIdx].version || 1) + 1;
    roundSubmissions[existingRoundIdx].contentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(roundSubmissions[existingRoundIdx], submission)
    );
  }

  const nextHash = existingRoundIdx >= 0
    ? roundSubmissions[existingRoundIdx].contentHash
    : computeSubmissionContentHash(
        buildSubmissionHashInput({ presentationFile: null }, submission, { presentationFile: null })
      );

  const updated = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: {
        presentationFile: null,
        status: "draft",
        approvalStatus: "draft",
        contentHash: nextHash,
        roundSubmissions,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  await invalidateActiveApprovalsOnEdit({
    hackathonId,
    teamId: team._id,
    submissionId: submission._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    actorId: studentId,
    actorRole: actorPermission.effectiveRole,
    submissionVersion: updated.version,
    reason: "Mandatory presentation file was removed.",
  });

  await cleanupUnreferencedStoredFile(hackathonId, team._id, oldStoredName, oldPresMeta);

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "PRESENTATION_REMOVED",
    submissionVersion: updated.version,
    metadata: { fileName: oldFileName },
  });

  return updated;
};

const uploadSupportingDocument = async (hackathonId, studentId, file, options = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundObjId = targetRound ? targetRound._id : null;
  const maxSupportingFiles = hackathon.submissionConfig?.maxSupportingFiles || 5;

  const validation = validateSupportingUpload(file, hackathon.submissionConfig || {});
  if (!validation.valid) {
    const err = new Error(validation.message);
    err.statusCode = validation.statusCode || 400;
    throw err;
  }

  let submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  const roundSubmissions = submission?.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const existingDocs = prevEntry?.supportingDocuments || submission?.supportingDocuments || [];
  if (existingDocs.length >= maxSupportingFiles) {
    const err = new Error(`Maximum of ${maxSupportingFiles} optional supporting documents allowed.`);
    err.statusCode = 400;
    throw err;
  }

  const allowedCats = [
    "architecture_diagram",
    "technical_design",
    "research_document",
    "supporting_reference",
    "other",
  ];
  const category = allowedCats.includes(options.category) ? options.category : "supporting_reference";

  const { fileId, storedName } = await storeSubmissionFile(
    hackathonId,
    team._id,
    validation.fileType,
    file.buffer
  );

  const docVersion = Math.max(
    1,
    Number(!submission ? 1 : prevEntry ? (prevEntry.version || 1) + 1 : (submission.version || 1) + 1)
  );

  const docRecord = {
    fileId,
    originalName: validation.originalName,
    storedName,
    mimeType: validation.mimeType,
    fileType: validation.fileType,
    category,
    sizeBytes: validation.sizeBytes,
    sha256: validation.sha256,
    uploadedBy: studentId,
    uploadedAt: new Date(),
    documentVersion: docVersion,
    preview: null,
  };

  if (["pptx", "ppt", "pdf"].includes(validation.fileType)) {
    const previewManifest = await generateAndPersistPreviewForFile({
      hackathonId,
      teamId: team._id,
      fileMeta: docRecord,
      buffer: file.buffer,
    });
    if (previewManifest) {
      docRecord.preview = buildPreviewSummaryMetadata(previewManifest);
    }
  }

  if (!submission) {
    const fallbackTitle = (options.title || "").trim() || `${team.teamName} — Idea Draft`;
    const docsList = [docRecord];
    const contentHash = computeSubmissionContentHash({
      title: fallbackTitle,
      supportingDocuments: docsList,
    });
    submission = await Submission.create({
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      roundNumber: roundNum,
      submittedBy: studentId,
      title: fallbackTitle,
      description: "",
      supportingDocuments: docsList,
      contentHash,
      status: "draft",
      approvalStatus: "draft",
      version: 1,
      roundSubmissions: [
        {
          round: roundObjId,
          roundNumber: roundNum,
          title: fallbackTitle,
          description: "",
          supportingDocuments: docsList,
          externalReferences: [],
          status: "draft",
          approvalStatus: "draft",
          qualificationStatus: "pending",
          submissionAttemptCount: 0,
          contentHash,
          version: 1,
          submittedBy: studentId,
        },
      ],
    });
  } else {
    const updatedDocs = [...existingDocs, docRecord];
    const baseEntry = prevEntry
      ? prevEntry.toObject
        ? prevEntry.toObject()
        : { ...prevEntry }
      : {
          round: roundObjId,
          roundNumber: roundNum,
          title: submission.title,
          description: submission.description,
          presentationFile: submission.presentationFile || null,
          externalReferences: submission.externalReferences || [],
          qualificationStatus: "pending",
          submissionAttemptCount: 0,
        };
    baseEntry.supportingDocuments = updatedDocs;
    baseEntry.status = "draft";
    baseEntry.approvalStatus = "draft";
    baseEntry.version = (baseEntry.version || 1) + 1;
    baseEntry.contentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(baseEntry, submission)
    );

    if (existingRoundIdx >= 0) {
      roundSubmissions[existingRoundIdx] = baseEntry;
    } else {
      roundSubmissions.push(baseEntry);
    }

    submission = await Submission.findByIdAndUpdate(
      submission._id,
      {
        $set: {
          supportingDocuments: updatedDocs,
          status: "draft",
          approvalStatus: "draft",
          contentHash: baseEntry.contentHash,
          roundSubmissions,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );

    await invalidateActiveApprovalsOnEdit({
      hackathonId,
      teamId: team._id,
      submissionId: submission._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      actorId: studentId,
      actorRole: actorPermission.effectiveRole,
      submissionVersion: submission.version,
      reason: "Supporting documents were updated.",
    });
  }

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: roundObjId,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "SUPPORTING_DOCUMENT_ADDED",
    submissionVersion: submission.version,
    metadata: { fileName: docRecord.originalName, category },
  });

  return { submission, document: docRecord };
};

const removeSupportingDocument = async (hackathonId, studentId, fileId, options = {}) => {
  const { team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: options.roundId,
    roundNumber: options.roundNumber || 1,
  });

  const submission = await Submission.findOne({ hackathon: hackathonId, team: team._id });
  if (!submission) {
    const err = new Error("Submission draft not found.");
    err.statusCode = 404;
    throw err;
  }

  const roundNum = targetRound ? targetRound.roundNumber : Number(options.roundNumber || 1);
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex((rs) => rs.roundNumber === roundNum);
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;
  assertRoundEditableForDraft(team, prevEntry, roundNum, targetRound);

  const currentDocs = prevEntry?.supportingDocuments || submission.supportingDocuments || [];
  const targetDoc = currentDocs.find((d) => d.fileId === fileId);
  if (!targetDoc) {
    const err = new Error("Supporting document not found.");
    err.statusCode = 404;
    throw err;
  }

  const updatedDocs = currentDocs.filter((d) => d.fileId !== fileId);
  const baseEntry = prevEntry ? (prevEntry.toObject ? prevEntry.toObject() : { ...prevEntry }) : submission.toObject();
  baseEntry.supportingDocuments = updatedDocs;
  baseEntry.status = "draft";
  baseEntry.approvalStatus = "draft";
  baseEntry.version = (baseEntry.version || 1) + 1;
  baseEntry.contentHash = computeSubmissionContentHash(
    buildSubmissionHashInput(baseEntry, submission)
  );

  if (existingRoundIdx >= 0) {
    roundSubmissions[existingRoundIdx] = baseEntry;
  }

  const updated = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: {
        supportingDocuments: updatedDocs,
        status: "draft",
        approvalStatus: "draft",
        contentHash: baseEntry.contentHash,
        roundSubmissions,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  await invalidateActiveApprovalsOnEdit({
    hackathonId,
    teamId: team._id,
    submissionId: submission._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    actorId: studentId,
    actorRole: actorPermission.effectiveRole,
    submissionVersion: updated.version,
    reason: "Supporting document was removed.",
  });

  await cleanupUnreferencedStoredFile(hackathonId, team._id, targetDoc.storedName, targetDoc);

  await logSubmissionAudit({
    hackathonId,
    teamId: team._id,
    roundId: targetRound?._id || null,
    roundNumber: roundNum,
    userId: studentId,
    userRoleAtTime: actorPermission.effectiveRole,
    action: "SUPPORTING_DOCUMENT_REMOVED",
    submissionVersion: updated.version,
    metadata: { fileName: targetDoc.originalName },
  });

  return updated;
};

/**
 * Shared locator + role-based authorization returning file metadata without reading/altering original download behavior.
 */
async function findSubmissionFileDoc(hackathonId, fileId) {
  const submission = await Submission.findOne({
    hackathon: hackathonId,
    $or: [
      { "presentationFile.fileId": fileId },
      { "supportingDocuments.fileId": fileId },
      { "roundSubmissions.presentationFile.fileId": fileId },
      { "roundSubmissions.supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (submission) {
    return { teamId: submission.team, doc: submission };
  }

  // Check historical immutable snapshots
  const versionHit = await SubmissionVersion.findOne({
    hackathon: hackathonId,
    $or: [
      { "presentationFile.fileId": fileId },
      { "supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (versionHit) {
    return { teamId: versionHit.team, doc: versionHit };
  }

  // Check approval request snapshots (Team Leader / delegated team member review)
  const approvalHit = await SubmissionApprovalRequest.findOne({
    hackathon: hackathonId,
    $or: [
      { "snapshot.presentationFile.fileId": fileId },
      { "snapshot.supportingDocuments.fileId": fileId },
    ],
  }).lean();
  if (approvalHit) {
    return { teamId: approvalHit.team, doc: approvalHit };
  }

  const err = new Error("Requested submission file not found.");
  err.statusCode = 404;
  throw err;
}

async function authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user) {
  const userIdStr = String(user?._id || "");
  const role = user?.role || "student";

  if (role === "student") {
    const team = await Team.findById(teamId).select("members leader createdBy").lean();
    const resolveMemberId = (m) => {
      if (!m) return "";
      if (typeof m === "object") return String(m._id || m.user || m);
      return String(m);
    };
    const isTeamMember =
      team &&
      ((team.members || []).some((m) => resolveMemberId(m) === userIdStr) ||
        resolveMemberId(team.leader) === userIdStr ||
        resolveMemberId(team.createdBy) === userIdStr);
    if (!isTeamMember) {
      const err = new Error("Forbidden: you do not belong to the team that owns this file.");
      err.statusCode = 403;
      throw err;
    }
  } else if (role === "judge") {
    const hackathon = await Hackathon.findById(hackathonId).select("assignedJudges").lean();
    const isAssigned = (hackathon?.assignedJudges || []).some((j) => String(j) === userIdStr);
    if (!isAssigned) {
      const err = new Error("Forbidden: you are not assigned as a judge for this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  } else if (role === "organizer") {
    const hackathon = await Hackathon.findById(hackathonId).select("organizer").lean();
    if (!hackathon || String(hackathon.organizer) !== userIdStr) {
      const err = new Error("Forbidden: you are not the organizer of this hackathon.");
      err.statusCode = 403;
      throw err;
    }
  } else if (role !== "admin") {
    const err = new Error("Unauthorized access to submission file.");
    err.statusCode = 403;
    throw err;
  }

  let fileMeta = null;
  if (doc.presentationFile?.fileId === fileId) {
    fileMeta = doc.presentationFile;
  } else if (Array.isArray(doc.supportingDocuments)) {
    fileMeta = doc.supportingDocuments.find((d) => d.fileId === fileId) || null;
  }
  if (!fileMeta && doc.snapshot) {
    if (doc.snapshot.presentationFile?.fileId === fileId) {
      fileMeta = doc.snapshot.presentationFile;
    } else if (Array.isArray(doc.snapshot.supportingDocuments)) {
      fileMeta = doc.snapshot.supportingDocuments.find((d) => d.fileId === fileId) || null;
    }
  }
  if (!fileMeta && Array.isArray(doc.roundSubmissions)) {
    for (const rs of doc.roundSubmissions) {
      if (rs.presentationFile?.fileId === fileId) {
        fileMeta = rs.presentationFile;
        break;
      }
      const sup = (rs.supportingDocuments || []).find((d) => d.fileId === fileId);
      if (sup) {
        fileMeta = sup;
        break;
      }
    }
  }

  if (!fileMeta?.storedName) {
    const err = new Error("File metadata is missing.");
    err.statusCode = 404;
    throw err;
  }

  return { fileMeta, teamId };
}

/**
 * Authorized file download/preview verifying ownership:
 * - Student: must belong to the owning team
 * - Judge: must be assigned to the hackathon
 * - Organizer: must own the hackathon (or admin)
 */
const getAuthorizedSubmissionFile = async (hackathonId, fileId, user) => {
  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  return await authorizeAndReadFoundFile(hackathonId, teamId, doc, fileId, user);
};

async function authorizeAndReadFoundFile(hackathonId, teamId, doc, fileId, user) {
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);

  const buffer = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
  if (!buffer) {
    const err = new Error("Stored file content could not be located on the server.");
    err.statusCode = 404;
    throw err;
  }

  return {
    fileId: fileMeta.fileId,
    sha256: fileMeta.sha256 || "",
    buffer,
    originalName: fileMeta.originalName || fileMeta.storedName,
    mimeType: fileMeta.mimeType || "application/octet-stream",
    sizeBytes: buffer.length,
  };
}

/**
 * Ensure preview manifest exists for an authorized presentation/document file.
 * Lazily renders from the authentic original uploaded file if preview assets are missing or from an older renderer version.
 */
async function ensurePreviewManifestReady({ hackathonId, teamId, fileMeta }) {
  const fileType = inferFileTypeFromMeta(fileMeta);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));

  if (["png", "jpg", "jpeg", "webp", "gif"].includes(fileType)) {
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType,
      mimeType: fileMeta.mimeType || MIME_BY_TYPE[fileType] || "image/png",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "ready",
      format: "image",
      renderer: "native_image",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 1,
      width: 960,
      height: 540,
      slides: [{ slideNumber: 1, assetName: "original", title: fileMeta.originalName || "Image", hasNotes: false }],
      warnings: [],
      errorMessage: "",
      generatedAt: fileMeta.uploadedAt || null,
    };
  }

  if (!["pptx", "ppt", "pdf"].includes(fileType)) {
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType: fileType || "unknown",
      mimeType: fileMeta.mimeType || "application/octet-stream",
      sizeBytes: Number(fileMeta.sizeBytes || 0),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "unsupported_format",
      format: fileType || "unknown",
      renderer: "none",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 0,
      width: 960,
      height: 540,
      slides: [],
      warnings: [],
      errorMessage: `Inline preview is not supported for .${fileType || "unknown"} files. Use Download Original below.`,
      generatedAt: new Date().toISOString(),
    };
  }

  if (fileType === "pdf") {
    const existingBuffer = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
    if (!existingBuffer) {
      const err = new Error("Stored file content could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      fileId: fileMeta.fileId,
      originalName: fileMeta.originalName || "",
      fileType: "pdf",
      mimeType: fileMeta.mimeType || "application/pdf",
      sizeBytes: Number(fileMeta.sizeBytes || existingBuffer.length),
      sha256: fileMeta.sha256 || "",
      documentVersion: docVersion,
      status: "ready",
      format: "pdf",
      renderer: "native_pdf",
      rendererVersion: PREVIEW_RENDERER_VERSION,
      slideCount: 1,
      width: 960,
      height: 720,
      slides: [],
      warnings: [],
      errorMessage: "",
      generatedAt: fileMeta.uploadedAt || new Date().toISOString(),
    };
  }

  let manifest = await readPresentationPreviewManifest(
    hackathonId,
    teamId,
    fileMeta.fileId,
    docVersion
  );

  let cacheValid =
    Boolean(manifest) &&
    manifest.sha256 === (fileMeta.sha256 || "") &&
    manifest.rendererVersion === PREVIEW_RENDERER_VERSION;

  if (cacheValid && manifest.status === "ready" && manifest.format === "svg_slides" && manifest.slideCount > 0) {
    const firstSlideBuf = await readPresentationPreviewAssetBuffer(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      "slide-1.svg"
    );
    if (!firstSlideBuf) {
      cacheValid = false;
    }
  }

  if (cacheValid) {
    return manifest;
  }

  // Generate lazily from the authentic original uploaded file buffer
  const originalBuffer = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
  if (!originalBuffer) {
    const err = new Error("Stored file content could not be located on the server.");
    err.statusCode = 404;
    throw err;
  }

  manifest = await generateAndPersistPreviewForFile({
    hackathonId,
    teamId,
    fileMeta,
    buffer: originalBuffer,
  });

  return manifest;
}

/**
 * Authorized inline presentation preview manifest endpoint service.
 * Never alters original uploaded file or Download Original contract, and never exposes storedName or extracted text.
 */
const getSubmissionFilePreviewManifest = async (hackathonId, fileId, user) => {
  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);
  const manifest = await ensurePreviewManifestReady({ hackathonId, teamId, fileMeta });

  let uploadedByName = fileMeta.uploadedByName || "";
  if (!uploadedByName && fileMeta.uploadedBy) {
    const uploader = await User.findById(fileMeta.uploadedBy).select("name email").lean();
    if (uploader) {
      uploadedByName = uploader.name || uploader.email || "";
    }
  }

  return {
    fileId: fileMeta.fileId,
    originalName: fileMeta.originalName || "presentation",
    fileType: manifest.fileType || inferFileTypeFromMeta(fileMeta),
    mimeType: fileMeta.mimeType || manifest.mimeType || "application/octet-stream",
    sizeBytes: Number(fileMeta.sizeBytes || manifest.sizeBytes || 0),
    documentVersion: Math.max(1, Number(fileMeta.documentVersion || manifest.documentVersion || 1)),
    uploadedBy: fileMeta.uploadedBy || null,
    uploadedByName: uploadedByName || "Team Member",
    uploadedAt: fileMeta.uploadedAt || null,
    status: manifest.status,
    format: manifest.format,
    renderer: manifest.renderer,
    rendererVersion: manifest.rendererVersion,
    slideCount: Number(manifest.slideCount || 0),
    width: Number(manifest.width || 960),
    height: Number(manifest.height || 540),
    slides: (manifest.slides || []).map((s) => ({
      slideNumber: s.slideNumber,
      title: s.title || "",
      hasNotes: Boolean(s.hasNotes),
    })),
    warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
    errorMessage: manifest.errorMessage || "",
    generatedAt: manifest.generatedAt || null,
  };
};

/**
 * Authorized rendered slide asset reader (SVG slide image or PDF/image preview asset).
 */
const getSubmissionFilePreviewSlide = async (hackathonId, fileId, slideNumberParam, user) => {
  const slideStr = String(slideNumberParam || "").trim();
  const slideNum = Number.parseInt(slideStr, 10);
  if (!Number.isInteger(slideNum) || slideNum < 1 || String(slideNum) !== slideStr) {
    const err = new Error("Invalid slide number requested.");
    err.statusCode = 400;
    throw err;
  }

  const { teamId, doc } = await findSubmissionFileDoc(hackathonId, fileId);
  const { fileMeta } = await authorizeAndResolveFileMeta(hackathonId, teamId, doc, fileId, user);
  const docVersion = Math.max(1, Number(fileMeta?.documentVersion || 1));
  let manifest = await ensurePreviewManifestReady({ hackathonId, teamId, fileMeta });

  if (manifest.status !== "ready") {
    const err = new Error(
      manifest.errorMessage || "Inline slide preview is unavailable for this presentation."
    );
    err.statusCode = 400;
    throw err;
  }

  if (manifest.format === "image") {
    if (slideNum !== 1) {
      const err = new Error("Requested preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    const imgBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
    if (!imgBuf) {
      const err = new Error("Stored image content could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      buffer: imgBuf,
      mimeType: fileMeta.mimeType || "image/png",
      fileName: fileMeta.originalName || "image",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (manifest.format === "pdf") {
    if (slideNum !== 1) {
      const err = new Error("Requested PDF preview asset not found.");
      err.statusCode = 404;
      throw err;
    }
    if (manifest.renderer === "libreoffice_pdf") {
      let pdfBuf = await readPresentationPreviewAssetBuffer(
        hackathonId,
        teamId,
        fileMeta.fileId,
        docVersion,
        "preview.pdf"
      );
      if (!pdfBuf) {
        const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
        if (!origBuf) {
          const err = new Error("Stored file content could not be located on the server.");
          err.statusCode = 404;
          throw err;
        }
        manifest = await generateAndPersistPreviewForFile({
          hackathonId,
          teamId,
          fileMeta,
          buffer: origBuf,
        });
        pdfBuf = await readPresentationPreviewAssetBuffer(
          hackathonId,
          teamId,
          fileMeta.fileId,
          docVersion,
          "preview.pdf"
        );
      }
      if (!pdfBuf) {
        const err = new Error("Converted PDF preview could not be located.");
        err.statusCode = 404;
        throw err;
      }
      return {
        buffer: pdfBuf,
        mimeType: "application/pdf",
        fileName: `${(fileMeta.originalName || "presentation").replace(/\.[^/.]+$/, "")}.pdf`,
        sha256: fileMeta.sha256 || "",
      };
    }

    const nativePdfBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
    if (!nativePdfBuf) {
      const err = new Error("Stored PDF file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    return {
      buffer: nativePdfBuf,
      mimeType: "application/pdf",
      fileName: fileMeta.originalName || "presentation.pdf",
      sha256: fileMeta.sha256 || "",
    };
  }

  if (slideNum > Number(manifest.slideCount || 0)) {
    const err = new Error(`Slide ${slideNum} does not exist (total slides: ${manifest.slideCount}).`);
    err.statusCode = 404;
    throw err;
  }

  const assetName = `slide-${slideNum}.svg`;
  let svgBuffer = await readPresentationPreviewAssetBuffer(
    hackathonId,
    teamId,
    fileMeta.fileId,
    docVersion,
    assetName
  );

  if (!svgBuffer) {
    const origBuf = await readSubmissionFileBuffer(hackathonId, teamId, fileMeta.storedName);
    if (!origBuf) {
      const err = new Error("Stored presentation file could not be located on the server.");
      err.statusCode = 404;
      throw err;
    }
    await generateAndPersistPreviewForFile({
      hackathonId,
      teamId,
      fileMeta,
      buffer: origBuf,
    });
    svgBuffer = await readPresentationPreviewAssetBuffer(
      hackathonId,
      teamId,
      fileMeta.fileId,
      docVersion,
      assetName
    );
  }

  if (!svgBuffer) {
    const err = new Error("Rendered slide asset could not be located.");
    err.statusCode = 404;
    throw err;
  }

  return {
    buffer: svgBuffer,
    mimeType: "image/svg+xml; charset=utf-8",
    fileName: assetName,
    sha256: fileMeta.sha256 || "",
  };
};


// =============================================
// 2. submitProject
// =============================================
const submitProject = async (hackathonId, studentId, data = {}) => {
  const { hackathon, team, targetRound, actorPermission } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    requireWriteAccess: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const existingSub = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  if (!existingSub) {
    const err = new Error(
      "No draft found. Please complete Step 1 & Step 2 before submitting."
    );
    err.statusCode = 404;
    throw err;
  }

  // Atomic lock prevents race conditions / duplicate concurrent submissions
  const lockedSub = await Submission.findOneAndUpdate(
    { _id: existingSub._id, submissionLock: { $ne: true } },
    { $set: { submissionLock: true } },
    { new: true }
  );

  if (!lockedSub) {
    const err = new Error("A submission request is already in progress. Please wait.");
    err.statusCode = 409;
    throw err;
  }

  try {
    const submission = lockedSub;
    const roundNum = targetRound ? targetRound.roundNumber : Number(data?.roundNumber || 1);
    const roundObjId = targetRound ? targetRound._id : null;
    const maxTitleLength = hackathon.submissionConfig?.maxTitleLength || 120;

    const roundSubmissions = submission.roundSubmissions || [];
    const existingRoundIdx = roundSubmissions.findIndex(
      (rs) => rs.roundNumber === roundNum
    );
    const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;

    // Evaluation lock check
    const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
    const isEvaluatedOnTeam =
      teamRound &&
      ["qualified", "not_qualified", "evaluated", "disqualified"].includes(
        teamRound.status || teamRound.qualificationStatus
      );
    const isEvaluatedOnSubmission =
      prevEntry &&
      prevEntry.status === "submitted" &&
      ["qualified", "not_qualified"].includes(prevEntry.qualificationStatus);

    if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
      const err = new Error(
        `Round ${roundNum} has already been evaluated and finalized. Resubmissions are not permitted.`
      );
      err.statusCode = 400;
      throw err;
    }

    const resolvedTitle =
      (data?.title && data.title.trim()) ||
      (prevEntry?.title && prevEntry.title.trim()) ||
      (submission.title && submission.title.trim()) ||
      "";
    if (!resolvedTitle) {
      const err = new Error("Project title is required before submitting.");
      err.statusCode = 400;
      throw err;
    }
    if (resolvedTitle.length > maxTitleLength) {
      const err = new Error(`Project title cannot exceed ${maxTitleLength} characters.`);
      err.statusCode = 400;
      throw err;
    }

    const resolvedDescription =
      data?.description !== undefined
        ? String(data.description || "").trim()
        : prevEntry?.description ?? submission.description ?? "";

    const activePresFile = prevEntry?.presentationFile?.fileId
      ? prevEntry.presentationFile
      : submission.presentationFile;
    const activeSupportingDocs =
      prevEntry?.supportingDocuments?.length
        ? prevEntry.supportingDocuments
        : submission.supportingDocuments || [];
    const activeExtRefs =
      data?.externalReferences !== undefined
        ? normalizeExternalReferences(data.externalReferences)
        : prevEntry?.externalReferences || submission.externalReferences || [];

    // ------------------------------------------
    // ROUND-AWARE VALIDATION
    // ------------------------------------------
    if (roundNum === 1) {
      if (!activePresFile || !activePresFile.fileId) {
        const err = new Error(
          "An uploaded Idea Presentation (PPT, PPTX, or PDF) is mandatory for Round 1 submission. External URLs alone are not accepted."
        );
        err.statusCode = 400;
        throw err;
      }
    } else {
      if (!resolvedDescription || !resolvedDescription.trim()) {
        const err = new Error("Project description is required before submitting.");
        err.statusCode = 400;
        throw err;
      }

      if (targetRound && targetRound.submissionRequirements) {
        const reqs = targetRound.submissionRequirements;
        if (
          reqs.presentation &&
          !activePresFile?.fileId &&
          !submission.presentationLink &&
          !data?.presentationLink &&
          !submission.pitchDeckUrl
        ) {
          const err = new Error(
            `Presentation is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
        if (reqs.github && !submission.githubLink && !data?.githubLink) {
          const err = new Error(
            `GitHub repository link is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
        if (
          reqs.video &&
          !submission.videoLink &&
          !data?.videoLink &&
          !submission.demoLink &&
          !data?.demoLink
        ) {
          const err = new Error(
            `Demo video or live presentation is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
        if (reqs.demo && !submission.demoLink && !data?.demoLink) {
          const err = new Error(
            `Live demo URL is required for Round ${roundNum} ("${targetRound.title}").`
          );
          err.statusCode = 400;
          throw err;
        }
      }
    }

    const currentHash = computeSubmissionContentHash(
      buildSubmissionHashInput(prevEntry, submission, {
        title: resolvedTitle,
        description: resolvedDescription,
        presentationFile: activePresFile,
        supportingDocuments: activeSupportingDocs,
        externalReferences: activeExtRefs,
        pitchDeckUrl: data?.pitchDeckUrl !== undefined ? data.pitchDeckUrl : undefined,
        presentationLink: data?.presentationLink !== undefined ? data.presentationLink : undefined,
        githubLink: data?.githubLink !== undefined ? data.githubLink : undefined,
        demoLink: data?.demoLink !== undefined ? data.demoLink : undefined,
        videoLink: data?.videoLink !== undefined ? data.videoLink : undefined,
        ideaDocumentUrl: data?.ideaDocumentUrl !== undefined ? data.ideaDocumentUrl : undefined,
        architectureDocumentUrl:
          data?.architectureDocumentUrl !== undefined ? data.architectureDocumentUrl : undefined,
        implementationApproach:
          data?.implementationApproach !== undefined ? data.implementationApproach : undefined,
        techStack: data?.techStack !== undefined ? data.techStack : undefined,
      })
    );

    // Prevent accidental duplicate submissions and enforce resubmissionPolicy
    const isResubmission = Boolean(prevEntry && prevEntry.submissionAttemptCount > 0);
    if (prevEntry && prevEntry.status === "submitted") {
      if (prevEntry.contentHash === currentHash) {
        const err = new Error(
          `This exact version has already been submitted (${prevEntry.referenceId || "recorded"}).`
        );
        err.statusCode = 409;
        throw err;
      }
      const policy = targetRound?.resubmissionPolicy || { allowResubmission: true, maxAttempts: 3 };
      if (policy.allowResubmission === false) {
        const err = new Error(`Resubmissions are disabled for Round ${roundNum}.`);
        err.statusCode = 400;
        throw err;
      }
      const maxAttempts = Number(policy.maxAttempts || 3);
      if ((prevEntry.submissionAttemptCount || 1) >= maxAttempts) {
        const err = new Error(`Maximum submission attempts (${maxAttempts}) reached for Round ${roundNum}.`);
        err.statusCode = 400;
        throw err;
      }
    }

    // Enforce Team Leader OR Delegated Member WITH exact approved version
    let approvedById = actorPermission.isLeader ? studentId : null;
    let usedApprovalDoc = null;
    if (!actorPermission.isLeader) {
      if (!actorPermission.isDelegated) {
        const err = new Error(
          `Only your Team Leader (${actorPermission.leaderName}) can submit directly.`
        );
        err.statusCode = 403;
        throw err;
      }

      const delegationCheck = await SubmissionDelegation.findOne({
        hackathon: hackathonId,
        team: team._id,
        roundNumber: roundNum,
        member: studentId,
        status: "granted",
      }).lean();

      if (!delegationCheck) {
        const err = new Error("Your delegated submission access is no longer active.");
        err.statusCode = 403;
        throw err;
      }

      const currentRoundVersion = Number(prevEntry?.version || submission.version || 1);
      const latestApprovalDoc = await SubmissionApprovalRequest.findOne({
        hackathon: hackathonId,
        team: team._id,
        roundNumber: roundNum,
        requestedBy: studentId,
      }).sort({ createdAt: -1 });

      if (!latestApprovalDoc) {
        const err = new Error(
          "Team Leader approval is required before submitting a delegated submission. Please request Team Leader approval first."
        );
        err.statusCode = 403;
        throw err;
      }

      if (latestApprovalDoc.status === "invalidated") {
        const err = new Error(
          `Approval Status: INVALIDATED. ${
            latestApprovalDoc.invalidationReason ||
            "Your approved submission was modified and requires fresh Team Leader approval."
          }`
        );
        err.statusCode = 403;
        throw err;
      }

      if (latestApprovalDoc.status === "rejected") {
        const err = new Error(
          `Team Leader rejected the approval request${
            latestApprovalDoc.rejectionReason ? `: ${latestApprovalDoc.rejectionReason}` : "."
          } Please update your submission and request approval again.`
        );
        err.statusCode = 403;
        throw err;
      }

      if (latestApprovalDoc.status === "awaiting_approval") {
        const err = new Error(
          `Your approval request for v${latestApprovalDoc.submissionVersion} is pending Team Leader review.`
        );
        err.statusCode = 403;
        throw err;
      }

      if (latestApprovalDoc.status === "revoked") {
        const err = new Error("Your delegated submission approval has been revoked.");
        err.statusCode = 403;
        throw err;
      }

      if (latestApprovalDoc.status !== "approved") {
        const err = new Error(
          "Team Leader approval is required before submitting a delegated submission. Please request Team Leader approval first."
        );
        err.statusCode = 403;
        throw err;
      }

      const approvalDoc = latestApprovalDoc;

      if (String(approvalDoc.submission) !== String(submission._id)) {
        const err = new Error("Approval record does not match the active team submission.");
        err.statusCode = 403;
        throw err;
      }

      if (
        actorPermission.leaderId &&
        String(approvalDoc.reviewedBy || "") !== String(actorPermission.leaderId)
      ) {
        approvalDoc.status = "invalidated";
        approvalDoc.invalidationReason = "Team Leader changed after approval was granted.";
        await approvalDoc.save();
        const err = new Error(
          "Approval Status: INVALIDATED. Team Leader changed since approval was granted. Please request fresh approval."
        );
        err.statusCode = 403;
        throw err;
      }

      if (
        Number(approvalDoc.submissionVersion) !== currentRoundVersion ||
        approvalDoc.contentHash !== currentHash
      ) {
        approvalDoc.status = "invalidated";
        approvalDoc.invalidationReason =
          "Submission content or version changed since Team Leader approval.";
        await approvalDoc.save();
        try {
          const subDoc = await Submission.findById(submission._id);
          if (subDoc) {
            subDoc.approvalStatus = "invalidated";
            const rIdx = (subDoc.roundSubmissions || []).findIndex(
              (rs) => Number(rs.roundNumber) === roundNum
            );
            if (rIdx >= 0) subDoc.roundSubmissions[rIdx].approvalStatus = "invalidated";
            await subDoc.save();
          }
        } catch (_) {}
        const err = new Error(
          "Approval Status: INVALIDATED. Your approved submission was modified and requires fresh Team Leader approval."
        );
        err.statusCode = 403;
        throw err;
      }

      approvedById = approvalDoc.reviewedBy;
      usedApprovalDoc = approvalDoc;
    }

    const resolvedGithub = data?.githubLink !== undefined ? data.githubLink.trim() : (submission.githubLink || "");
    const resolvedDemo = data?.demoLink !== undefined ? data.demoLink.trim() : (submission.demoLink || "");
    const resolvedPresentation =
      (data?.presentationLink || data?.pitchDeckUrl) !== undefined
        ? (data.presentationLink || data.pitchDeckUrl).trim()
        : (submission.presentationLink || "");
    const resolvedVideo = data?.videoLink !== undefined ? data.videoLink.trim() : (submission.videoLink || "");
    const resolvedProblemText =
      data?.problemStatementText !== undefined
        ? data.problemStatementText.trim()
        : (submission.problemStatementText || "");
    const resolvedProposedSolution =
      data?.proposedSolution !== undefined
        ? data.proposedSolution.trim()
        : (submission.proposedSolution || "");
    const resolvedCoreInnovation =
      data?.coreInnovation !== undefined
        ? data.coreInnovation.trim()
        : (submission.coreInnovation || "");
    const resolvedExpectedImpact =
      data?.expectedImpact !== undefined
        ? data.expectedImpact.trim()
        : (submission.expectedImpact || "");

    const now = new Date();
    const nextRoundVersion = existingRoundIdx >= 0 ? (prevEntry.version || 1) + 1 : 1;
    const nextAttemptCount = (prevEntry?.submissionAttemptCount || 0) + 1;
    const referenceId = `HH-R${roundNum}-T${team.teamNumber || "0"}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}-V${nextRoundVersion}`;

    const submittedRoundEntry = {
      round: roundObjId,
      roundNumber: roundNum,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: resolvedGithub,
      demoLink: resolvedDemo,
      presentationLink: resolvedPresentation,
      videoLink: resolvedVideo,
      problemStatementText: resolvedProblemText,
      proposedSolution: resolvedProposedSolution,
      coreInnovation: resolvedCoreInnovation,
      expectedImpact: resolvedExpectedImpact,
      pitchDeckUrl: data?.pitchDeckUrl ? data.pitchDeckUrl.trim() : (submission.pitchDeckUrl || resolvedPresentation),
      ideaDocumentUrl: data?.ideaDocumentUrl ? data.ideaDocumentUrl.trim() : (submission.ideaDocumentUrl || ""),
      architectureDocumentUrl: data?.architectureDocumentUrl ? data.architectureDocumentUrl.trim() : (submission.architectureDocumentUrl || ""),
      implementationApproach: data?.implementationApproach ? data.implementationApproach.trim() : (submission.implementationApproach || ""),
      techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map((s) => s.trim())) : (submission.techStack || []),
      modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
      attachments: data?.attachments || submission.attachments || [],
      presentationFile: activePresFile || null,
      supportingDocuments: activeSupportingDocs,
      externalReferences: activeExtRefs,
      referenceId,
      contentHash: currentHash,
      submissionAttemptCount: nextAttemptCount,
      status: "submitted",
      approvalStatus: "submitted",
      qualificationStatus: "pending",
      version: nextRoundVersion,
      submittedBy: studentId,
      submittedAt: now,
    };

    if (existingRoundIdx >= 0) {
      roundSubmissions[existingRoundIdx] = submittedRoundEntry;
    } else {
      roundSubmissions.push(submittedRoundEntry);
    }

    const versionCount = await SubmissionVersion.countDocuments({ submission: submission._id });
    await SubmissionVersion.create({
      submission: submission._id,
      hackathon: hackathonId,
      team: team._id,
      round: roundObjId,
      versionNumber: versionCount + 1,
      title: resolvedTitle,
      description: resolvedDescription,
      githubLink: resolvedGithub,
      demoLink: resolvedDemo,
      presentationLink: resolvedPresentation,
      videoLink: resolvedVideo,
      problemStatementText: resolvedProblemText,
      proposedSolution: resolvedProposedSolution,
      coreInnovation: resolvedCoreInnovation,
      expectedImpact: resolvedExpectedImpact,
      pitchDeckUrl: data?.pitchDeckUrl ? data.pitchDeckUrl.trim() : (submission.pitchDeckUrl || resolvedPresentation),
      ideaDocumentUrl: data?.ideaDocumentUrl ? data.ideaDocumentUrl.trim() : (submission.ideaDocumentUrl || ""),
      architectureDocumentUrl: data?.architectureDocumentUrl ? data.architectureDocumentUrl.trim() : (submission.architectureDocumentUrl || ""),
      implementationApproach: data?.implementationApproach ? data.implementationApproach.trim() : (submission.implementationApproach || ""),
      techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map((s) => s.trim())) : (submission.techStack || []),
      modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
      attachments: data?.attachments || submission.attachments || [],
      presentationFile: activePresFile || null,
      supportingDocuments: activeSupportingDocs,
      externalReferences: activeExtRefs,
      referenceId,
      contentHash: currentHash,
      approvedBy: approvedById,
      submissionRole: actorPermission.isLeader ? "leader" : "delegated_member",
      submittedBy: studentId,
      submittedAt: now,
    });

    const submittedSubmission = await Submission.findByIdAndUpdate(
      submission._id,
      {
        $set: {
          title: resolvedTitle,
          description: resolvedDescription,
          githubLink: resolvedGithub,
          demoLink: resolvedDemo,
          presentationLink: resolvedPresentation,
          videoLink: resolvedVideo,
          problemStatementText: resolvedProblemText,
          proposedSolution: resolvedProposedSolution,
          coreInnovation: resolvedCoreInnovation,
          expectedImpact: resolvedExpectedImpact,
          presentationFile: activePresFile || null,
          supportingDocuments: activeSupportingDocs,
          externalReferences: activeExtRefs,
          referenceId,
          contentHash: currentHash,
          status: "submitted",
          approvalStatus: "submitted",
          round: roundObjId,
          roundNumber: roundNum,
          submittedAt: now,
          submittedBy: studentId,
          roundSubmissions,
          submissionLock: false,
        },
        $inc: { version: 1 },
      },
      { new: true }
    )
      .populate("team", "teamName teamNumber members")
      .populate("submittedBy", "name email");

    if (usedApprovalDoc) {
      usedApprovalDoc.status = "submitted";
      usedApprovalDoc.submittedAt = now;
      usedApprovalDoc.submittedBy = studentId;
      usedApprovalDoc.referenceId = referenceId;
      await usedApprovalDoc.save();
    } else if (actorPermission.isLeader) {
      await SubmissionApprovalRequest.updateMany(
        {
          hackathon: hackathonId,
          team: team._id,
          roundNumber: roundNum,
          status: { $in: ["awaiting_approval", "approved"] },
        },
        {
          $set: {
            status: "submitted",
            submittedAt: now,
            submittedBy: studentId,
            referenceId,
          },
        }
      );
    }

    team.roundStatus = team.roundStatus || [];
    const teamRoundIdx = team.roundStatus.findIndex((rs) => rs.roundNumber === roundNum);
    if (teamRoundIdx >= 0) {
      team.roundStatus[teamRoundIdx].status = "pending";
    } else {
      team.roundStatus.push({
        roundNumber: roundNum,
        status: "pending",
        score: 0,
        feedback: "",
      });
    }
    await team.save();

    await logSubmissionAudit({
      hackathonId,
      teamId: team._id,
      roundId: roundObjId,
      roundNumber: roundNum,
      userId: studentId,
      userRoleAtTime: actorPermission.effectiveRole,
      action: isResubmission ? "RESUBMISSION" : "FINAL_SUBMISSION",
      submissionVersion: submittedSubmission.version,
      metadata: {
        referenceId,
        fileName: activePresFile?.originalName || "",
        attemptNumber: nextAttemptCount,
        submittedBy: studentId,
        approvedBy: approvedById || actorPermission.leaderId || null,
        approvalRequestId: usedApprovalDoc?._id || null,
      },
    });

    // Deduplicated notifications
    try {
      const { notify } = require("./notificationService");
      const User = require("../models/User");
      const actorUser = await User.findById(studentId).select("name").lean();
      const actorName = actorUser?.name || (actorPermission.isLeader ? "Team Leader" : "Delegated Member");
      const notified = new Set();

      if (!actorPermission.isLeader) {
        // Notify Team Leader when delegated member submits + confirm to delegated member
        if (actorPermission.leaderId && !notified.has(actorPermission.leaderId)) {
          notified.add(actorPermission.leaderId);
          await notify({
            recipient: actorPermission.leaderId,
            hackathon: hackathonId,
            type: "submission_completed",
            title: `${targetRound?.title || `Round ${roundNum}`} Submitted by Delegated Member`,
            body: `${actorName} completed the approved submission "${submittedSubmission.title}" (Ref: ${referenceId}).`,
            actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
          });
        }
        notified.add(String(studentId));
        await notify({
          recipient: studentId,
          hackathon: hackathonId,
          type: "submission_completed",
          title: `${targetRound?.title || `Round ${roundNum}`} Submission Confirmed`,
          body: `Your approved submission "${submittedSubmission.title}" has been recorded (Ref: ${referenceId}).`,
          actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
        });
      }

      for (const memberId of team.members) {
        const mIdStr = memberId?._id ? memberId._id.toString() : memberId?.toString();
        if (mIdStr && mIdStr !== String(studentId) && !notified.has(mIdStr)) {
          notified.add(mIdStr);
          await notify({
            recipient: mIdStr,
            hackathon: hackathonId,
            type: "submission_received",
            title: `${targetRound?.title || `Round ${roundNum}`} Submitted!`,
            body: `${actorName} submitted "${submittedSubmission.title}" for ${targetRound?.title || `Round ${roundNum}`} (Ref: ${referenceId}).`,
            actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
          });
        }
      }
    } catch (nErr) {
      console.warn("[submissionService] Notify teammate note:", nErr.message);
    }

    return submittedSubmission;
  } finally {
    try {
      await Submission.findByIdAndUpdate(existingSub._id, {
        $set: { submissionLock: false },
      });
    } catch (_) {}
  }
};


// =============================================
// 3. getSubmission
// =============================================
const getSubmission = async (hackathonId, studentId) => {
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: false,
    requireLeader: false,
    requireWriteAccess: false,
  });

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  })
    .populate("team", "teamName teamNumber members")
    .populate("submittedBy", "name email")
    .lean();

  if (!submission) return null;

  const stripPres = (pf) => {
    if (!pf || !pf.fileId) return null;
    const { storedName, ...safe } = pf;
    return safe;
  };
  const stripDocs = (docs = []) =>
    (Array.isArray(docs) ? docs : []).map(({ storedName, ...safe }) => safe);

  return {
    ...submission,
    presentationFile: stripPres(submission.presentationFile),
    supportingDocuments: stripDocs(submission.supportingDocuments),
    roundSubmissions: (submission.roundSubmissions || []).map((rs) => ({
      ...rs,
      presentationFile: stripPres(rs.presentationFile),
      supportingDocuments: stripDocs(rs.supportingDocuments),
    })),
  };
};

// =============================================
// 4. getSubmissionHistory
// =============================================
const getSubmissionHistory = async (hackathonId, teamId) => {
  return await SubmissionVersion.find({
    hackathon: hackathonId,
    team: teamId,
  })
    .sort({ versionNumber: -1 })
    .populate("submittedBy", "name email")
    .populate("approvedBy", "name email");
};

module.exports = {
  createOrUpdateDraft,
  uploadPresentationFile,
  removePresentationFile,
  uploadSupportingDocument,
  removeSupportingDocument,
  getAuthorizedSubmissionFile,
  getSubmissionFilePreviewManifest,
  getSubmissionFilePreviewSlide,
  submitProject,
  getSubmission,
  getSubmissionHistory,
  runGates,
  evaluateSubmissionAvailability,
  formatWindowTime,
};


