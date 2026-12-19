// =============================================
//      HackHub AI — Disqualification Controller
// =============================================
const disqualificationService = require("../services/disqualificationService");

// @desc Flag suspicion
// @route POST /api/disqualifications
// @access Private — Organizer / Judge
const flag = async (req, res, next) => {
  try {
    const record = await disqualificationService.flagSuspicion({
      ...req.body,
      flaggedBy: req.user._id,
      flaggedByRole: req.user.role,
    });
    res.status(201).json({ success: true, record });
  } catch (error) {
    next(error);
  }
};

// @desc Direct organizer disqualification
// @route POST /api/disqualifications/organizer-disqualify
// @access Private — Organizer only
const organizerDisqualify = async (req, res, next) => {
  try {
    const record = await disqualificationService.createOrganizerDisqualification({
      ...req.body,
      organizerUser: req.user,
    });
    res.status(201).json({ success: true, message: "Team successfully disqualified with verified audit reason.", record });
  } catch (error) {
    next(error);
  }
};

// @desc Confirm disqualification
// @route POST /api/disqualifications/:id/confirm
// @access Private — Organizer only
const confirm = async (req, res, next) => {
  try {
    const record = await disqualificationService.confirmDisqualification(
      req.user,
      req.params.id,
      req.body.notes
    );
    res.status(200).json({ success: true, record });
  } catch (error) {
    next(error);
  }
};

// @desc Override / dismiss suspicion
// @route POST /api/disqualifications/:id/override
// @access Private — Organizer / Judge
const override = async (req, res, next) => {
  try {
    const record = await disqualificationService.overrideDisqualification(
      req.user,
      req.params.id,
      req.body.explanation
    );
    res.status(200).json({ success: true, record });
  } catch (error) {
    next(error);
  }
};

// @desc Submit appeal
// @route POST /api/disqualifications/:id/appeal
// @access Private — Student (Team Member)
const appeal = async (req, res, next) => {
  try {
    const record = await disqualificationService.submitAppeal(
      req.user,
      req.params.id,
      req.body.statement
    );
    res.status(200).json({ success: true, record });
  } catch (error) {
    next(error);
  }
};

// @desc Resolve appeal
// @route POST /api/disqualifications/:id/resolve-appeal
// @access Private — Organizer
const resolveAppeal = async (req, res, next) => {
  try {
    const record = await disqualificationService.resolveAppeal(req.user, req.params.id, {
      approved: req.body.approved,
      notes: req.body.notes,
    });
    res.status(200).json({ success: true, record });
  } catch (error) {
    next(error);
  }
};

// @desc Get report for team
// @route GET /api/disqualifications/team/:teamId
// @access Private — Team Member / Organizer / Judge
const getTeamReport = async (req, res, next) => {
  try {
    const reports = await disqualificationService.getDisqualificationReport(
      req.params.teamId,
      req.query.hackathonId,
      req.user
    );
    res.status(200).json({ success: true, count: reports.length, reports });
  } catch (error) {
    next(error);
  }
};

// @desc List for hackathon
// @route GET /api/disqualifications/hackathon/:hackathonId
// @access Private — Organizer / Judge
const listForHackathon = async (req, res, next) => {
  try {
    const records = await disqualificationService.listForHackathon(req.params.hackathonId, req.user);
    res.status(200).json({ success: true, count: records.length, records });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  flag,
  confirm,
  organizerDisqualify,
  override,
  appeal,
  resolveAppeal,
  getTeamReport,
  listForHackathon,
};
