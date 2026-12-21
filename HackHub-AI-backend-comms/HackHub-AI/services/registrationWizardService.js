// =============================================
//      HackHub AI — Registration Wizard Service
// =============================================
// Implements the multi-step registration flow
// (spec section 7):
//
//   Register → Team Formation Choice → Team Details →
//   Team Members → Skills → Payment → QR Code →
//   UTR/Transaction ID → Payment Verification →
//   Final Register → Registration Created
//
// Key rule: clicking "Register" no longer immediately
// creates a confirmed registration. A Registration
// document is created in "draft" status and moves
// through currentStep as the student progresses. Only
// the final step transitions status to "registered".
//
// Each function here is a focused step handler so the
// controller stays thin and each step's validation
// lives in exactly one place.
// =============================================

const Registration = require("../models/Registration");
const Hackathon = require("../models/Hackathon");
const Team = require("../models/Team");
const User = require("../models/User");
const Payment = require("../models/Payment");
const AuditLog = require("../models/AuditLog");
const { sendRegistrationConfirmation, sendTeamInvitationEmail } = require("./emailService");
const { notify, notifyMany } = require("./notificationService");
const {
  assertRegistrationOpen,
  syncRegistrationStatus,
  computeRegistrationStatus,
} = require("../utils/registrationTiming");
const { autoSyncLifecycleStage } = require("./lifecycleService");
const { generateUniqueInviteCode } = require("../utils/inviteCodeGenerator");
const { getFrontendUrl } = require("../utils/frontendUrl");

// ---------------------------------------------
// Small helper — throw an Error with an HTTP status
// code attached, matching the pattern used across the
// existing service layer (teamFormationService, etc).
// ---------------------------------------------
const fail = (message, statusCode = 400) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

// ---------------------------------------------
// loadHackathonForWizard — shared guards used by
// every step: hackathon must exist and registration
// must currently be open, per SERVER-COMPUTED time
// (spec Part D). Never trusts a cached status field or
// the client's clock — assertRegistrationOpen()
// recomputes live from registrationStartAt /
// registrationDeadline / registrationOverride /
// registrationCount at the moment of this call.
// ---------------------------------------------
const loadHackathonForWizard = async (hackathonId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);

  await syncRegistrationStatus(hackathon); // keep the cached field fresh for dashboards
  await autoSyncLifecycleStage(hackathon);
  assertRegistrationOpen(hackathon); // the actual, authoritative gate

  return hackathon;
};

// =============================================
// STEP 0 — Start / resume the wizard
// =============================================
// Idempotent: if a draft (or in-progress) registration
// already exists for this student+hackathon, it is
// returned as-is so the wizard resumes exactly where
// the student left off (spec: "Preserve entered data
// between steps").
const startOrResume = async (hackathonId, studentId) => {
  const hackathon = await loadHackathonForWizard(hackathonId);

  let registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });

  if (registration && registration.status === "registered") {
    return { hackathon, registration };
  }
  if (registration && registration.status === "withdrawn") {
    // Allow re-starting after a withdrawal by resetting
    // the existing document rather than violating the
    // unique (student, hackathon) index with a duplicate.
    registration.status = "draft";
    registration.currentStep = "team_choice";
    registration.teamFormationMode = null;
    registration.team = null;
    registration.payment = null;
    registration.withdrawnAt = null;
    await registration.save();
  }

  if (!registration) {
    const existingTeam = await Team.findOne({ hackathon: hackathonId, members: studentId });
    registration = await Registration.create({
      student: studentId,
      hackathon: hackathonId,
      status: "draft",
      currentStep: existingTeam ? "skills" : "team_choice",
      team: existingTeam ? existingTeam._id : null,
      teamFormationMode: existingTeam ? "existing_team" : null,
      payment: existingTeam?.isPaid && existingTeam.payment ? existingTeam.payment : null,
    });
  } else {
    // If registration is attached to a team or student joined an existing team
    if (!registration.team) {
      const existingTeam = await Team.findOne({ hackathon: hackathonId, members: studentId });
      if (existingTeam) {
        registration.team = existingTeam._id;
        registration.teamFormationMode = "existing_team";
        if (registration.currentStep === "team_choice") {
          registration.currentStep = "skills";
        }
      }
    }
    if (registration.team) {
      const team = await Team.findById(registration.team);
      if (team && team.isPaid && team.payment && !registration.payment) {
        registration.payment = team.payment;
        await registration.save();
      }
    }
  }

  return { hackathon, registration };
};

