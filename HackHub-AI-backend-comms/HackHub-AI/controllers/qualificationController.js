// =============================================
//      HackHub AI — Qualification Controller
// =============================================
// THIN controller for services/qualificationEngine.js.
// Every route here is organizer-only, per spec Part N
// ("Organizer controls qualification") and the
// "qualification:configure" / "qualification:finalize"
// permissions being explicitly FORBIDDEN for judges in
// config/permissions.js.
// =============================================

const qualificationEngine = require("../services/qualificationEngine");

// @desc  Configure (or reconfigure) a round's qualification rule
// @route PUT /api/qualification/:hackathonId/:roundId/rule
// @access Private — Organizer only
const configureRule = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const rule = await qualificationEngine.configureRule(hackathonId, roundId, req.user._id, req.body);
    res.status(200).json({ success: true, rule });
  } catch (error) {
    next(error);
  }
};

// @desc  Preview qualification outcomes without persisting anything
// @route GET /api/qualification/:hackathonId/:roundId/preview
// @access Private — Organizer only
const preview = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const result = await qualificationEngine.previewQualification(hackathonId, roundId, req.user._id);
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Finalize qualification — the only action that writes team status
// @route POST /api/qualification/:hackathonId/:roundId/finalize
// @access Private — Organizer only
const finalize = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const result = await qualificationEngine.finalizeQualification(hackathonId, roundId, req.user._id);
    res.status(200).json({ success: true, message: "Qualification finalized.", ...result });
  } catch (error) {
    next(error);
  }
};

module.exports = { configureRule, preview, finalize };
