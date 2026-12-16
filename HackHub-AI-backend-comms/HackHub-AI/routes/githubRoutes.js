const express = require("express");
const router = express.Router();
const {
  analyzeRepository,
  validateRepository,
  getRepoAccessAuthUrl,
  getRepoAccessAuthStatus,
  revokeRepoAccess,
} = require("../controllers/githubController");
const { protect } = require("../middleware/authMiddleware");

// All GitHub routes require authentication
router.get("/analyze", protect, analyzeRepository);
router.post("/validate", protect, validateRepository);
router.get("/oauth/repo-access-url", protect, getRepoAccessAuthUrl);
router.get("/oauth/repo-access-status", protect, getRepoAccessAuthStatus);
router.delete("/oauth/repo-access", protect, revokeRepoAccess);

module.exports = router;