// =============================================
// STEP 1 — Team formation choice
// =============================================
const setTeamChoice = async (hackathonId, studentId, mode) => {
  if (!["existing_team", "individual"].includes(mode)) {
    throw fail("teamFormationMode must be 'existing_team' or 'individual'", 400);
  }

  const hackathon = await loadHackathonForWizard(hackathonId);

  const acceptedMode = mode === "individual" ? "individual_ai" : mode;
  if (
    !hackathon.teamFormationModes.includes(mode) &&
    !hackathon.teamFormationModes.includes(acceptedMode)
  ) {
    throw fail(`This hackathon does not accept "${mode}" registrations`, 400);
  }

  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || registration.status !== "draft") {
    throw fail("Start the registration wizard before choosing a team mode", 400);
  }

  registration.teamFormationMode = mode;
  // Individual mode skips straight to skills capture —
  // there is no team to name or invite members to yet;
  // AI forms the team later (Mode B, spec section 6).
  registration.currentStep = mode === "existing_team" ? "team_details" : "skills";
  await registration.save();

  return registration;
};

// =============================================
// STEP 2 — Team details (Mode A only)
// =============================================
const setTeamDetails = async (hackathonId, studentId, { teamName, description }) => {
  await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });

  if (!registration || registration.teamFormationMode !== "existing_team") {
    throw fail("Team details only apply when you chose 'I already have a team'", 400);
  }
  if (!teamName || !teamName.trim()) {
    throw fail("Team name is required", 400);
  }

  let team;
  if (registration.team) {
    team = await Team.findById(registration.team);
  }

  if (!team) {
    // teamNumber is a display sequence, consistent with
    // the numbering AI-formed teams already use.
    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    // Generate secure 6-digit invite code (Requirement 6)
    const inviteCode = await generateUniqueInviteCode(hackathonId);
    team = await Team.create({
      hackathon: hackathonId,
      teamNumber: teamCount + 1,
      teamName: teamName.trim(),
      description: (description || "").trim(),
      members: [studentId],
      formationMode: "manual",
      formedByAI: false,
      createdBy: studentId,
      status: "forming",
      inviteCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });
    registration.team = team._id;
  } else {
    // AI must never break or modify a manually created
    // team — but the CREATOR editing their own draft team
    // before finalization is expected and safe.
    team.teamName = teamName.trim();
    team.description = (description || "").trim();
    if (!team.inviteCode) {
      team.inviteCode = await generateUniqueInviteCode(hackathonId);
      team.inviteCodeStatus = "active";
    }
    await team.save();
  }

  // In the 5-step registration flow:
  // Step 1: Team Details -> Step 2: Skills & Preferences -> Step 3: Review/Members -> Step 4: Confirm -> Step 5: Complete
  registration.currentStep = "skills";
  await registration.save();

  return { registration, team };
};

