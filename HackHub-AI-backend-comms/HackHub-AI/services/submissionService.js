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
//     VIEW their submission after the window closes.
const runGates = async (hackathonId, studentId, options = {}) => {
  const { checkSubmissionWindow = true } = options;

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
  // Submissions cannot exist without teams.
  // If teamsFormed is false, the student has no
  // team yet and there is nothing to submit for.
  if (!hackathon.teamsFormed) {
    const err = new Error(
      "Submissions are not yet open. Teams have not been formed for this hackathon."
    );
    err.statusCode = 400;
    throw err;
  }

  // ------------------------------------------
  // ------------------------------------------
  // GATE 3: Hackathon must be in "ongoing" or "reviewing" status
  // ------------------------------------------
  // Submissions are valid during the "ongoing" or "reviewing"
  // phases (while review round submission windows are open).
  //
  //   "upcoming" / "open" → Too early. Teams not formed yet.
  //   "completed"         → Hackathon is over.
  if (!["ongoing", "reviewing"].includes(hackathon.status)) {
    const err = new Error(
      `Submissions are only accepted when hackathon status is "ongoing" or "reviewing". ` +
      `Current status: "${hackathon.status}".`
    );
    err.statusCode = 400;
    throw err;
  }

  if (checkSubmissionWindow) {
    // ------------------------------------------
    // GATE 4: Submission portal must be open
    // ------------------------------------------
    // The Organizer explicitly opens the submission
    // window via PATCH /api/review-rounds/:hackathonId/:roundId/submission-status.
    // The global hackathon.submissionStatus is synced
    // for backward compatibility.
    if (hackathon.submissionStatus !== "open") {
      const err = new Error(
        "The submission portal is currently closed. " +
        "Wait for the Organizer to open submissions."
      );
      err.statusCode = 400;
      throw err;
    }

    // ------------------------------------------
    // GATE 5: Per-round submission check
    // ------------------------------------------
    // If there is an active review round, verify its
    // submissionStatus is also "open". This ensures
    // submissions are only accepted for the current
    // round when the organizer has explicitly opened
    // that round's submissions.
    //
    // NOTE: submissionDeadline is deprecated — the
    // organizer now controls submissions per-round
    // rather than relying on a fixed deadline. The
    // deadline field is kept for backward compat but
    // is no longer enforced as a gate.
    if (hackathon.currentReviewRound) {
      const ReviewRound = require("../models/ReviewRound");
      const activeRound = await ReviewRound.findById(hackathon.currentReviewRound);
      if (activeRound && activeRound.submissionStatus !== "open") {
        const err = new Error(
          `Submissions for "${activeRound.title}" are currently closed.`
        );
        err.statusCode = 400;
        throw err;
      }
    }
  }

  // ------------------------------------------
  // GATE 6: Student must belong to a team
  // ------------------------------------------
  // Find the student's registration for this hackathon.
  // The registration.team field is set by teamFormationService.
  // If it is null or missing, the student is not in a team.
  const registration = await Registration.findOne({
    student: studentId,
    hackathon: hackathonId,
    status: "registered",
  }).populate("team");

  if (!registration) {
    const err = new Error(
      "You are not registered for this hackathon."
    );
    err.statusCode = 403;
    throw err;
  }

  if (!registration.team) {
    const err = new Error(
      "You have not been assigned to a team yet. " +
      "Team formation may still be in progress."
    );
    err.statusCode = 400;
    throw err;
  }

  // ------------------------------------------
  // GATE 7: Student must be a member of their team
  // ------------------------------------------
  // This is a defensive check. Under normal operation,
  // Registration.team is set by teamFormationService
  // and always points to a team the student is in.
  //
  // However, this guard protects against:
  //   - Manual database edits by an admin
  //   - Future bugs in the formation algorithm
  //   - Corrupted Registration.team references
  //
  // We fetch the Team document and verify the student's
  // _id actually appears in team.members[].
  //
  // .some() iterates the members array and returns true
  // if ANY element matches. We use .toString() because
  // ObjectId === ObjectId comparison always returns false
  // in JavaScript — both sides must be strings.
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
      "You are not listed as a member of your assigned team. " +
      "Please contact the Organizer to resolve this inconsistency."
    );
    err.statusCode = 403;
    throw err;
  }

  // All gates passed — return what the caller needs
  return { hackathon, registration, team };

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
const createOrUpdateDraft = async (hackathonId, studentId, data) => {
  // Run all 5 submission-window gates
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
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

  // ------------------------------------------
  // Check if a submission already exists
  // ------------------------------------------
  // We use findOne instead of create to implement
  // the "create-or-update" (upsert) pattern manually.
  // Using Mongoose's findOneAndUpdate with upsert:true
  // would skip the version increment logic and the
  // "already submitted" check, so we do it explicitly.
  const existingSubmission = await Submission.findOne({
    hackathon: hackathonId,
    team: team._id,
  });

  // ------------------------------------------
  // CREATE: No submission exists yet
  // ------------------------------------------
  if (!existingSubmission) {
    // Require at minimum a title to create a draft
    if (!title) {
      const err = new Error(
        "Project title is required to create a draft."
      );
      err.statusCode = 400;
      throw err;
    }

    const submission = await Submission.create({
      hackathon: hackathonId,
      team: team._id,
      submittedBy: studentId,
      title,
      description: description || "",
      githubLink: githubLink || "",
      demoLink: demoLink || "",
      presentationLink: presentationLink || "",
      videoLink: videoLink || "",
      attachments: attachments || [],
      status: "draft",
      version: 1,  // First version
      // submittedAt defaults to null (set in schema)
    });

    return {
      action: "created",
      submission,
    };
  }

  // ------------------------------------------
  // UPDATE: Submission already exists
  // ------------------------------------------

  // Immutability rule:
  // Once a team has officially submitted, their
  // submission content is LOCKED.
  // The Organizer and Judge must see exactly what
  // the team delivered — no post-submission edits.
  //
  // If the team wants to make changes, they must
  // ask the Organizer to reopen the submission window
  if (existingSubmission.status !== "draft") {
    // Check if active round permits resubmissions
    const hackathon = await Hackathon.findById(hackathonId);
    const activeRound = hackathon && hackathon.currentReviewRound
      ? await ReviewRound.findById(hackathon.currentReviewRound)
      : null;

    const resubPolicy = activeRound ? activeRound.resubmissionPolicy : null;
    const allowResubmission = resubPolicy ? resubPolicy.allowResubmission : true;

    if (!allowResubmission) {
      const err = new Error(
        "Resubmissions are disabled for this round. Your project is locked."
      );
      err.statusCode = 400;
      throw err;
    }

    const versionCount = await SubmissionVersion.countDocuments({ submission: existingSubmission._id });
    if (resubPolicy && resubPolicy.maxAttempts && versionCount >= resubPolicy.maxAttempts) {
      const err = new Error(
        `Maximum resubmission attempts (${resubPolicy.maxAttempts}) reached for this round.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Archive current submission as a historical version before updating
    await SubmissionVersion.create({
      submission: existingSubmission._id,
      hackathon: hackathonId,
      team: team._id,
      round: activeRound ? activeRound._id : null,
      versionNumber: versionCount + 1,
      title: existingSubmission.title,
      description: existingSubmission.description,
      githubLink: existingSubmission.githubLink,
      demoLink: existingSubmission.demoLink,
      presentationLink: existingSubmission.presentationLink,
      videoLink: existingSubmission.videoLink,
      attachments: existingSubmission.attachments,
      submittedBy: existingSubmission.submittedBy,
      submittedAt: existingSubmission.submittedAt || new Date(),
    });
  }

  // Build the update object with only the fields
  // the client sent (don't overwrite with undefined)
  const updates = {};
  if (title !== undefined)            updates.title = title;
  if (description !== undefined)      updates.description = description;
  if (githubLink !== undefined)       updates.githubLink = githubLink;
  if (demoLink !== undefined)         updates.demoLink = demoLink;
  if (presentationLink !== undefined) updates.presentationLink = presentationLink;
  if (videoLink !== undefined)        updates.videoLink = videoLink;
  if (attachments !== undefined)      updates.attachments = attachments;

  // Update submittedBy to the student who made this edit
  // (tracks the last person who modified the draft)
  updates.submittedBy = studentId;

  // Increment version using $inc (atomic).
  // This ensures concurrent edits from two team
  // members don't both read version=2 and both
  // write version=3 — MongoDB handles it correctly.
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
// @desc   Officially submit the team's project
// @access Student only (via controller)
//
// This function transitions the submission from
// "draft" to "submitted" — the final, locked state.
// Supports resubmission when enabled by organizer round policy.
const submitProject = async (hackathonId, studentId) => {
  // Run all 5 submission-window gates
  const { team } = await runGates(hackathonId, studentId, {
    checkSubmissionWindow: true,
  });

  // ------------------------------------------
  // Find the team's existing submission
  // ------------------------------------------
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

  // ------------------------------------------
  // Check double submission / resubmission
  // ------------------------------------------
  if (submission.status === "submitted") {
    const hackathon = await Hackathon.findById(hackathonId);
    const activeRound = hackathon && hackathon.currentReviewRound
      ? await ReviewRound.findById(hackathon.currentReviewRound)
      : null;

    const resubPolicy = activeRound ? activeRound.resubmissionPolicy : null;
    const allowResubmission = resubPolicy ? resubPolicy.allowResubmission : true;

    if (!allowResubmission) {
      const err = new Error(
        "Your project has already been submitted. Resubmissions are disabled for this round."
      );
      err.statusCode = 400;
      throw err;
    }

    const versionCount = await SubmissionVersion.countDocuments({ submission: submission._id });
    if (resubPolicy && resubPolicy.maxAttempts && versionCount >= resubPolicy.maxAttempts) {
      const err = new Error(
        `Maximum resubmission attempts (${resubPolicy.maxAttempts}) reached for this round.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Archive previous version
    await SubmissionVersion.create({
      submission: submission._id,
      hackathon: hackathonId,
      team: team._id,
      round: activeRound ? activeRound._id : null,
      versionNumber: versionCount + 1,
      title: submission.title,
      description: submission.description,
      githubLink: submission.githubLink,
      demoLink: submission.demoLink,
      presentationLink: submission.presentationLink,
      videoLink: submission.videoLink,
      attachments: submission.attachments,
      submittedBy: submission.submittedBy,
      submittedAt: submission.submittedAt || new Date(),
    });
  }


  // ------------------------------------------
  // Validate required fields before locking
  // ------------------------------------------
  // Both title and description must be present.
  // We don't require links — some teams may have
  // a private repo or no live demo.
  if (!submission.title || !submission.title.trim()) {
    const err = new Error(
      "Project title is required before submitting."
    );
    err.statusCode = 400;
    throw err;
  }

  if (!submission.description || !submission.description.trim()) {
    const err = new Error(
      "Project description is required before submitting."
    );
    err.statusCode = 400;
    throw err;
  }

  // ------------------------------------------
  // Lock the submission
  // ------------------------------------------
  // Set status to "submitted", record the exact
  // timestamp, and increment version one final time.
  const submittedSubmission = await Submission.findByIdAndUpdate(
    submission._id,
    {
      $set: {
        status: "submitted",
        submittedAt: new Date(),
        submittedBy: studentId, // Record who pressed submit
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

