// =============================================
//      HackHub AI — Auth Routes
// =============================================
// This file defines the URL endpoints for
// all authentication-related actions.
//
// A route connects a URL + HTTP method
// to a specific controller function.
//
// These routes will be mounted in server.js
// under the prefix: /api/auth
// So the full URLs will be:
//   POST   http://localhost:5000/api/auth/register
//   POST   http://localhost:5000/api/auth/login
//   GET    http://localhost:5000/api/auth/me
// =============================================

// Import Express and create a Router instance.
// Router is a mini Express app that handles
// routes for a specific feature area.
const express = require("express");
const router = express.Router();

// Import the controller functions that contain
// the actual logic for each route.
const {
  register,
  login,
  getMe,
  validateActivationToken,
  activateAccount,
} = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");

// POST /api/auth/register — Public (students only)
router.post("/register", register);

// POST /api/auth/login — Public
router.post("/login", login);

// GET /api/auth/me — Private (requires JWT)
router.get("/me", protect, getMe);

// GET /api/auth/activate/:token — Public (validate activation token)
router.get("/activate/:token", validateActivationToken);

// POST /api/auth/activate/:token — Public (set password + activate)
router.post("/activate/:token", activateAccount);


// Export the router so server.js can use it
module.exports = router;