// =============================================
// STEP 3 — Team members (Mode A only)
// =============================================
// memberEmails: array of email addresses for teammates
// (in addition to the creator, who is already a member).
//
// REQUIREMENT 1: Every added teammate must have a valid,
// existing HackHub account. Unregistered emails are strictly
// rejected with an actionable error.
const setMembers = async (hackathonId, studentId, memberEmails = []) => {
  const hackathon = await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });

  if (!registration || registration.teamFormationMode !== "existing_team" || !registration.team) {
    throw fail("Add team details before adding members", 400);
  }

  const team = await Team.findById(registration.team);
  if (!team) throw fail("Team not found", 404);

  // Check authoritative organizer finalization lock
  if (isTeamFinalizedLock(team, hackathon)) {
    throw fail("Team membership is locked because the team has been finalized by the organizer.", 400);
  }

  const rawEmails = Array.isArray(memberEmails) ? memberEmails : [];
  const normalizedEmails = rawEmails.map((e) => (e || "").trim().toLowerCase()).filter(Boolean);

  // Check for duplicate inputs in the requested array
  const seenEmails = new Set();
  for (const email of normalizedEmails) {
    if (seenEmails.has(email)) {
      throw fail(`Duplicate teammate email detected: "${email}". Each teammate can only be added once.`, 400);
    }
    seenEmails.add(email);
  }

  const totalSize = 1 + normalizedEmails.length; // +1 for creator/leader
  if (totalSize > hackathon.maxTeamSize) {
    throw fail(
      `This hackathon allows a maximum of ${hackathon.maxTeamSize} members per team (including you). You submitted ${totalSize} members.`,
      400
    );
  }

  // Ensure team has a valid active 6-digit invite code
  if (!team.inviteCode || team.inviteCodeStatus !== "active") {
    team.inviteCode = await generateUniqueInviteCode(hackathonId);
    team.inviteCodeStatus = "active";
    team.inviteCodeCreatedAt = new Date();
  }

  // Get current creator user to ensure leader doesn't add themselves as teammate
  const leaderUser = await User.findById(studentId);
  const leaderEmail = leaderUser?.email?.toLowerCase();

  const resolvedUsers = [];

  for (const email of normalizedEmails) {
    if (leaderEmail && email === leaderEmail) {
      throw fail("You cannot add yourself as a teammate (you are already the team leader).", 400);
    }

    // Verify existing HackHub student account (Requirement 1)
    const user = await User.findOne({ email, role: "student" });
    if (!user) {
      throw fail(
        "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
        400
      );
    }

    if (user._id.toString() === studentId.toString()) {
      throw fail("You cannot add yourself as a teammate (you are already the team leader).", 400);
    }

    // Conflict check: participant cannot join multiple teams in the same hackathon
    const conflict = await Team.findOne({
      hackathon: hackathonId,
      _id: { $ne: team._id },
      members: user._id,
    });
    if (conflict) {
      throw fail(`${user.name} (${email}) is already on another team ("${conflict.teamName}") for this hackathon`, 400);
    }

    resolvedUsers.push(user);
  }

  // Preserve existing confirmed team members (creator + whoever already explicitly joined)
  const confirmedMemberSet = new Set((team.members || []).map((m) => m.toString()));
  confirmedMemberSet.add(studentId.toString());
  team.members = Array.from(confirmedMemberSet);

  if (!team.invitations) {
    team.invitations = [];
  }

  // For each requested teammate not already in team.members, record invitation and send invite
  const joinUrl = `${getFrontendUrl()}/student/hackathons/${hackathonId}/register`;
  for (const teammate of resolvedUsers) {
    const isAlreadyMember = confirmedMemberSet.has(teammate._id.toString());
    if (isAlreadyMember) {
      continue;
    }

    let existingInvite = team.invitations.find(
      (inv) =>
        inv.status === "pending" &&
        (inv.recipientEmail === teammate.email.toLowerCase() ||
          (inv.recipient && inv.recipient.toString() === teammate._id.toString()))
    );

    if (!existingInvite) {
      const invitationDoc = {
        recipientEmail: teammate.email.toLowerCase(),
        recipient: teammate._id,
        recipientName: teammate.name,
        status: "pending",
        inviteCode: team.inviteCode,
        invitedBy: studentId,
        sentAt: new Date(),
      };
      team.invitations.push(invitationDoc);

      // Send the invitation email
      try {
        await sendTeamInvitationEmail({
          toEmail: teammate.email,
          participantName: teammate.name,
          teamLeaderName: leaderUser?.name || "Team Leader",
          teamName: team.teamName,
          hackathonName: hackathon.title,
          teamInviteCode: team.inviteCode,
          joinUrl,
        });
      } catch (err) {
        console.warn("Team invite email dispatch error:", err.message);
      }

      // Send in-app notification
      try {
        await notify({
          recipient: teammate._id,
          hackathon: hackathonId,
          type: "team_invitation",
          title: `Team Invitation: ${team.teamName}`,
          body: `${leaderUser?.name || "Team Leader"} has invited you to join "${team.teamName}" for ${hackathon.title}. Your 6-digit invite code is: ${team.inviteCode}`,
          actionUrl: `/student/hackathons/${hackathonId}/register`,
        });
      } catch (_) {}

      // Record in AuditLog
      try {
        await AuditLog.create({
          hackathon: hackathonId,
          actor: studentId,
          action: "TEAM_INVITATION_SENT",
          details: {
            teamId: team._id,
            teamName: team.teamName,
            recipientId: teammate._id,
            recipientEmail: teammate.email,
            inviteCode: team.inviteCode,
          },
          timestamp: new Date(),
        });
      } catch (_) {}
    }
  }

  await team.save();

  // If team is already paid, or hackathon is free, move to confirmation, else payment
  if (team.isPaid || hackathon.registrationFee <= 0) {
    registration.currentStep = "confirmation";
  } else {
    registration.currentStep = "payment";
  }
  await registration.save();

  return { registration, team, resolvedMembers: resolvedUsers };
};

// =============================================
// VALIDATE TEAMMATE (Requirement 1 Endpoint Helper)
// =============================================
const validateTeammate = async (hackathonId, studentId, email) => {
  if (!email || !email.trim()) {
    throw fail("Teammate email is required.", 400);
  }

  const normalized = email.trim().toLowerCase();
  const leaderUser = await User.findById(studentId);
  if (leaderUser?.email?.toLowerCase() === normalized) {
    return {
      valid: false,
      code: "SELF_ADD",
      message: "You cannot add yourself as a teammate (you are already the team leader).",
    };
  }

  const candidate = await User.findOne({ email: normalized, role: "student" });
  if (!candidate) {
    return {
      valid: false,
      code: "NOT_REGISTERED",
      message: "This email is not registered on HackHub. Ask your teammate to create a HackHub account before adding them.",
    };
  }

  if (candidate._id.toString() === studentId.toString()) {
    return {
      valid: false,
      code: "SELF_ADD",
      message: "You cannot add yourself as a teammate (you are already the team leader).",
    };
  }

  // Check if candidate is already in a team for this hackathon
  const conflict = await Team.findOne({
    hackathon: hackathonId,
    members: candidate._id,
  });
  if (conflict) {
    return {
      valid: false,
      code: "ALREADY_IN_TEAM",
      message: `${candidate.name} is already registered with team "${conflict.teamName}" for this hackathon.`,
      conflictTeamName: conflict.teamName,
    };
  }

  return {
    valid: true,
    user: {
      _id: candidate._id,
      name: candidate.name,
      email: candidate.email,
      skills: candidate.skills || [],
      experienceLevel: candidate.experienceLevel || "beginner",
    },
  };
};

