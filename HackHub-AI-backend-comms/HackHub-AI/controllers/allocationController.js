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
    const { allocation, unassignedCount, allAssigned, message } = await allocationService.generatePreview(
      req.params.hackathonId,
      req.user._id,
      req.body.strategy
    );
    res.status(200).json({ success: true, allocation, unassignedCount, allAssigned, message });
  } catch (error) {
    next(error);
  }
};

// @desc  Confirm a previewed allocation
// @route POST /api/allocations/:hackathonId/:allocationId/confirm
// @access Private — Organizer only
const confirm = async (req, res, next) => {
  try {
    const allocation = await allocationService.confirmAllocation(
      req.params.hackathonId,
      req.user._id,
      req.params.allocationId
    );
    res.status(200).json({ success: true, allocation });
  } catch (error) {
    next(error);
  }
};

// @desc  Get the active (confirmed, or latest preview) allocation
// @route GET /api/allocations/:hackathonId
// @access Private — Organizer only
const getActive = async (req, res, next) => {
  try {
    const allocation = await allocationService.getActiveAllocation(req.params.hackathonId);
    res.status(200).json({ success: true, allocation });
  } catch (error) {
    next(error);
  }
};

module.exports = { preview, confirm, getActive };
