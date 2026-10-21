// =============================================
//      HackHub AI — Hackathon Routes
// =============================================
// This file maps every hackathon URL endpoint
// to the correct controller function, with the
// appropriate middleware applied.
//
// Mounted in server.js under: /api/hackathons
//
// Full URLs:
//   GET    /api/hackathons                             Public
//   GET    /api/hackathons/assigned                    Judge only
//   GET    /api/hackathons/:id                         Public
//   POST   /api/hackathons                             Organizer only
//   PUT    /api/hackathons/:id                         Organizer only
//   DELETE /api/hackathons/:id                         Organizer only
//   PATCH  /api/hackathons/:id/status                  Organizer only
//   PATCH  /api/hackathons/:id/registration-status     Organizer only
//   PATCH  /api/hackathons/:id/submission-status       Organizer only
//   POST   /api/hackathons/:id/assign-judges           Organizer only
//
// Middleware order on every protected route:
//   protect → authorize(...) → controller
//   Step 1     Step 2           Step 3
// =============================================

const express = require("express");
const router = express.Router();

// Import all controller functions
const {
  createHackathon,
  getAllHackathons,
  getHackathonById,
  updateHackathon,
  deleteHackathon,
  updateHackathonStatus,
  updateRegistrationStatus,
  updateSubmissionStatus,
  assignJudges,
  getAssignedHackathons,
  getTimer,
  transitionLifecycle,
  getLifecycleStages,
  getLifecycleHistory,
} = require("../controllers/hackathonController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// PUBLIC ROUTES — No authentication required
// =============================================

// GET /api/hackathons
// Anyone can browse all hackathons (including non-logged-in users)
router.get("/", getAllHackathons);


// =============================================
// JUDGE-ONLY ROUTES
// =============================================
// IMPORTANT: "/assigned" must be defined BEFORE "/:id"
// If "/:id" is defined first, Express would treat
// "assigned" as a value for the :id parameter and
// route the request incorrectly.
// Always define specific paths before dynamic ones.

// GET /api/hackathons/assigned
// Judge views only hackathons they are assigned to.
router.get("/assigned", protect, authorize("judge"), getAssignedHackathons);


// =============================================
// PUBLIC ROUTE — Single hackathon by ID
// Must come AFTER "/assigned" to avoid conflict
// =============================================

// GET /api/hackathons/:id
// Anyone can view the details of a specific hackathon
router.get("/:id", getHackathonById);

// GET /api/hackathons/:id/timer
// Server-authoritative countdown data (spec Part G) —
// public, same visibility as the hackathon itself.
router.get("/:id/timer", getTimer);


// =============================================
// ORGANIZER-ONLY ROUTES
// =============================================
// All write operations on hackathons require:
//   protect         → is the user logged in?
//   authorize("organizer") → is the user an Organizer?
//   controller      → run the business logic
//
// The controller also performs an ownership check
// (req.user._id must match hackathon.organizer)

// POST /api/hackathons
// Organizer creates a new hackathon
router.post("/", protect, authorize("organizer"), createHackathon);

// PUT /api/hackathons/:id
// Organizer updates hackathon details (not judges, not registration count)
router.put("/:id", protect, authorize("organizer"), updateHackathon);

// DELETE /api/hackathons/:id
// Organizer deletes a hackathon (only if status is upcoming/open)
router.delete("/:id", protect, authorize("organizer"), deleteHackathon);

// PATCH /api/hackathons/:id/status
// Organizer moves hackathon through lifecycle stages:
//   upcoming → open → ongoing → reviewing → completed
router.patch(
  "/:id/status",
  protect,
  authorize("organizer"),
  updateHackathonStatus
);

// PATCH /api/hackathons/:id/registration-status
// Organizer opens or closes student registration.
// "open"   → students can now register
// "closed" → registration is paused
// "full"   → set automatically by system, not via this route
router.patch(
  "/:id/registration-status",
  protect,
  authorize("organizer"),
  updateRegistrationStatus
);

// PATCH /api/hackathons/:id/submission-status
// Organizer opens or closes the team submission portal.
//
// Rules enforced inside controller:
//   "open"   → requires teamsFormed === true
//             requires hackathon.status === "ongoing"
//   "closed" → blocked if status is "reviewing" or "completed"
//              (submissions already permanently closed)
//
// Without this endpoint, teams could never submit because
// submissionStatus defaults to "closed" in the Hackathon model.
router.patch(
  "/:id/submission-status",
  protect,
  authorize("organizer"),
  updateSubmissionStatus
);

// POST /api/hackathons/:id/assign-judges
// Organizer assigns existing Judge accounts to this hackathon.
// Only Judges in the assignedJudges array can create review
// rounds and evaluate submissions for this hackathon.
router.post(
  "/:id/assign-judges",
  protect,
  authorize("organizer"),
  assignJudges
);

// POST /api/hackathons/:id/lifecycle/transition
// Organizer manually moves the hackathon to the next
// (or a safe previous) lifecycle stage — see
// services/lifecycleService.js for the allowed
// transition table and guards.
router.post(
  "/:id/lifecycle/transition",
  protect,
  authorize("organizer"),
  transitionLifecycle
);

// GET /api/hackathons/:id/lifecycle/stages
// Organizer views the canonical stage definitions and allowed transitions.
router.get(
  "/:id/lifecycle/stages",
  protect,
  authorize("organizer"),
  getLifecycleStages
);

// GET /api/hackathons/:id/lifecycle/history
// Organizer views the full audit trail of lifecycle/
// deadline changes for this hackathon.
router.get(
  "/:id/lifecycle/history",
  protect,
  authorize("organizer"),
  getLifecycleHistory
);


// Export the router
module.exports = router;