// =============================================
// AUTHORITATIVE TEAM FINALIZATION LOCK CHECK
// =============================================
// Only authoritative organizer team finalization (team.isFinalized === true),
// terminal team states (eliminated/disqualified/winner), or terminal
// hackathon stages (results/completed) lock team membership.
// Team creation, leader assignment, payment, problem allocation,
// hackathon.teamsFormed, or being in team_finalization MUST NOT trigger
// the finalized lock on an unfinalized team.
const TERMINAL_LOCKED_STAGES = ["results", "completed"];

const isTeamFinalizedLock = (team, hackathon) => {
  if (!team) return false;
  if (team.isFinalized === true) return true;
  if (["eliminated", "disqualified", "winner"].includes(team.status)) return true;
  if (hackathon && TERMINAL_LOCKED_STAGES.includes(hackathon.lifecycleStage)) return true;
  return false;
};

const normalizeInviteCode = (inviteCode) => {
  const code =
    typeof inviteCode === "number"
      ? String(inviteCode).padStart(6, "0")
      : String(inviteCode || "").trim();
  if (!code || !/^\d{6}$/.test(code)) {
    throw fail("Invite code must be exactly 6 numeric digits (e.g. 004812).", 400);
  }
  return code;
};

const resolveTeamInviteContext = async ({
  hackathonId,
  studentId,
  inviteCode,
  targetEmail,
  populateLeader = false,
}) => {
  const code = normalizeInviteCode(inviteCode);
  const hackathon = await loadHackathonForWizard(hackathonId);
  const student = await User.findById(studentId);
  if (!student) throw fail("Student account not found", 404);

  if (targetEmail && String(targetEmail).trim()) {
    const normTarget = String(targetEmail).trim().toLowerCase();
    if (student.email?.toLowerCase() !== normTarget) {
      throw fail("This invitation is targeted to a different email address.", 400);
    }
  }

  let teamQuery = Team.findOne({ hackathon: hackathonId, inviteCode: code }).populate(
    "members",
    "name email"
  );
  if (populateLeader) {
    teamQuery = teamQuery.populate("leader", "name email");
  }
  const team = await teamQuery;

  if (!team) {
    throw fail(
      "No team found matching that 6-digit code for this hackathon. Please check the code with your team leader.",
      404
    );
  }

  if (team.inviteCodeStatus === "revoked") {
    throw fail(
      "This invite code has been revoked by the team leader. Please request an active invite code.",
      400
    );
  }

  if (team.inviteCodeStatus === "expired") {
    throw fail("This invite code has expired.", 400);
  }

  // Authoritative organizer finalization lock must be checked per team,
  // independent of global hackathon.teamsFormed or team_finalization stage.
  if (isTeamFinalizedLock(team, hackathon)) {
    throw fail(
      "Team membership is locked because this team has been finalized by the organizer.",
      400
    );
  }

  // Check registration window (already-registered participants awaiting team
  // finalization may join unfinalized teams during team_finalization).
  const liveRegStatus = computeRegistrationStatus(hackathon, new Date());
  const isRegistrationClosed =
    liveRegStatus === "closed" || liveRegStatus === "full";
  if (isRegistrationClosed) {
    const existingReg = await Registration.findOne({
      student: studentId,
      hackathon: hackathonId,
    });
    const canJoinAwaitingFinalization =
      existingReg &&
      existingReg.status === "registered" &&
      !TERMINAL_LOCKED_STAGES.includes(hackathon.lifecycleStage);
    if (!canJoinAwaitingFinalization) {
      throw fail("Registration for this hackathon is closed.", 400);
    }
  }

  const alreadyInThisTeam = (team.members || []).some(
    (m) => (m._id ? m._id.toString() : m.toString()) === studentId.toString()
  );
  if (alreadyInThisTeam) {
    throw fail(`You are already a member of "${team.teamName}".`, 400);
  }

  const conflictTeam = await Team.findOne({
    hackathon: hackathonId,
    _id: { $ne: team._id },
    members: studentId,
  });
  if (conflictTeam) {
    throw fail(
      `You are already registered with team "${conflictTeam.teamName}" for this hackathon.`,
      400
    );
  }

  if (team.members.length >= hackathon.maxTeamSize) {
    throw fail(
      `Team "${team.teamName}" has already reached the maximum ${
        populateLeader ? "capacity" : "size"
      } of ${hackathon.maxTeamSize} members.`,
      400
    );
  }

  return { code, hackathon, student, team };
};

