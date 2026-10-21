// =============================================
//      HackHub AI — Registration Wizard Controller
// =============================================
// THIN controller: validates the request shape,
// delegates to registrationWizardService, and relays
// the HTTP response. All business rules live in the
// service (spec-required multi-step flow, payment
// verification workflow, etc).
// =============================================

const wizard = require("../services/registrationWizardService");

// @desc  Start or resume the registration wizard
// @route POST /api/registration-wizard/:hackathonId/start
// @access Private — Student only
const start = async (req, res, next) => {
  try {
    const { hackathon, registration } = await wizard.startOrResume(req.params.hackathonId, req.user._id);
    res.status(200).json({ success: true, hackathon, registration });
  } catch (error) {
    next(error);
  }
};

// @desc  Get current wizard state (resume support)
// @route GET /api/registration-wizard/:hackathonId/state
// @access Private — Student only
const getState = async (req, res, next) => {
  try {
    const state = await wizard.getWizardState(req.params.hackathonId, req.user._id);
    res.status(200).json({ success: true, ...state });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 1 — team formation choice
// @route PATCH /api/registration-wizard/:hackathonId/team-choice
// @access Private — Student only
const teamChoice = async (req, res, next) => {
  try {
    const registration = await wizard.setTeamChoice(req.params.hackathonId, req.user._id, req.body.mode);
    res.status(200).json({ success: true, registration });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 2 — team details (existing-team mode)
// @route PATCH /api/registration-wizard/:hackathonId/team-details
// @access Private — Student only
const teamDetails = async (req, res, next) => {
  try {
    const { teamName, description } = req.body;
    const result = await wizard.setTeamDetails(req.params.hackathonId, req.user._id, { teamName, description });
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 3 — team members (existing-team mode)
// @route PATCH /api/registration-wizard/:hackathonId/members
// @access Private — Student only
const members = async (req, res, next) => {
  try {
    const result = await wizard.setMembers(req.params.hackathonId, req.user._id, req.body.memberEmails || []);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 4 — skills / preferences
// @route PATCH /api/registration-wizard/:hackathonId/skills
// @access Private — Student only
const skills = async (req, res, next) => {
  try {
    const {
      skills: s,
      technologyPreferences,
      domainInterests,
      preferredDomain,
      experienceLevel,
    } = req.body;
    const registration = await wizard.setSkills(req.params.hackathonId, req.user._id, {
      skills: s,
      technologyPreferences,
      domainInterests,
      preferredDomain,
      experienceLevel,
    });
    res.status(200).json({ success: true, registration });
  } catch (error) {
    next(error);
  }
};

// @desc  Explicitly set / navigate wizard step (e.g. Back button)
// @route PATCH /api/registration-wizard/:hackathonId/step
// @access Private — Student only
const setStep = async (req, res, next) => {
  try {
    const registration = await wizard.setWizardStep(req.params.hackathonId, req.user._id, req.body.step);
    res.status(200).json({ success: true, registration });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 5a — initiate payment (returns QR/UPI details)
// @route POST /api/registration-wizard/:hackathonId/payment/initiate
// @access Private — Student only
const initiatePayment = async (req, res, next) => {
  try {
    const result = await wizard.initiatePayment(req.params.hackathonId, req.user._id);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 5b — submit UTR / transaction reference
// @route POST /api/registration-wizard/:hackathonId/payment/submit
// @access Private — Student only
const submitPayment = async (req, res, next) => {
  try {
    const result = await wizard.submitPaymentReference(
      req.params.hackathonId,
      req.user._id,
      req.body.transactionReference
    );
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Step 6 — final register
// @route POST /api/registration-wizard/:hackathonId/finalize
// @access Private — Student only
const finalize = async (req, res, next) => {
  try {
    const registration = await wizard.finalizeRegistration(req.params.hackathonId, req.user._id);
    res.status(201).json({
      success: true,
      message: "Registration completed successfully",
      registration,
    });
  } catch (error) {
    next(error);
  }
};

// @desc  Retry sending the confirmation email
// @route POST /api/registration-wizard/:hackathonId/resend-confirmation
// @access Private — Student only
const resendConfirmation = async (req, res, next) => {
  try {
    const registration = await wizard.retryConfirmationEmail(req.params.hackathonId, req.user._id);
    res.status(200).json({ success: true, registration });
  } catch (error) {
    next(error);
  }
};

// @desc  Organizer — list payments awaiting verification
// @route GET /api/registration-wizard/:hackathonId/payments
// @access Private — Organizer only
const listPayments = async (req, res, next) => {
  try {
    const payments = await wizard.listPendingPayments(req.params.hackathonId, req.user._id);
    res.status(200).json({ success: true, count: payments.length, payments });
  } catch (error) {
    next(error);
  }
};

// @desc  Organizer — verify or reject a submitted payment
// @route PATCH /api/registration-wizard/:hackathonId/payments/:paymentId/verify
// @access Private — Organizer only
const verifyPayment = async (req, res, next) => {
  try {
    const { approve, rejectionReason } = req.body;
    const payment = await wizard.verifyPayment(req.params.hackathonId, req.user._id, req.params.paymentId, {
      approve: Boolean(approve),
      rejectionReason,
    });
    res.status(200).json({ success: true, payment });
  } catch (error) {
    next(error);
  }
};

// @desc  Validate a teammate email (Requirement 1)
// @route POST /api/registration-wizard/:hackathonId/validate-member
// @access Private — Student only
const validateMember = async (req, res, next) => {
  try {
    const result = await wizard.validateTeammate(req.params.hackathonId, req.user._id, req.body.email);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Validate a 6-digit invite code (lookup & preview)
// @route POST /api/registration-wizard/:hackathonId/validate-code
// @access Private — Student only
const validateCode = async (req, res, next) => {
  try {
    const { inviteCode, targetEmail, recipientEmail } = req.body;
    const result = await wizard.validateInviteCode(
      req.params.hackathonId,
      req.user._id,
      inviteCode,
      targetEmail || recipientEmail
    );
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Join team using 6-digit invite code (Requirement 6)
// @route POST /api/registration-wizard/:hackathonId/join-by-code
// @access Private — Student only
const joinByCode = async (req, res, next) => {
  try {
    const { inviteCode, targetEmail, recipientEmail } = req.body;
    const result = await wizard.joinByInviteCode(
      req.params.hackathonId,
      req.user._id,
      inviteCode,
      targetEmail || recipientEmail
    );
    res.status(200).json({ success: true, message: `Successfully joined "${result.team.teamName}"!`, ...result });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  start,
  getState,
  teamChoice,
  teamDetails,
  members,
  validateMember,
  validateCode,
  joinByCode,
  skills,
  setStep,
  initiatePayment,
  submitPayment,
  finalize,
  resendConfirmation,
  listPayments,
  verifyPayment,
};
