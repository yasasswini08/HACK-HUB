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
const { sendRegistrationConfirmation } = require("./emailService");
const { notify, notifyMany } = require("./notificationService");
const { assertRegistrationOpen, syncRegistrationStatus } = require("../utils/registrationTiming");
const { autoSyncLifecycleStage } = require("./lifecycleService");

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
    throw fail("You are already registered for this hackathon", 400);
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
      currentStep: existingTeam
        ? existingTeam.isPaid || hackathon.registrationFee <= 0
          ? "confirmation"
          : "payment"
        : "team_choice",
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
      }
    }
    if (registration.team) {
      const team = await Team.findById(registration.team);
      if (team && team.isPaid && team.payment && !registration.payment) {
        registration.payment = team.payment;
        if (registration.currentStep === "payment") {
          registration.currentStep = "confirmation";
        }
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
    });
    registration.team = team._id;
  } else {
    // AI must never break or modify a manually created
    // team — but the CREATOR editing their own draft team
    // before finalization is expected and safe.
    team.teamName = teamName.trim();
    team.description = (description || "").trim();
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
// NOTE: HackHub AI does not currently have an invite/
// signup-by-link flow, so each teammate must already
// have a student account under that email. If a given
// email has no matching student account, that entry is
// returned as an "unresolved" invite rather than
// silently dropped, so the frontend can prompt the
// organizer/team to ask that person to register first.
const setMembers = async (hackathonId, studentId, memberEmails = []) => {
  const hackathon = await loadHackathonForWizard(hackathonId);
  const registration = await Registration.findOne({ student: studentId, hackathon: hackathonId });

  if (!registration || registration.teamFormationMode !== "existing_team" || !registration.team) {
    throw fail("Add team details before adding members", 400);
  }

  const team = await Team.findById(registration.team);
  if (!team) throw fail("Team not found", 404);

  const cleanEmails = [...new Set(memberEmails.map((e) => (e || "").trim().toLowerCase()))].filter(Boolean);

  const totalSize = 1 + cleanEmails.length; // +1 for the creator
  if (totalSize > hackathon.maxTeamSize) {
    throw fail(
      `This hackathon allows a maximum of ${hackathon.maxTeamSize} members per team (including you)`,
      400
    );
  }

  const resolvedMembers = [studentId.toString()];
  const unresolved = [];

  for (const email of cleanEmails) {
    const user = await User.findOne({ email, role: "student" });
    if (!user) {
      unresolved.push(email);
      continue;
    }
    if (user._id.toString() === studentId.toString()) continue; // creator, already included

    // Conflict check: is this student already on another
    // team for THIS hackathon?
    const conflict = await Team.findOne({
      hackathon: hackathonId,
      _id: { $ne: team._id },
      members: user._id,
    });
    if (conflict) {
      throw fail(`${user.name} (${email}) is already on another team for this hackathon`, 400);
    }

    resolvedMembers.push(user._id.toString());
  }

  team.members = resolvedMembers;
  await team.save();

  // If team is already paid, or hackathon is free, move to confirmation, else payment
  if (team.isPaid || hackathon.registrationFee <= 0) {
    registration.currentStep = "confirmation";
  } else {
    registration.currentStep = "payment";
  }
  await registration.save();

  return { registration, team, unresolvedInvites: unresolved };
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

  const payment = await Payment.findById(registration.payment);
  if (!payment) throw fail("Payment record not found", 404);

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

  if (!registration || registration.status === "registered") {
    throw fail("No pending registration to finalize", 400);
  }
  if (!registration.teamFormationMode) {
    throw fail("Choose a team formation mode before finalizing registration", 400);
  }
  if (registration.teamFormationMode === "existing_team" && !registration.team) {
    throw fail("Add your team details before finalizing registration", 400);
  }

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

  registration.status = "registered";
  registration.currentStep = "done";
  await registration.save();

  // Atomic increment, matching the existing one-step
  // registration endpoint's approach to avoid lost
  // updates under concurrent registrations.
  await Hackathon.findByIdAndUpdate(hackathonId, { $inc: { registrationCount: 1 } });

  // ------------------------------------------
  // Auto-team creation for individual hackathons
  // ------------------------------------------
  // When minTeamSize === 1 && maxTeamSize === 1, this
  // is an individual hackathon — no team formation
  // step is needed. Create a one-member team
  // automatically so the student can submit without
  // waiting for "Form teams with AI".
  if (
    hackathon.minTeamSize === 1 &&
    hackathon.maxTeamSize === 1 &&
    !registration.team
  ) {
    const student = await User.findById(studentId);
    const teamCount = await Team.countDocuments({ hackathon: hackathonId });
    const autoTeam = await Team.create({
      hackathon: hackathonId,
      teamNumber: teamCount + 1,
      teamName: `${student.name} (Individual)`,
      members: [studentId],
      formationMode: "manual",
      formedByAI: false,
      createdBy: studentId,
      status: "active",
    });
    registration.team = autoTeam._id;
    await registration.save();
  }

  if (registration.team) {
    await Team.findByIdAndUpdate(registration.team, { status: "active" });
  }

  // Confirmation email (spec section 10) — failure here
  // must never undo the registration above.
  const team = registration.team ? await Team.findById(registration.team) : null;
  const student = await User.findById(studentId);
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

  await notify({
    recipient: studentId,
    hackathon: hackathonId,
    type: "registration_confirmation",
    title: "Registration confirmed",
    body: `You're registered for ${hackathon.title}.`,
  });

  // Notify teammates too, if this was a manually-formed team.
  if (team && team.members.length > 1) {
    const others = team.members.filter((m) => m.toString() !== studentId.toString());
    await notifyMany(others, {
      hackathon: hackathonId,
      type: "team_invitation",
      title: "You were added to a team",
      body: `${student.name} registered your team "${team.teamName}" for ${hackathon.title}.`,
    });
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
