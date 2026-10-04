// =============================================
//      HackHub AI — Registration Routes
// =============================================
// This file maps all registration-related
// URL endpoints to the correct controller
// functions with appropriate middleware.
//
// Mounted in server.js under: /api/registrations
//
// Full URLs:
//   POST   /api/registrations/:hackathonId    → Student registers
//   DELETE /api/registrations/:hackathonId    → Student withdraws
//   GET    /api/registrations/my              → Student views their registrations
//   GET    /api/registrations/:hackathonId    → Organizer views all registrants
//
// Middleware order on every protected route:
//   protect → authorize(...) → controller
// =============================================

const express = require("express");
const router = express.Router();

// Import controller functions
const {
  registerForHackathon,
  withdrawRegistration,
  getMyRegistrations,
  getHackathonRegistrations,
} = require("../controllers/registrationController");

// Import middleware
const { protect } = require("../middleware/authMiddleware");
const { authorize } = require("../middleware/roleMiddleware");


// =============================================
// IMPORTANT — Route Order
// =============================================
// "/my" MUST be defined BEFORE "/:hackathonId".
//
// Express matches routes top-to-bottom.
// If "/:hackathonId" is defined first, a request
// to GET /api/registrations/my would treat "my"
// as the value of :hackathonId and call
// getHackathonRegistrations instead of getMyRegistrations.
//
// Rule: Always define specific/static paths
// before dynamic (:param) paths on the same method.
// =============================================


// =============================================
// STUDENT ROUTES
// =============================================

// GET /api/registrations/my
// Student views all their own registrations (across all hackathons).
// Must come BEFORE /:hackathonId to avoid route conflict.
router.get("/my", protect, authorize("student"), getMyRegistrations);

// POST /api/registrations/:hackathonId
// Student registers for a specific hackathon.
// All validation (status, deadline, capacity, duplicates)
// is handled inside the controller.
router.post("/:hackathonId", protect, authorize("student"), registerForHackathon);

// DELETE /api/registrations/:hackathonId
// Student withdraws their registration for a specific hackathon.
// Only allowed before the registration deadline.
router.delete("/:hackathonId", protect, authorize("student"), withdrawRegistration);


// =============================================
// ORGANIZER ROUTES
// =============================================

// GET /api/registrations/:hackathonId
// Organizer views all registrations for a hackathon they own.
// Optional query param: ?status=registered OR ?status=withdrawn
// Example: GET /api/registrations/64f1a2b3.../hackathons?status=registered
//
// NOTE: This route uses the same path pattern as the student
// DELETE route above ("/:hackathonId"), but they are on
// different HTTP methods (GET vs DELETE) so there is NO conflict.
// Express distinguishes routes by both method AND path.
router.get(
  "/:hackathonId",
  protect,
  authorize("organizer"),
  getHackathonRegistrations
);


// Export the router
module.exports = router;
