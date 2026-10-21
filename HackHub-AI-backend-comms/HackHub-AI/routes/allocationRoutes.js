// =============================================
//      HackHub AI — Problem Allocation Routes
// =============================================
// Mounted in server.js under: /api/allocations
//
// Full URLs:
//   POST /api/allocations/:hackathonId/preview                 Organizer only
//   POST /api/allocations/:hackathonId/:allocationId/confirm    Organizer only
//   GET  /api/allocations/:hackathonId                          Organizer only
//
// Allocation is exclusively an organizer capability
// (spec: allocation:preview / allocation:confirm are
// organizer-only in config/permissions.js) — even a
// judge authorized to contribute problems cannot
// trigger or confirm an allocation run.
// =============================================

const express = require("express");
const router = express.Router();

const { preview, confirm, getActive, reassign } = require("../controllers/allocationController");
const { protect } = require("../middleware/authMiddleware");
const { can } = require("../middleware/roleMiddleware");

router.post("/:hackathonId/preview", protect, can("allocation:preview"), preview);
router.post("/:hackathonId/:allocationId/confirm", protect, can("allocation:confirm"), confirm);
router.post("/:hackathonId/confirm", protect, can("allocation:confirm"), confirm);
router.post("/:hackathonId/reassign", protect, can("allocation:confirm"), reassign);
router.get("/:hackathonId", protect, can("allocation:preview"), getActive);

module.exports = router;
