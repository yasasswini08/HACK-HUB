// =============================================
//      HackHub AI — Problem Bank Routes
// =============================================
// Mounted in server.js under: /api/problems
//
// Full URLs:
//   POST   /api/problems                                   Organizer / authorized Judge
//   GET    /api/problems/mine                               Organizer
//   GET    /api/problems/hackathon/:hackathonId              Organizer / assigned Judge
//   PATCH  /api/problems/:id                                 Organizer / authorized Judge
//   PATCH  /api/problems/:id/status                          Organizer / authorized Judge
//   POST   /api/problems/:id/hackathons/:hackathonId         Organizer / authorized Judge
//   DELETE /api/problems/:id/hackathons/:hackathonId         Organizer / authorized Judge
//
// Role-level gating uses can("problem:*") from
// config/permissions.js; ownership/assignment checks
// happen inside problemService (they require a DB
// lookup this middleware doesn't have).
// =============================================

const express = require("express");
const router = express.Router();

const {
  create,
  update,
  setStatus,
  associate,
  disassociate,
  remove,
  listForHackathon,
  listMine,
  listLibrary,
  getLibraryProblem,
  addLibraryToHackathon,
  createCustom,
  checkDuplicateTitle,
} = require("../controllers/problemController");
const { protect } = require("../middleware/authMiddleware");
const { can, authorize } = require("../middleware/roleMiddleware");

// 1. Platform-Wide Problem Statement Library (Restricted to Organizers, Judges, Admins)
router.get("/library", protect, authorize("organizer", "judge", "admin"), listLibrary);
router.get("/library/:id", protect, authorize("organizer", "judge", "admin"), getLibraryProblem);
router.post("/library/:id/add-to-hackathon/:hackathonId", protect, can("problem:associateHackathon"), addLibraryToHackathon);

// 2. Custom Problem Creation & Duplicate Checks
router.post("/custom", protect, can("problem:create"), createCustom);
router.get("/check-duplicate", protect, authorize("organizer", "judge", "admin"), checkDuplicateTitle);

// 3. User & Hackathon Pools
router.post("/", protect, can("problem:create"), create);
router.get("/mine", protect, can("problem:create"), listMine);
router.get("/hackathon/:hackathonId", protect, authorize("organizer", "judge", "admin"), listForHackathon);

// 4. Parameterized routes by ID
router.patch("/:id", protect, can("problem:edit"), update);
router.delete("/:id", protect, can("problem:delete"), remove);
router.patch("/:id/status", protect, can("problem:enableDisable"), setStatus);
router.post("/:id/hackathons/:hackathonId", protect, can("problem:associateHackathon"), associate);
router.delete("/:id/hackathons/:hackathonId", protect, can("problem:associateHackathon"), disassociate);

module.exports = router;
