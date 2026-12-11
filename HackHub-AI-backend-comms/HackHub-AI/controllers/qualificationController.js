// =============================================
//      HackHub AI — Qualification Controller
// =============================================

const qualificationEngine = require("../services/qualificationEngine");

const configureRule = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const rule = await qualificationEngine.configureRule(
      hackathonId,
      roundId,
      req.user._id,
      req.body
    );
    res.status(200).json({
      success: true,
      message: "Qualification rule updated successfully",
      rule,
    });
  } catch (err) {
    next(err);
  }
};

const getRule = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const rule = await qualificationEngine.getRule(hackathonId, roundId, req.user._id);
    res.status(200).json({ success: true, rule });
  } catch (err) {
    next(err);
  }
};

const preview = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const force = req.query.refresh === "true" || req.query.force === "true";
    const previewDoc = force
      ? await qualificationEngine.generateQualificationPreview(hackathonId, roundId, req.user._id)
      : (await qualificationEngine.getLatestPreview(hackathonId, roundId, req.user._id)) ||
        (await qualificationEngine.generateQualificationPreview(hackathonId, roundId, req.user._id));
    res.status(200).json({
      success: true,
      preview: previewDoc,
    });
  } catch (err) {
    next(err);
  }
};

const generatePreview = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const previewDoc = await qualificationEngine.generateQualificationPreview(
      hackathonId,
      roundId,
      req.user._id,
      req.body || {}
    );
    res.status(201).json({
      success: true,
      message: "Qualification preview generated for organizer review.",
      preview: previewDoc,
    });
  } catch (err) {
    next(err);
  }
};

const updatePreviewSelections = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const previewDoc = await qualificationEngine.updatePreviewSelections(
      hackathonId,
      roundId,
      req.user._id,
      req.body
    );
    res.status(200).json({
      success: true,
      message: "Qualification preview updated with organizer selections.",
      preview: previewDoc,
    });
  } catch (err) {
    next(err);
  }
};

const finalize = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const confirmPublication =
      req.body?.confirmPublication === true || req.body?.confirmPublication === "true";
    const result = await qualificationEngine.finalizeQualification(
      hackathonId,
      roundId,
      req.user._id,
      { confirmPublication }
    );
    res.status(200).json({
      success: true,
      message: "Qualification results confirmed and published successfully.",
      ...result,
    });
  } catch (err) {
    next(err);
  }
};

const correctResults = async (req, res, next) => {
  try {
    const { hackathonId, roundId } = req.params;
    const corrected = await qualificationEngine.correctPublishedResults(
      hackathonId,
      roundId,
      req.user._id,
      req.body
    );
    res.status(200).json({
      success: true,
      message: `Published results corrected cleanly (v${corrected.version}).`,
      result: corrected,
    });
  } catch (err) {
    next(err);
  }
};

module.exports = {
  configureRule,
  getRule,
  preview,
  generatePreview,
  updatePreviewSelections,
  finalize,
  correctResults,
};
