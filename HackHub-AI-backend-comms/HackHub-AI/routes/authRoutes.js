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
  updateProfile,
  validateActivationToken,
  activateAccount,
} = require("../controllers/authController");
const {
  getGithubAuthUrl,
  handleGithubCallback,
  handleGithubGetCallback,
} = require("../controllers/githubChangeRequestController");
const { protect } = require("../middleware/authMiddleware");
const { authRateLimit } = require("../middleware/rateLimitMiddleware");

// GitHub OAuth Endpoints
router.get("/github/url", authRateLimit, getGithubAuthUrl);
router.get("/github/callback", authRateLimit, handleGithubGetCallback);
router.post("/github/callback", authRateLimit, handleGithubCallback);

// POST /api/auth/register — Public (students only, requires verified GitHub ticket)
router.post("/register", authRateLimit, register);

// POST /api/auth/login — Public
router.post("/login", authRateLimit, login);

// GET /api/auth/me — Private (requires JWT)
router.get("/me", protect, getMe);

// PUT /api/auth/profile — Private (updates permitted profile fields, prevents GitHub tampering)
router.put("/profile", protect, updateProfile);

// GET /api/auth/activate/:token (and aliases / query param formats) — Public (validate activation token)
router.get("/activate/:token", validateActivationToken);
router.get("/activate", validateActivationToken);
router.get("/judge/activate/:token", validateActivationToken);
router.get("/judge/activate", validateActivationToken);
router.get("/verify/:token", validateActivationToken);
router.get("/verify", validateActivationToken);
router.get("/verify-account/:token", validateActivationToken);
router.get("/verify-account", validateActivationToken);

// POST /api/auth/activate/:token (and aliases / query param formats) — Public (set password + activate)
router.post("/activate/:token", authRateLimit, activateAccount);
router.post("/activate", authRateLimit, activateAccount);
router.post("/judge/activate/:token", authRateLimit, activateAccount);
router.post("/judge/activate", authRateLimit, activateAccount);
router.post("/verify/:token", authRateLimit, activateAccount);
router.post("/verify", authRateLimit, activateAccount);
router.post("/verify-account/:token", authRateLimit, activateAccount);
router.post("/verify-account", authRateLimit, activateAccount);


// Export the router so server.js can use it
module.exports = router;