// =============================================
// VALIDATE 6-DIGIT INVITE CODE (Lookup & Preview)
// =============================================
const validateInviteCode = async (hackathonId, studentId, inviteCode, targetEmail) => {
  const { hackathon, team } = await resolveTeamInviteContext({
    hackathonId,
    studentId,
    inviteCode,
    targetEmail,
    populateLeader: true,
  });

  const leaderObj = typeof team.leader === "object" && team.leader ? team.leader : null;
  const leaderName = leaderObj?.name || (leaderObj?.email ? leaderObj.email : "Team Leader");

  return {
    valid: true,
    team: {
      id: team._id,
      teamName: team.teamName,
      description: team.description || "",
      leaderName,
      leaderEmail: leaderObj?.email || "",
      memberCount: team.members.length,
      maxTeamSize: hackathon.maxTeamSize,
      isPaid: Boolean(team.isPaid),
      isFinalized: Boolean(team.isFinalized),
    },
  };
};

// =============================================
// JOIN TEAM BY 6-DIGIT INVITE CODE (Requirement 6)
// =============================================
const joinByInviteCode = async (hackathonId, studentId, inviteCode, targetEmail) => {
  const { code, hackathon, student, team } = await resolveTeamInviteContext({
    hackathonId,
    studentId,
    inviteCode,
    targetEmail,
    populateLeader: false,
  });

  // Concurrency-safe atomic update
  const updatedTeam = await Team.findOneAndUpdate(
    {
      _id: team._id,
      hackathon: hackathonId,
      isFinalized: { $ne: true },
      $expr: { $lt: [{ $size: "$members" }, hackathon.maxTeamSize] },
    },
    {
      $push: {
        members: studentId,
        membershipHistory: {
          action: "add",
          actor: studentId,
          affectedMember: studentId,
          timestamp: new Date(),
          reason: "Joined via 6-digit invite code",
        },
      },
    },
    { new: true }
  ).populate("members", "name email skills");

  if (!updatedTeam) {
    throw fail("Unable to join team: team reached capacity or was finalized concurrently.", 400);
  }

  // Update invitation status if a pending invitation exists for this student
  try {
    let invUpdated = false;
    if (Array.isArray(updatedTeam.invitations)) {
      for (const inv of updatedTeam.invitations) {
        if (
          inv.status === "pending" &&
          ((inv.recipient && inv.recipient.toString() === studentId.toString()) ||
            (inv.recipientEmail && inv.recipientEmail.toLowerCase() === student.email?.toLowerCase()))
        ) {
          inv.status = "accepted";
          invUpdated = true;
        }
      }
    }
    if (invUpdated) {
      updatedTeam.markModified("invitations");
      await updatedTeam.save();
    }
  } catch (_) {}

  // Update or create student's registration
  let registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration) {
    registration = await Registration.create({
      student: studentId,
      hackathon: hackathonId,
      status: "draft",
      team: updatedTeam._id,
      teamFormationMode: "existing_team",
      currentStep: "skills",
      payment: updatedTeam.isPaid && updatedTeam.payment ? updatedTeam.payment : null,
    });
  } else {
    registration.team = updatedTeam._id;
    registration.teamFormationMode = "existing_team";
    if (updatedTeam.isPaid && updatedTeam.payment) {
      registration.payment = updatedTeam.payment;
    }
    // Continue registration wizard from the correct step: Skills & Preferences
    if (registration.status !== "registered") {
      registration.currentStep = "skills";
    }
    await registration.save();
  }

  // Notify team leader
  try {
    const leaderId = updatedTeam.getLeaderId();
    if (leaderId && leaderId.toString() !== studentId.toString()) {
      await notify({
        recipient: leaderId,
        hackathon: hackathonId,
        type: "team_update",
        title: "New Teammate Joined",
        body: `${student.name} joined your team "${updatedTeam.teamName}" using your 6-digit invite code.`,
        actionUrl: `/student/hackathons/${hackathonId}/workspace/team`,
      });
    }
  } catch (_) {}

  // Audit log
  try {
    await AuditLog.create({
      hackathon: hackathonId,
      actor: studentId,
      action: "TEAM_JOINED",
      details: {
        teamId: updatedTeam._id,
        teamName: updatedTeam.teamName,
        studentId,
        inviteCode: code,
      },
      timestamp: new Date(),
    });
  } catch (_) {}

  return { registration, team: updatedTeam };
};

