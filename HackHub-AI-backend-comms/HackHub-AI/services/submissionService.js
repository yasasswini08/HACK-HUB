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

const Hackathon = require("../models/Hackathon");
const Registration = require("../models/Registration");
const Submission = require("../models/Submission");
const Team = require("../models/Team");
const ReviewRound = require("../models/ReviewRound");
const SubmissionVersion = require("../models/SubmissionVersion");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");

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
      reason: "ROUND_NOT_FOUND",
      message: "Review round not found for this hackathon.",
    };
  }

  // Round lifecycle: must be active
  if (targetRound.status !== "active") {
    return {
      isOpen: false,
      statusCode: 400,
      reason: "ROUND_NOT_ACTIVE",
      message: `Round ${targetRound.roundNumber} ("${targetRound.title}") is not active. Submissions are only accepted when the round is active.`,
    };
  }

  // Round start time gate: cannot submit before submission window opens
  if (targetRound.startAt) {
    const startTime = new Date(targetRound.startAt).getTime();
    if (currentTime < startTime) {
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || null;
      return {
        isOpen: false,
        statusCode: 400,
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
      const tz = targetRound.timezone || (hackathon && hackathon.timezone) || null;
      return {
        isOpen: false,
        statusCode: 400,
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
      reason: "ROUND_SUBMISSIONS_CLOSED",
      message: `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are currently closed. Wait for the Organizer to open submissions.`,
    };
  }

  // Global hackathon submission gate
  if (hackathon && hackathon.submissionStatus !== "open") {
    return {
      isOpen: false,
      statusCode: 400,
      reason: "PORTAL_CLOSED",
      message: "The submission portal is currently closed. Wait for the Organizer to open submissions.",
    };
  }

  // Global hackathon status gate
  if (hackathon && !["open", "ongoing", "reviewing"].includes(hackathon.status)) {
    return {
      isOpen: false,
      statusCode: 400,
      reason: "HACKATHON_NOT_OPEN",
      message: `Submissions are only accepted when hackathon status is "open", "ongoing", or "reviewing". Current status: "${hackathon.status}".`,
    };
  }

  return {
    isOpen: true,
    statusCode: 200,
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
    const availability = evaluateSubmissionAvailability(targetRound, hackathon, new Date());
    if (!availability.isOpen) {
      if (availability.reason === "DEADLINE_PASSED" && targetRound?._id) {
        try {
          const { autoCompleteExpiredRound } = require("./roundTimerService");
          autoCompleteExpiredRound(targetRound._id).catch(() => {});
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
        createdBy: studentId,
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
  // GATE 7b: Team Leader Only Permissions
  // ------------------------------------------
  // Only the authorized Team Leader of a registered team
  // can create, upload, edit, or resubmit that team's round submission.
  // Team members cannot submit through direct API requests.
  // ------------------------------------------
  const leaderId = Team.resolveLeaderId ? Team.resolveLeaderId(team) : (team.leader || team.createdBy || team.members?.[0]);
  const leaderIdStr = leaderId ? (leaderId._id ? leaderId._id.toString() : leaderId.toString()) : null;
  const isLeader = Boolean(leaderIdStr && leaderIdStr === studentId.toString());

  if (options.requireLeader !== false && !isLeader) {
    const err = new Error(
      "Only the authorized Team Leader can create, edit, or submit this round."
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
  return { hackathon, registration, team, targetRound };
};


// =============================================
// 1. createOrUpdateDraft
// =============================================
// @desc   Create or update a team's submission draft
// @access Student only (via controller)
//
// Behavior:
//   If no submission exists for this (hackathon, team)
//   → Create a new Submission document with version = 1
//
//   If a submission already exists:
//   → Update the allowed fields
//   → Increment version by 1
//   → Only allowed if status is still "draft"
//      (submitted submissions are immutable)
const createOrUpdateDraft = async (hackathonId, studentId, data = {}) => {
  // Run submission gates and resolve target round
  const { team, targetRound } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const {
    title,
    description,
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
  } = data;

  const existingSubmission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  const roundNum = targetRound ? targetRound.roundNumber : 1;
  const roundObjId = targetRound ? targetRound._id : null;

  // Helper for normalizing string inputs
  const norm = (v) => (typeof v === "string" ? v.trim() : "");
  const normStack = (v) => {
    if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
    if (typeof v === "string") return v.split(",").map((s) => s.trim()).filter(Boolean);
    return [];
  };

  // Synthesize description if not explicitly provided but idea fields are
  let resolvedDescription = norm(description);
  const pText = norm(problemStatementText);
  const pSol = norm(proposedSolution);
  const pInnov = norm(coreInnovation);
  const pImpact = norm(expectedImpact);
  if (!resolvedDescription && (pSol || pText)) {
    const parts = [];
    if (pText) parts.push(`Problem Statement: ${pText}`);
    if (pSol) parts.push(`Proposed Solution: ${pSol}`);
    if (pInnov) parts.push(`Core Innovation & Expected Impact: ${pInnov}`);
    resolvedDescription = parts.join("\n\n");
  }

  // Cross-populate pitchDeckUrl and presentationLink
  const resolvedPitchDeck = norm(pitchDeckUrl) || norm(presentationLink);
  const resolvedPresentation = norm(presentationLink) || norm(pitchDeckUrl);

  // ------------------------------------------
  // CREATE: No submission exists yet
  // ------------------------------------------
  if (!existingSubmission) {
    if (!title && !data?.projectTitle) {
      const err = new Error("Project title is required to create a draft.");
      err.statusCode = 400;
      throw err;
    }

    const resolvedTitle = norm(title || data?.projectTitle);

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
      status: "draft",
      qualificationStatus: "pending",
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
      status: "draft",
      version: 1,
      roundSubmissions: [roundEntry],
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

  const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
  const isEvaluatedOnTeam = teamRound && (teamRound.status === "qualified" || teamRound.status === "not_qualified" || teamRound.status === "evaluated" || teamRound.qualificationStatus === "qualified" || teamRound.qualificationStatus === "not_qualified");
  const isEvaluatedOnSubmission = prevRound && prevRound.status === "submitted" && (prevRound.qualificationStatus === "qualified" || prevRound.qualificationStatus === "not_qualified");

  if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
    const err = new Error(
      `Round ${roundNum} has already been finalized and evaluated. Changes are not permitted.`
    );
    err.statusCode = 400;
    throw err;
  }

  const resolvedTitle = title !== undefined ? norm(title) : (prevRound ? prevRound.title : existingSubmission.title);

  const updatedRoundEntry = {
    round: roundObjId,
    roundNumber: roundNum,
    title: resolvedTitle,
    description: description !== undefined || pSol || pText
      ? (resolvedDescription || (prevRound ? prevRound.description : existingSubmission.description))
      : (prevRound ? prevRound.description : existingSubmission.description),
    githubLink: githubLink !== undefined ? norm(githubLink) : (prevRound ? prevRound.githubLink : existingSubmission.githubLink),
    demoLink: demoLink !== undefined ? norm(demoLink) : (prevRound ? prevRound.demoLink : existingSubmission.demoLink),
    presentationLink: presentationLink !== undefined ? resolvedPresentation : (prevRound ? prevRound.presentationLink : existingSubmission.presentationLink),
    videoLink: videoLink !== undefined ? norm(videoLink) : (prevRound ? prevRound.videoLink : existingSubmission.videoLink),
    problemStatementText: problemStatementText !== undefined ? pText : (prevRound?.problemStatementText || existingSubmission.problemStatementText || ""),
    proposedSolution: proposedSolution !== undefined ? pSol : (prevRound?.proposedSolution || existingSubmission.proposedSolution || ""),
    coreInnovation: coreInnovation !== undefined ? pInnov : (prevRound?.coreInnovation || existingSubmission.coreInnovation || ""),
    expectedImpact: expectedImpact !== undefined ? pImpact : (prevRound?.expectedImpact || existingSubmission.expectedImpact || ""),
    pitchDeckUrl: pitchDeckUrl !== undefined ? resolvedPitchDeck : (prevRound?.pitchDeckUrl || existingSubmission.pitchDeckUrl || ""),
    ideaDocumentUrl: ideaDocumentUrl !== undefined ? norm(ideaDocumentUrl) : (prevRound?.ideaDocumentUrl || existingSubmission.ideaDocumentUrl || ""),
    architectureDocumentUrl: architectureDocumentUrl !== undefined ? norm(architectureDocumentUrl) : (prevRound?.architectureDocumentUrl || existingSubmission.architectureDocumentUrl || ""),
    implementationApproach: implementationApproach !== undefined ? norm(implementationApproach) : (prevRound?.implementationApproach || existingSubmission.implementationApproach || ""),
    techStack: techStack !== undefined ? normStack(techStack) : (prevRound?.techStack || existingSubmission.techStack || []),
    modelDetails: modelDetails !== undefined ? norm(modelDetails) : (prevRound?.modelDetails || existingSubmission.modelDetails || ""),
    attachments: attachments !== undefined ? attachments : (prevRound ? prevRound.attachments : existingSubmission.attachments),
    status: "draft",
    qualificationStatus: prevRound ? prevRound.qualificationStatus : "pending",
    version: prevRound ? (prevRound.version || 1) + 1 : 1,
    submittedBy: studentId,
    submittedAt: null,
  };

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
    roundSubmissions,
  };
  if (title !== undefined) updates.title = updatedRoundEntry.title;
  if (description !== undefined || pSol || pText) updates.description = updatedRoundEntry.description;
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

  const updatedSubmission = await Submission.findByIdAndUpdate(
    existingSubmission._id,
    {
      $set: updates,
      $inc: { version: 1 },
    },
    { new: true, runValidators: true }
  );

  return {
    action: "updated",
    submission: updatedSubmission,
  };
};


// =============================================
// 2. submitProject
// =============================================
// @desc   Officially submit the team's project for the round
// @access Student only (via controller)
const submitProject = async (hackathonId, studentId, data = {}) => {
  const { team, targetRound } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
    roundId: data?.roundId,
    roundNumber: data?.roundNumber,
  });

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  if (!submission) {
    const err = new Error(
      "No draft found. Please save your project details before submitting."
    );
    err.statusCode = 404;
    throw err;
  }

  const roundNum = targetRound ? targetRound.roundNumber : 1;
  const roundObjId = targetRound ? targetRound._id : null;

  // Title is universally required
  if (!submission.title || !submission.title.trim()) {
    const err = new Error("Project title is required before submitting.");
    err.statusCode = 400;
    throw err;
  }

  // ------------------------------------------
  // ROUND-AWARE VALIDATION
  // ------------------------------------------
  if (roundNum === 1) {
    // Round 1 is an IDEA SUBMISSION round.
    // Required fields:
    //   - Project title (validated above)
    //   - Problem statement / problem being solved
    //   - Proposed solution / idea summary
    //   - Core innovation and expected impact
    // Optional: Pitch deck, idea doc, architecture doc, tech stack, repo, demo.
    // GitHub and live demo URLs MUST NOT be required for Round 1.
    const hasProblem =
      (submission.problemStatementText && submission.problemStatementText.trim()) ||
      (data?.problemStatementText && data.problemStatementText.trim()) ||
      (!submission.proposedSolution && !submission.coreInnovation && submission.description && submission.description.trim());
    const hasSolution =
      (submission.proposedSolution && submission.proposedSolution.trim()) ||
      (data?.proposedSolution && data.proposedSolution.trim());
    const hasInnovation =
      (submission.coreInnovation && submission.coreInnovation.trim()) ||
      (data?.coreInnovation && data.coreInnovation.trim());

    if (!hasProblem) {
      const err = new Error(
        "Problem statement / problem description is required for Round 1 Idea Submission."
      );
      err.statusCode = 400;
      throw err;
    }
    if (!hasSolution) {
      const err = new Error(
        "Idea summary and proposed solution is required for Round 1 Idea Submission."
      );
      err.statusCode = 400;
      throw err;
    }
    if (!hasInnovation) {
      const err = new Error(
        "Core innovation and expected impact is required for Round 1 Idea Submission."
      );
      err.statusCode = 400;
      throw err;
    }
  } else {
    // Subsequent rounds (Round 2 Model Dev, Round 3 Integration/Demo)
    // Enforce description
    if (!submission.description || !submission.description.trim()) {
      const err = new Error("Project description is required before submitting.");
      err.statusCode = 400;
      throw err;
    }

    // Validate round-specific submission requirements
    if (targetRound && targetRound.submissionRequirements) {
      const reqs = targetRound.submissionRequirements;
      if (reqs.presentation && !submission.presentationLink && !data?.presentationLink && !submission.pitchDeckUrl) {
        const err = new Error(
          `Presentation link / approach document is required for Round ${roundNum} ("${targetRound.title}").`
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
      if (reqs.video && !submission.videoLink && !data?.videoLink && !submission.demoLink && !data?.demoLink) {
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

  // Update roundSubmissions entry
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex(
    (rs) => rs.roundNumber === roundNum
  );
  const prevEntry = existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx] : null;

  const teamRound = (team.roundStatus || []).find((rs) => rs.roundNumber === roundNum);
  const isEvaluatedOnTeam = teamRound && (teamRound.status === "qualified" || teamRound.status === "not_qualified" || teamRound.status === "evaluated" || teamRound.qualificationStatus === "qualified" || teamRound.qualificationStatus === "not_qualified");
  const isEvaluatedOnSubmission = prevEntry && prevEntry.status === "submitted" && (prevEntry.qualificationStatus === "qualified" || prevEntry.qualificationStatus === "not_qualified");

  if (isEvaluatedOnTeam || isEvaluatedOnSubmission) {
    const err = new Error(
      `Round ${roundNum} has already been evaluated and finalized. Resubmissions are not permitted.`
    );
    err.statusCode = 400;
    throw err;
  }

  const resolvedTitle = (data?.title && data.title.trim()) || submission.title;
  const resolvedDescription = (data?.description && data.description.trim()) || submission.description;
  const resolvedGithub = data?.githubLink !== undefined ? data.githubLink.trim() : (submission.githubLink || "");
  const resolvedDemo = data?.demoLink !== undefined ? data.demoLink.trim() : (submission.demoLink || "");
  const resolvedPresentation = (data?.presentationLink || data?.pitchDeckUrl) !== undefined ? (data.presentationLink || data.pitchDeckUrl).trim() : (submission.presentationLink || "");
  const resolvedVideo = data?.videoLink !== undefined ? data.videoLink.trim() : (submission.videoLink || "");
  const resolvedProblemText = data?.problemStatementText !== undefined ? data.problemStatementText.trim() : (submission.problemStatementText || "");
  const resolvedProposedSolution = data?.proposedSolution !== undefined ? data.proposedSolution.trim() : (submission.proposedSolution || "");
  const resolvedCoreInnovation = data?.coreInnovation !== undefined ? data.coreInnovation.trim() : (submission.coreInnovation || "");
  const resolvedExpectedImpact = data?.expectedImpact !== undefined ? data.expectedImpact.trim() : (submission.expectedImpact || "");

  const now = new Date();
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
    techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map(s => s.trim())) : (submission.techStack || []),
    modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
    attachments: data?.attachments || submission.attachments || [],
    status: "submitted",
    qualificationStatus: "pending",
    version: existingRoundIdx >= 0 ? (roundSubmissions[existingRoundIdx].version || 1) + 1 : 1,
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
    techStack: data?.techStack ? (Array.isArray(data.techStack) ? data.techStack : data.techStack.split(",").map(s => s.trim())) : (submission.techStack || []),
    modelDetails: data?.modelDetails ? data.modelDetails.trim() : (submission.modelDetails || ""),
    attachments: data?.attachments || submission.attachments || [],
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
        status: "submitted",
        round: roundObjId,
        roundNumber: roundNum,
        submittedAt: now,
        submittedBy: studentId,
        roundSubmissions,
      },
      $inc: { version: 1 },
    },
    { new: true }
  )
    .populate("team", "teamName teamNumber members")
    .populate("submittedBy", "name email");

  // Update team roundStatus standing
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

  // In-app notifications to all team members
  try {
    const { notify } = require("./notificationService");
    const User = require("../models/User");
    const leaderUser = await User.findById(studentId).select("name email");
    const leaderName = leaderUser?.name || "Team Leader";

    for (const memberId of team.members) {
      const mIdStr = memberId?._id ? memberId._id.toString() : memberId?.toString();
      if (mIdStr && mIdStr !== studentId.toString()) {
        await notify({
          recipient: mIdStr,
          hackathon: hackathonId,
          type: "submission_received",
          title: `${targetRound?.title || `Round ${roundNum}`} Submitted!`,
          body: `Your Team Leader ${leaderName} has submitted ${submittedSubmission.title} for ${targetRound?.title || `Round ${roundNum}`}.`,
          actionUrl: `/student/hackathons/${hackathonId}/workspace/base`,
        });
      }
    }
  } catch (nErr) {
    console.warn("[submissionService] Notify teammate note:", nErr.message);
  }

  return submittedSubmission;
};


// =============================================
// 3. getSubmission
// =============================================
// @desc   Retrieve the team's submission
// @access Student (via controller)
//         Also used internally by other modules
//
// Does NOT check submission window gates (GATE 4 & 5)
// because a team should always be able to VIEW
// their submission — even after the portal closes
// or after the deadline passes.
const getSubmission = async (hackathonId, studentId) => {
  // Run gates WITHOUT the submission window check and without requiring leader
  // (All team members are entitled to view their team's submission)
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: false,
    requireLeader: false,
  });

  const submission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  })
    .populate("team", "teamName teamNumber members")
    .populate("submittedBy", "name email");

  // Return null if no submission yet — the controller
  // will send a friendly "not yet submitted" message
  return submission;
};

// =============================================
// 4. getSubmissionHistory
// =============================================
// @desc   Retrieve all historical versions of a team's submission
const getSubmissionHistory = async (hackathonId, teamId) => {
  return await SubmissionVersion.find({
    hackathon: hackathonId,
    team: teamId,
  })
    .sort({ versionNumber: -1 })
    .populate("submittedBy", "name email");
};

// Export the service functions
module.exports = {
  createOrUpdateDraft,
  submitProject,
  getSubmission,
  getSubmissionHistory,
  runGates,
  evaluateSubmissionAvailability,
  formatWindowTime,
};

