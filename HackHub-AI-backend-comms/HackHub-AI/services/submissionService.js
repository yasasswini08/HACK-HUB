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
  // GATE 2: Teams must be formed
  // ------------------------------------------
  if (!hackathon.teamsFormed) {
    const err = new Error(
      "Submissions are not yet open. Teams have not been formed for this hackathon."
    );
    err.statusCode = 400;
    throw err;
  }

  // ------------------------------------------
  // GATE 3: Hackathon status check
  // ------------------------------------------
  if (!["ongoing", "reviewing"].includes(hackathon.status)) {
    const err = new Error(
      `Submissions are only accepted when hackathon status is "ongoing" or "reviewing". ` +
      `Current status: "${hackathon.status}".`
    );
    err.statusCode = 400;
    throw err;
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
    if (!targetRound) {
      const err = new Error("Review round not found for this hackathon.");
      err.statusCode = 404;
      throw err;
    }

    // Round lifecycle: must be active
    if (targetRound.status !== "active") {
      const err = new Error(
        `Round ${targetRound.roundNumber} ("${targetRound.title}") is not active. Submissions are only accepted when the round is active.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Submission window: must be open
    if (targetRound.submissionStatus !== "open") {
      const err = new Error(
        `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") are currently closed. Wait for the Organizer to open submissions.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Global hackathon submission gate
    if (hackathon.submissionStatus !== "open") {
      const err = new Error(
        "The submission portal is currently closed. Wait for the Organizer to open submissions."
      );
      err.statusCode = 400;
      throw err;
    }

    // Round deadline enforcement
    const deadline = targetRound.deadline || targetRound.endAt;
    if (deadline && new Date() > new Date(deadline)) {
      const err = new Error(
        `Submissions for Round ${targetRound.roundNumber} ("${targetRound.title}") closed on ${new Date(deadline).toLocaleString()}. The deadline has passed.`
      );
      err.statusCode = 400;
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
    const err = new Error(
      "You have not been assigned to a team yet. Team formation may still be in progress."
    );
    err.statusCode = 400;
    throw err;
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
    (memberId) => memberId.toString() === studentId.toString()
  );

  if (!isMember) {
    const err = new Error(
      "You are not listed as a member of your assigned team. Please contact the Organizer."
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
  } = data;

  const existingSubmission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  const roundNum = targetRound ? targetRound.roundNumber : 1;
  const roundObjId = targetRound ? targetRound._id : null;

  // ------------------------------------------
  // CREATE: No submission exists yet
  // ------------------------------------------
  if (!existingSubmission) {
    if (!title) {
      const err = new Error("Project title is required to create a draft.");
      err.statusCode = 400;
      throw err;
    }

    const roundEntry = {
      round: roundObjId,
      roundNumber: roundNum,
      title: title || "",
      description: description || "",
      githubLink: githubLink || "",
      demoLink: demoLink || "",
      presentationLink: presentationLink || "",
      videoLink: videoLink || "",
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
      title,
      description: description || "",
      githubLink: githubLink || "",
      demoLink: demoLink || "",
      presentationLink: presentationLink || "",
      videoLink: videoLink || "",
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

  const updatedRoundEntry = {
    round: roundObjId,
    roundNumber: roundNum,
    title: title !== undefined ? title : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].title : existingSubmission.title),
    description: description !== undefined ? description : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].description : existingSubmission.description),
    githubLink: githubLink !== undefined ? githubLink : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].githubLink : existingSubmission.githubLink),
    demoLink: demoLink !== undefined ? demoLink : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].demoLink : existingSubmission.demoLink),
    presentationLink: presentationLink !== undefined ? presentationLink : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].presentationLink : existingSubmission.presentationLink),
    videoLink: videoLink !== undefined ? videoLink : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].videoLink : existingSubmission.videoLink),
    attachments: attachments !== undefined ? attachments : (existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].attachments : existingSubmission.attachments),
    status: "draft",
    qualificationStatus: existingRoundIdx >= 0 ? roundSubmissions[existingRoundIdx].qualificationStatus : "pending",
    version: existingRoundIdx >= 0 ? (roundSubmissions[existingRoundIdx].version || 1) + 1 : 1,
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
  if (title !== undefined) updates.title = title;
  if (description !== undefined) updates.description = description;
  if (githubLink !== undefined) updates.githubLink = githubLink;
  if (demoLink !== undefined) updates.demoLink = demoLink;
  if (presentationLink !== undefined) updates.presentationLink = presentationLink;
  if (videoLink !== undefined) updates.videoLink = videoLink;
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

  // Validate core requirements
  if (!submission.title || !submission.title.trim()) {
    const err = new Error("Project title is required before submitting.");
    err.statusCode = 400;
    throw err;
  }

  if (!submission.description || !submission.description.trim()) {
    const err = new Error("Project description is required before submitting.");
    err.statusCode = 400;
    throw err;
  }

  // Validate round-specific submission requirements if present
  if (targetRound && targetRound.submissionRequirements) {
    const reqs = targetRound.submissionRequirements;
    if (reqs.presentation && !submission.presentationLink && !data?.presentationLink) {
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
  }

  // Update roundSubmissions entry
  const roundSubmissions = submission.roundSubmissions || [];
  const existingRoundIdx = roundSubmissions.findIndex(
    (rs) => rs.roundNumber === roundNum
  );

  const now = new Date();
  const submittedRoundEntry = {
    round: roundObjId,
    roundNumber: roundNum,
    title: submission.title,
    description: submission.description,
    githubLink: submission.githubLink,
    demoLink: submission.demoLink,
    presentationLink: submission.presentationLink,
    videoLink: submission.videoLink,
    attachments: submission.attachments,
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
    title: submission.title,
    description: submission.description,
    githubLink: submission.githubLink,
    demoLink: submission.demoLink,
    presentationLink: submission.presentationLink,
    videoLink: submission.videoLink,
    attachments: submission.attachments,
    submittedBy: studentId,
    submittedAt: now,
  });

  const submittedSubmission = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: {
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
  // Run gates WITHOUT the submission window check
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: false,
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
};