// =============================================
// STEP 4 — Skills / preferences
// =============================================
// Captured on the Registration itself (per-hackathon
// preferences, spec section 6 Mode B), not just the
// User profile, since a student's domain interest can
// differ per event.
const setSkills = async (
  hackathonId,
  studentId,
  { skills = [], technologyPreferences = [], domainInterests = [], preferredDomain = "", experienceLevel = "" }
) => {
  const hackathon = await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || registration.status !== "draft") {
    throw fail("Start the registration wizard first", 400);
  }

  registration.skills = Array.isArray(skills) ? skills : [];
  registration.technologyPreferences = Array.isArray(technologyPreferences) ? technologyPreferences : [];
  registration.domainInterests = Array.isArray(domainInterests) ? domainInterests : [];
  if (preferredDomain) registration.preferredDomain = preferredDomain.trim();
  if (experienceLevel) registration.experienceLevel = experienceLevel;

  // If mode is existing_team, advance to members (Step 3: Review)
  // If solo, advance to payment or confirmation
  if (registration.teamFormationMode === "existing_team") {
    registration.currentStep = "members";
  } else {
    registration.currentStep = hackathon.registrationFee > 0 ? "payment" : "confirmation";
  }
  await registration.save();

  return registration;
};

// =============================================
// STEP 5a — Initiate payment (creates/returns the
// Payment record + QR/UPI details for the student to
// pay against)
// =============================================
const initiatePayment = async (hackathonId, studentId) => {
  const hackathon = await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || registration.status !== "draft") {
    throw fail("Complete the earlier steps before proceeding to payment", 400);
  }

  if (hackathon.registrationFee <= 0) {
    // Nothing to pay — skip straight to confirmation.
    registration.currentStep = "confirmation";
    await registration.save();
    return { registration, payment: null, paymentConfig: null };
  }

  // One Payment Per Team: If the team is already paid, auto-satisfy payment
  if (registration.team) {
    const team = await Team.findById(registration.team);
    if (team && (team.isPaid || team.payment)) {
      const verifiedTeamPayment = team.payment ? await Payment.findById(team.payment) : null;
      if (team.isPaid || (verifiedTeamPayment && verifiedTeamPayment.status === "verified")) {
        registration.payment = team.payment;
        registration.currentStep = "confirmation";
        await registration.save();
        return {
          registration,
          payment: verifiedTeamPayment,
          paymentConfig: null,
          teamAlreadyPaid: true,
        };
      }
    }
  }

  let payment = registration.payment ? await Payment.findById(registration.payment) : null;
  if (!payment) {
    payment = await Payment.create({
      hackathon: hackathonId,
      registration: registration._id,
      team: registration.team,
      submittedBy: studentId,
      amount: hackathon.registrationFee,
      status: "pending",
    });
    registration.payment = payment._id;
  }

  registration.status = "pending_payment";
  registration.currentStep = "payment";
  await registration.save();

  return { registration, payment, paymentConfig: hackathon.paymentConfig };
};

// =============================================
// STEP 5b — Student submits UTR / transaction reference
// =============================================
const submitPaymentReference = async (hackathonId, studentId, transactionReference) => {
  if (!transactionReference || !transactionReference.trim()) {
    throw fail("Transaction / UTR number is required", 400);
  }

  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || !registration.payment) {
    throw fail("Initiate payment before submitting a transaction reference", 400);
  }
  if (registration.status === "withdrawn" || registration.status === "rejected") {
    throw fail(`Cannot submit payment reference for a ${registration.status} registration`, 400);
  }
  if (registration.status === "registered") {
    throw fail("Registration is already completed", 400);
  }

  const payment = await Payment.findById(registration.payment);
  if (!payment) throw fail("Payment record not found", 404);
  if (payment.status === "verified") {
    throw fail("Payment has already been verified", 400);
  }

  payment.transactionReference = transactionReference.trim();
  payment.status = "submitted";
  payment.submittedAt = new Date();
  payment.rejectionReason = "";
  await payment.save();

  registration.status = "payment_review";
  registration.currentStep = "payment";
  await registration.save();

  return { registration, payment };
};

