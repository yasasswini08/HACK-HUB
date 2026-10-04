const express = require("express");
const router = express.Router();
const { analyzeRepository } = require("../controllers/githubController");
const { protect } = require("../middleware/authMiddleware");

// All GitHub routes require authentication
router.get("/analyze", protect, analyzeRepository);

module.exports = router;
