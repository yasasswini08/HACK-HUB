// =============================================
//      HackHub AI — Problem Allocation Controller
// =============================================
// THIN controller for the allocation preview/confirm
// workflow. All logic lives in services/allocationService.js.
// =============================================

const allocationService = require("../services/allocationService");

// @desc  Generate an allocation preview
// @route POST /api/allocations/:hackathonId/preview
// @access Private — Organizer only
const preview = async (req, res, next) => {
  try {
    const { allocation, unassignedCount, allAssigned, message, stats, previewToken } =
      await allocationService.generatePreview(
        req.params.hackathonId,
        req.user._id,
        req.body.strategy
      );
    res.status(200).json({ success: true, allocation, unassignedCount, allAssigned, message, stats, previewToken });
  } catch (error) {
    next(error);
  }
};

// @desc  Confirm a previewed allocation
// @route POST /api/allocations/:hackathonId/:allocationId/confirm or POST /api/allocations/:hackathonId/confirm
// @access Private — Organizer only
const confirm = async (req, res, next) => {
  try {
    const allocationId = req.params.allocationId || req.body.allocationId;
    const allocation = await allocationService.confirmAllocation(
      req.params.hackathonId,
      req.user._id,
      allocationId,
      req.body
    );
    res.status(200).json({ success: true, allocation });
  } catch (error) {
    next(error);
  }
};

// @desc  Reassign a single team's problem statement
// @route POST /api/allocations/:hackathonId/reassign
// @access Private — Organizer only
const reassign = async (req, res, next) => {
  try {
    const { teamId, problemId, reason } = req.body;
    if (!teamId || !problemId) {
      return res.status(400).json({ success: false, message: "teamId and problemId are required" });
    }
    const result = await allocationService.reassignProblem(
      req.params.hackathonId,
      req.user._id,
      teamId,
      problemId,
      reason
    );
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

// @desc  Get the active (confirmed) allocation
// @route GET /api/allocations/:hackathonId
// @access Private — Organizer only
const getActive = async (req, res, next) => {
  try {
    const includePreview = req.query.includePreview === "true";
    const allocation = await allocationService.getActiveAllocation(req.params.hackathonId, includePreview);
    res.status(200).json({ success: true, allocation });
  } catch (error) {
    next(error);
  }
};

module.exports = { preview, confirm, getActive, reassign };