// =============================================
// STEP 5c — Organizer verifies (or rejects) a payment
// =============================================
const verifyPayment = async (hackathonId, organizerId, paymentId, { approve, rejectionReason }) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only verify payments for hackathons you own.", 403);
  }

  const payment = await Payment.findById(paymentId);
  if (!payment || payment.hackathon.toString() !== hackathonId.toString()) {
    throw fail("Payment not found for this hackathon", 404);
  }
  if (payment.status !== "submitted") {
    throw fail(`Cannot verify a payment in "${payment.status}" status`, 400);
  }

  const registration = await Registration.findById(payment.registration);

  if (approve) {
    payment.status = "verified";
    payment.verifiedBy = organizerId;
    payment.verifiedAt = new Date();
    await payment.save();

    // Mark team paid and link payment (One Payment Per Team)
    const linkedTeamId = payment.team || (registration && registration.team);
    if (linkedTeamId) {
      await Team.findByIdAndUpdate(linkedTeamId, {
        isPaid: true,
        payment: payment._id,
        status: "active",
      });
      await Registration.updateMany(
        { team: linkedTeamId, hackathon: hackathonId },
        { $set: { payment: payment._id, currentStep: "confirmation" } }
      );
    }

    if (registration) {
      registration.currentStep = "confirmation";
      await registration.save();
    }

    await notify({
      recipient: payment.submittedBy,
      hackathon: hackathonId,
      type: "payment_verification",
      title: "Payment verified",
      body: `Your payment of ₹${payment.amount} has been verified. You can now complete your registration.`,
    });
  } else {
    payment.status = "rejected";
    payment.rejectionReason = (rejectionReason || "").trim() || "Payment could not be verified.";
    payment.verifiedBy = organizerId;
    payment.verifiedAt = new Date();
    await payment.save();

    if (registration) {
      registration.status = "pending_payment";
      registration.currentStep = "payment";
      await registration.save();
    }

    await notify({
      recipient: payment.submittedBy,
      hackathon: hackathonId,
      type: "payment_verification",
      title: "Payment could not be verified",
      body: payment.rejectionReason,
    });
  }

  return payment;
};

// =============================================
// STEP 6 — Final register
// =============================================
const finalizeRegistration = async (hackathonId, studentId) => {
  const hackathon = await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });

  if (!registration) {
    throw fail("No registration found for this hackathon. Please start registration first.", 404);
  }
  if (registration.status === "withdrawn" || registration.status === "rejected") {
    throw fail(`This registration has been ${registration.status}.`, 400);
  }

  const wasRegistered = registration.status === "registered";

  // Validate team mode before finalizing if not already registered
  if (!wasRegistered) {
    if (!registration.teamFormationMode) {
      throw fail("Choose a team formation mode before finalizing registration", 400);
    }
    if (registration.teamFormationMode === "existing_team" && !registration.team) {
      throw fail("Add your team details before finalizing registration", 400);
    }
  }

  // Authoritative payment check for paid hackathons
  if (hackathon.registrationFee > 0) {
    const team = registration.team ? await Team.findById(registration.team) : null;
    const isTeamPaid = Boolean(team && team.isPaid);
    const payment = registration.payment ? await Payment.findById(registration.payment) : null;
    const isPaymentVerified = Boolean(payment && payment.status === "verified");

    if (!isTeamPaid && !isPaymentVerified) {
      throw fail(
        "Your payment has not yet been verified by the organizer. Please wait for verification before finalizing.",
        400
      );
    }
  }

  // Atomic capacity check & increment BEFORE marking registration complete
  if (!wasRegistered) {
    if (Number(hackathon.maxRegistrations || 0) > 0) {
      const capUpdated = await Hackathon.findOneAndUpdate(
        {
          _id: hackathonId,
          registrationCount: { $lt: Number(hackathon.maxRegistrations) },
        },
        { $inc: { registrationCount: 1 } },
        { new: true }
      );
      if (!capUpdated) {
        throw fail("Hackathon registration capacity has been reached", 400);
      }
    } else {
      await Hackathon.findByIdAndUpdate(hackathonId, { $inc: { registrationCount: 1 } });
    }
  }

  registration.status = "registered";
  registration.currentStep = "done";
  await registration.save();

  // ------------------------------------------
  // Auto-team creation for individual hackathons
  // ------------------------------------------
  if (
    hackathon.minTeamSize === 1 &&
    hackathon.maxTeamSize === 1 &&
    !registration.team
  ) {
    const student = await User.findById(studentId);
    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    const autoInviteCode = await generateUniqueInviteCode(hackathonId);
    const autoTeam = await Team.create({
      hackathon: hackathonId,
      teamNumber: teamCount + 1,
      teamName: `${student?.name || "Participant"} (Individual)`,
      members: [studentId],
      formationMode: "manual",
      formedByAI: false,
      isSoloTeam: true,
      createdBy: studentId,
      leader: studentId,
      status: "active",
      inviteCode: autoInviteCode,
      inviteCodeStatus: "active",
      inviteCodeCreatedAt: new Date(),
    });
    registration.team = autoTeam._id;
    await registration.save();
  }

  if (registration.team) {
    await Team.findByIdAndUpdate(registration.team, { status: "active" });
  }

  // Confirmation email (spec section 10) — failure here must never undo registration
  const team = registration.team ? await Team.findById(registration.team) : null;
  const student = await User.findById(studentId);
  if (!registration.confirmationEmail || registration.confirmationEmail.status !== "sent") {
    try {
      const emailResult = await sendRegistrationConfirmation({
        toEmail: student.email,
        hackathon,
        registration,
        teamName: team?.teamName,
      });
      registration.confirmationEmail = {
        status: emailResult.status,
        sentAt: emailResult.status === "sent" ? new Date() : null,
        lastError: emailResult.error || "",
        messageId: emailResult.messageId || "",
        provider: emailResult.provider || "",
        retryCount: 0,
      };
      await registration.save();
    } catch (_) {}
  }

  try {
    await notify({
      recipient: studentId,
      hackathon: hackathonId,
      type: "registration_confirmation",
      title: "Registration confirmed",
      body: `You're registered for ${hackathon.title}.`,
      actionUrl: `/student/hackathons/${hackathonId}/workspace`,
    });
  } catch (_) {}

  // Notify teammates too, if this was a manually-formed team.
  if (team && team.members && team.members.length > 1) {
    try {
      const others = team.members.filter((m) => (m._id ? m._id.toString() : m.toString()) !== studentId.toString());
      if (others.length > 0) {
        await notifyMany(others, {
          hackathon: hackathonId,
          type: "team_invitation",
          title: "Team Registration Confirmed",
          body: `${student?.name || "Team Leader"} completed registration for team "${team.teamName}" in ${hackathon.title}.`,
          actionUrl: `/student/hackathons/${hackathonId}/workspace`,
        });
      }
    } catch (_) {}
  }

  return registration;
};

// =============================================
// Retry a failed confirmation email (spec: "allow
// retry/logging")
// =============================================
const retryConfirmationEmail = async (hackathonId, studentId) => {
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || registration.status !== "registered") {
    throw fail("No confirmed registration found", 404);
  }

  const hackathon = await Hackathon.findById(hackathonId);
  const student = await User.findById(studentId);
  const team = registration.team ? await Team.findById(registration.team) : null;

  const emailResult = await sendRegistrationConfirmation({
    toEmail: student.email,
    hackathon,
    registration,
    teamName: team?.teamName,
  });

  registration.confirmationEmail.status = emailResult.status;
  registration.confirmationEmail.sentAt =
    emailResult.status === "sent" ? new Date() : registration.confirmationEmail.sentAt;
  registration.confirmationEmail.lastError = emailResult.error || "";
  registration.confirmationEmail.messageId = emailResult.messageId || "";
  registration.confirmationEmail.provider = emailResult.provider || "";
  registration.confirmationEmail.retryCount += 1;
  await registration.save();

  return registration;
};

// =============================================
// getWizardState — resume helper for the frontend
// =============================================
const getWizardState = async (hackathonId, studentId) => {
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration) return { registration: null, team: null, payment: null };

  const team = registration.team
    ? await Team.findById(registration.team).populate("members", "name email skills")
    : null;

  if (team && (!team.inviteCode || !/^\d{6}$/.test(String(team.inviteCode).trim()))) {
    team.inviteCode = await generateUniqueInviteCode(hackathonId);
    team.inviteCodeStatus = "active";
    team.inviteCodeCreatedAt = new Date();
    await team.save();
  }

  const payment = registration.payment ? await Payment.findById(registration.payment) : null;

  return { registration, team, payment };
};

// =============================================
// listPendingPayments — organizer view (spec: manage
// registrations / verify payments)
// =============================================
const listPendingPayments = async (hackathonId, organizerId) => {
  const hackathon = await Hackathon.findById(hackathonId);
  if (!hackathon) throw fail("Hackathon not found", 404);
  if (hackathon.organizer.toString() !== organizerId.toString()) {
    throw fail("Not authorized. You can only view payments for hackathons you own.", 403);
  }

  return Payment.find({ hackathon: hackathonId, status: "submitted" })
    .populate("submittedBy", "name email")
    .sort({ submittedAt: 1 });
};

// =============================================
// setWizardStep — Navigation helper to move between wizard steps
// =============================================
const setWizardStep = async (hackathonId, studentId, targetStep) => {
  const validSteps = ["team_choice", "team_details", "members", "skills", "payment", "confirmation"];
  if (!validSteps.includes(targetStep)) {
    throw fail(`Invalid target step: ${targetStep}`, 400);
  }
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });
  if (!registration || registration.status === "registered") {
    throw fail("No pending registration to update", 400);
  }
  registration.currentStep = targetStep;
  await registration.save();
  return registration;
};

module.exports = {
  startOrResume,
  setTeamChoice,
  setTeamDetails,
  setMembers,
  validateTeammate,
  validateInviteCode,
  joinByInviteCode,
  isTeamFinalizedLock,
  setSkills,
  setWizardStep,
  initiatePayment,
  submitPaymentReference,
  verifyPayment,
  finalizeRegistration,
  retryConfirmationEmail,
  getWizardState,
  listPendingPayments,
};
